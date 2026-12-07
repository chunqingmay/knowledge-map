const path = require('node:path');
const { createApplication } = require('../server/application.cjs');
const { NativeFiles } = require('../server/native-files.cjs');
const { prepareProductionData } = require('../server/storage-paths.cjs');

/** 关闭当前桌面实例拥有的服务，先允许已到达的请求完成，超时后释放活动连接。
 * @param application 当前实例的 HTTP 服务与任务队列，不影响其他知野实例或外部进程。
 * @returns 服务关闭后的 Promise；不会删除地图、备份或关联文件。
 */
function closeApplication(application) {
  const { server, jobs } = application;
  if (!server.listening) {
    jobs.close();
    return Promise.resolve();
  }
  return new Promise(
    /* 等待监听与连接关闭；本机文件操作未完成时最多再等待一秒。 */ (resolve, reject) => {
      const forceTimer = setTimeout(
        /* 退出时释放仍等待本机操作的连接，防止隐藏服务遗留在后台。 */ () => {
          server.closeAllConnections();
        },
        1000,
      );
      forceTimer.unref();
      server.close(
        /* 关闭完成后清理退出计时器，并向调用方返回真实关闭结果。 */ (error) => {
          clearTimeout(forceTimer);
          jobs.close();
          if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
          else resolve();
        },
      );
      server.closeIdleConnections();
    },
  );
}

/** 启动由桌面主进程拥有的本机服务，直接执行文件操作，不使用 Docker 或外置助手。
 * @param options applicationRoot 与 dataDirectory 必须为绝对路径；legacyRoot 可指定 exe 旁的旧数据搜索目录，默认使用 applicationRoot；picker 为随包选择器，native 为本机操作替身，log 接收运行消息。
 * @returns 含随机回环地址 url、正式 dataDirectory 和幂等异步 stop 的对象。
 * @throws 数据准备、已有地图解析或端口监听失败时清理已创建的服务并抛出原错误。
 */
async function startDesktopService({
  applicationRoot,
  dataDirectory,
  legacyRoot,
  picker,
  log,
  native,
} = {}) {
  if (typeof applicationRoot !== 'string' || !path.isAbsolute(applicationRoot)) {
    throw new Error('需要程序目录的绝对路径');
  }
  if (typeof dataDirectory !== 'string' || !path.isAbsolute(dataDirectory)) {
    throw new Error('需要正式数据目录的绝对路径');
  }
  if (
    legacyRoot !== undefined &&
    (typeof legacyRoot !== 'string' || !path.isAbsolute(legacyRoot))
  ) {
    throw new Error('旧数据搜索目录必须使用绝对路径');
  }
  if (picker && (typeof picker !== 'string' || !path.isAbsolute(picker))) {
    throw new Error('文件夹选择器必须使用绝对路径');
  }
  if (log !== undefined && typeof log !== 'function') throw new Error('日志入口必须是函数');
  if (native !== undefined && (!native || typeof native.execute !== 'function')) {
    throw new Error('本机操作入口必须提供 execute 方法');
  }

  /** 转交运行消息，日志不可写时保持软件启动和退出流程正常执行。 */
  function report(message) {
    try {
      log?.(message);
    } catch {
      // 日志属于辅助诊断，不能因权限或磁盘错误再次中断应用生命周期。
    }
  }

  const root = path.resolve(applicationRoot);
  const migrationRoot = legacyRoot === undefined ? root : path.resolve(legacyRoot);
  const prepared = prepareProductionData(path.resolve(dataDirectory), migrationRoot);
  const nativeFiles =
    native ||
    new NativeFiles({
      picker: picker || path.join(root, 'desktop', 'FolderPicker.exe'),
      temporaryDirectory: prepared.runtime,
    });
  const application = createApplication({
    root,
    dataFile: prepared.dataFile,
    mode: 'local',
    native: nativeFiles,
  });
  const { server } = application;
  let stopping;

  /** 记录运行期服务错误；监听阶段的错误另由启动等待流程负责拒绝。 */
  function onServerError(error) {
    report('本机服务错误：' + error.message);
  }

  /** 只关闭本次启动创建的服务，重复调用共享同一个完成结果。 */
  function stop() {
    if (!stopping) {
      // 先取消本实例的目录窗口，使等待中的 HTTP 请求能够正常返回停止结果。
      const nativeClosed = Promise.resolve().then(
        /* 将原生窗口退出错误纳入同一异步结果，HTTP 服务仍独立完成关闭。 */ () =>
          nativeFiles.close?.(),
      );
      stopping = Promise.allSettled([closeApplication(application), nativeClosed])
        .then(
          /* 即使某一路清理失败，也等待另一条完成，避免调用方收到错误时仍遗留 HTTP 服务。 */ (
            results,
          ) => {
            const failed = results.find(
              /* 保留 HTTP 或原生窗口清理遇到的首个真实错误。 */ (result) =>
                result.status === 'rejected',
            );
            if (failed) throw failed.reason;
          },
        )
        .finally(
          /* 关闭后移除本实例的错误处理器，并记录退出完成。 */ () => {
            server.removeListener('error', onServerError);
            report('本机服务已停止。');
          },
        );
    }
    return stopping;
  }

  server.on('error', onServerError);
  try {
    await new Promise(
      /* 仅在 IPv4 回环地址申请随机可用端口，不继承环境中的固定监听设置。 */ (resolve, reject) => {
        /** 监听成功后撤掉本次启动错误回调，交给运行期日志处理器继续监测。 */
        function onListening() {
          server.removeListener('error', onListenError);
          resolve();
        }
        /** 监听失败后撤掉就绪回调，保留原错误交给外层清理流程。 */
        function onListenError(error) {
          server.removeListener('listening', onListening);
          reject(error);
        }
        server.once('listening', onListening);
        server.once('error', onListenError);
        try {
          server.listen(0, '127.0.0.1');
        } catch (error) {
          server.removeListener('error', onListenError);
          onListenError(error);
        }
      },
    );
    const url = `http://127.0.0.1:${server.address().port}/`;
    report('正式数据目录：' + prepared.directory);
    if (prepared.migratedFrom) report('已迁移并备份旧地图：' + prepared.migratedFrom);
    report('本机服务已就绪。');
    return { url, dataDirectory: prepared.directory, stop };
  } catch (error) {
    try {
      await stop();
    } catch (cleanupError) {
      report('启动失败后的清理错误：' + cleanupError.message);
    }
    throw error;
  }
}

module.exports = { startDesktopService };

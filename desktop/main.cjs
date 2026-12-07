const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startDesktopService } = require('./local-service.cjs');
const { windowOptions, installWindowPolicy } = require('./window-policy.cjs');
const { installTextbookLinks } = require('./textbook-links.cjs');

const applicationRoot = path.resolve(__dirname, '..');
const testArgument = process.argv.find(
  /* 独立验证时指定隔离数据目录，发布版正常启动沿用正式数据。 */ (argument) =>
    argument.startsWith('--test-data-dir='),
);
const localDirectory =
  process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
const officialDirectory = path.join(localDirectory, '知野', '正式数据');
// The learning build may be opened directly from its executable, so isolation is the default.
const learningDirectory = app.isPackaged
  ? path.resolve(path.dirname(process.execPath), '..', '.local', 'desktop')
  : path.join(applicationRoot, 'dev-data');
const dataDirectory = testArgument ? testArgument.slice('--test-data-dir='.length) : learningDirectory;
if (!path.isAbsolute(dataDirectory)) throw new Error('学习版数据目录必须是绝对路径');
const candidate = path.resolve(dataDirectory).toLowerCase();
const official = path.resolve(officialDirectory).toLowerCase();
if (candidate === official || candidate.startsWith(official + path.sep))
  throw new Error('知野学习版需要独立数据目录。');
app.setName('知野学习版');
app.setAppUserModelId('cn.zhiye.learning');
app.setPath('userData', path.join(dataDirectory, '桌面缓存'));

let mainWindow = null;
let localService = null;
let closingRequest = null;
let allowWindowClose = false;
let allowQuit = false;
let stopping = false;

/** 将诊断写入当前数据目录；日志权限失败不掩盖原本的应用错误。 */
function log(message) {
  try {
    const directory = path.join(dataDirectory, 'runtime');
    fs.mkdirSync(directory, { recursive: true });
    fs.appendFileSync(
      path.join(directory, 'desktop.log'),
      new Date().toISOString() + ' ' + message + '\n',
    );
  } catch {
    /* 启动错误由原生对话框报告，日志失败不继续抛错。 */
  }
}

/** 将已有应用窗口恢复到前台，第二次双击不另开服务或地图。 */
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** 清理当前关闭请求的超时计时，后续允许用户再次尝试保存退出。 */
function clearClosingRequest() {
  if (closingRequest) clearTimeout(closingRequest.timer);
  closingRequest = null;
}

/** 保存未完成时保留窗口和地图，说明失败原因，避免静默丢弃最近修改。 */
function reportSaveFailure(message) {
  clearClosingRequest();
  showMainWindow();
  log('关闭前保存失败：' + message);
  dialog
    .showMessageBox(mainWindow, {
      type: 'error',
      title: '地图尚未保存',
      buttons: ['返回软件'],
      message: '暂时无法完成保存，知野已保持打开。',
      detail: message + '\n请稍后重新关闭窗口，或先导出备份。',
    })
    .catch(log);
}

/** 请求可信页面先刷新内容和视图；只有匹配本次随机标识的成功回复才允许关闭。 */
function requestWindowClose() {
  if (closingRequest || !mainWindow || mainWindow.isDestroyed()) return;
  const requestId = randomUUID();
  const timer = setTimeout(
    /* 页面未及时完成保存时保留软件，供用户重试或导出。 */ () =>
      reportSaveFailure('保存等待超时。'),
    15000,
  );
  closingRequest = { requestId, timer };
  mainWindow.webContents.send('zhiye:before-close', requestId);
}

/** 页面已退出后关闭本机服务，再退出桌面进程；重复请求共用同一停止流程。 */
async function stopApplication() {
  if (stopping) return;
  stopping = true;
  clearClosingRequest();
  try {
    if (localService) await localService.stop();
  } catch (error) {
    log('停止本机服务失败：' + error.message);
  }
  allowQuit = true;
  app.quit();
}

/** 启动应用内本机服务并创建独立地图窗口，运行环境已随包提供，无需 Docker 或系统 Node.js。 */
async function startApplication() {
  localService = await startDesktopService({
    applicationRoot,
    dataDirectory,
    picker: path.join(__dirname, 'FolderPicker.exe'),
    log,
    legacyRoot: dataDirectory,
  });
  const desktopSession = session.fromPartition('persist:zhiye-map');
  mainWindow = new BrowserWindow(
    windowOptions(path.join(__dirname, 'preload.cjs'), desktopSession),
  );
  installWindowPolicy(mainWindow, desktopSession, localService.url, app.getPath('documents'));
  installTextbookLinks(mainWindow, { ipcMain, shell }, localService.url);
  Menu.setApplicationMenu(null);
  /** 页面可绘制时显示真实地图窗口，避免用户面对空白窗口。 */
  mainWindow.once('ready-to-show', showMainWindow);
  /** 关闭窗口前截获请求，先等待页面内容和视图持久化。 */
  mainWindow.on('close', (event) => {
    if (allowWindowClose) return;
    event.preventDefault();
    requestWindowClose();
  });
  /** 窗口销毁后清空引用，允许应用生命周期完成服务释放。 */
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  /** 渲染器意外结束时记录原因，便于通过日志定位崩溃。 */
  mainWindow.webContents.on('render-process-gone', (event, details) =>
    log('地图窗口进程结束：' + details.reason),
  );
  await mainWindow.loadURL(localService.url);
  log('独立桌面软件已启动。');
}

/** 只接收当前窗口主框架对本次关闭请求的回复，其他窗口、旧请求和畸形消息均忽略。 */
ipcMain.on('zhiye:close-result', (event, result) => {
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    !closingRequest ||
    !result ||
    result.requestId !== closingRequest.requestId
  )
    return;
  if (result.success !== true) {
    reportSaveFailure(String(result.error || '保存未完成。').slice(0, 400));
    return;
  }
  clearClosingRequest();
  allowWindowClose = true;
  mainWindow.close();
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showMainWindow);
  app.on('activate', showMainWindow);
  /** 全部窗口关闭后释放服务，不留后台监听进程。 */
  app.on('window-all-closed', () => {
    void stopApplication();
  });
  /** 退出菜单或系统退出也必须先经过窗口保存流程。 */
  app.on('before-quit', (event) => {
    if (allowQuit) return;
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    else void stopApplication();
  });
  /** 初始化失败时显示原生错误说明并释放已启动服务。 */
  app
    .whenReady()
    .then(startApplication)
    .catch(async (error) => {
      log(error.stack || error.message);
      dialog.showErrorBox('知野无法启动', error.message);
      allowWindowClose = true;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
      await stopApplication();
    });
}

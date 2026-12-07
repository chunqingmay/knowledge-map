const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { scanFolder } = require('./folder-scan.cjs');

/** 隐藏执行 UTF-16 编码的 Windows 脚本，返回标准输出文本；执行失败或超时则拒绝 Promise。 */
function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise(
    /* 启动隐藏脚本进程，将结束状态和标准输出转换为 Promise 结果。 */ (resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-STA', '-EncodedCommand', encoded],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 120000,
        },
        /* 脚本失败时拒绝请求，成功时返回去除首尾空白的输出。 */ (error, output) =>
          error ? reject(error) : resolve(output.trim()),
      );
    },
  );
}

class NativeFiles {
  /** 记录原生选择器、临时目录和地图路径，恢复已有引用；launchPicker 可替换进程启动入口以进行隔离测试。 */
  constructor({ picker, temporaryDirectory, graphFile, launchPicker = execFile }) {
    this.picker = picker;
    this.temporaryDirectory = temporaryDirectory;
    this.graphFile = graphFile;
    this.launchPicker = launchPicker;
    this.allowed = new Set();
    this.pickerPending = null;
    this.pickerProcess = null;
    this.closing = null;
    this.closed = false;
    this.refreshPermissions();
  }

  /** 从地图已有引用恢复授权路径；只在解析时剥离旧 JSON 的 BOM，不改写地图或读取关联文件正文。 */
  refreshPermissions(graphFile = this.graphFile) {
    if (!graphFile || !fs.existsSync(graphFile)) return;
    const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8').replace(/^\uFEFF/, ''));
    for (const node of graph.nodes || []) if (node.path) this.allowed.add(path.resolve(node.path));
  }

  /** 检查目标路径是否已授权或属于获准目录的后代；返回绝对路径，未授权则抛错。 */
  assertAllowed(value, descendants = false) {
    const target = path.resolve(value);
    const allowed = [...this.allowed].some(
      /* 判断目标是否等于授权路径，或在允许后代访问时属于该目录。 */ (root) =>
        target === root || (descendants && target.startsWith(`${root}${path.sep}`)),
    );
    if (!allowed) throw new Error('请先关联该文件或文件夹');
    return target;
  }

  /** 启动原生目录选择器并读取结果；并发调用复用同一窗口，结束后清理临时结果文件并返回所选路径。 */
  pickFolder() {
    if (this.closed) throw new Error('应用正在停止');
    if (process.platform !== 'win32') throw new Error('原生文件夹选择器仅支持 Windows');
    if (this.pickerPending) return this.pickerPending;
    fs.mkdirSync(this.temporaryDirectory, { recursive: true });
    const resultFile = path.join(this.temporaryDirectory, `folder-${randomUUID()}`);
    this.pickerPending = new Promise(
      /* 启动一次原生选择器，并等待其结果或错误文件。 */ (resolve, reject) => {
        this.pickerProcess = this.launchPicker(
          this.picker,
          [resultFile],
          { timeout: 180000 },
          /* 选择器退出后读取所选路径或阶段错误，完成请求并始终删除临时结果文件。 */ (error) => {
            let selected;
            let failure;
            try {
              if (this.closed) throw new Error('应用正在停止');
              if (fs.existsSync(`${resultFile}.error`))
                throw new Error(fs.readFileSync(`${resultFile}.error`, 'utf8'));
              if (error) throw new Error(error.killed ? '选择窗口已超时' : error.message);
              selected = fs.readFileSync(resultFile, 'utf8');
              if (selected) this.allowed.add(path.resolve(selected));
            } catch (error) {
              failure = error;
            }
            try {
              for (const file of [resultFile, `${resultFile}.error`])
                fs.rmSync(file, { force: true });
            } catch (error) {
              failure ||= error;
            }
            if (failure) reject(failure);
            else resolve({ path: selected });
          },
        );
      },
    ).finally(
      /* 原生选择结束后清空进行中状态，使下次请求能够打开新窗口。 */ () => {
        this.pickerPending = null;
        this.pickerProcess = null;
      },
    );
    return this.pickerPending;
  }

  /** 停止本实例的选择器并等待结果文件清理，重复调用共享完成结果，不终止其他实例或系统软件。
   * @returns 当前选择器退出后的 Promise；后续目录选择请求会被拒绝。
   * @sideEffects 仅取消本实例持有的 ChildProcess，清理由该次选择生成的随机结果及错误文件。
   */
  close() {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = this.pickerPending
      ? this.pickerPending.catch(/* 取消属于正常退出，原请求仍会收到停止错误。 */ () => {})
      : Promise.resolve();
    const child = this.pickerProcess;
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    return this.closing;
  }

  /** 按操作名执行目录授权、列举、扫描或默认程序打开；校验路径权限并返回操作结果，未知操作抛错。
   * @param operation 为受支持的文件操作名；input.path 为调用方提供的目标路径。
   * @returns 目录信息、扫描结果或操作状态；可能打开系统窗口或默认软件。
   */
  async execute(operation, input = {}, graphFile) {
    this.refreshPermissions(graphFile);
    if (operation === 'folder') return this.pickFolder();
    if (typeof input.path !== 'string' || !input.path.trim()) throw new Error('请填写完整路径');

    if (operation === 'attach-folder') {
      const target = path.resolve(input.path.trim());
      if (!fs.statSync(target).isDirectory()) throw new Error('这不是文件夹');
      this.allowed.add(target);
      return { path: target };
    }
    if (operation === 'list') {
      const target = this.assertAllowed(input.path, true);
      const items = fs
        .readdirSync(target, { withFileTypes: true })
        .filter(
          /* 跳过符号链接条目，避免关联扫描进入循环路径。 */ (entry) => !entry.isSymbolicLink(),
        )
        .map(
          /* 将目录条目转换为名称、完整路径及目录标记。 */ (entry) => ({
            name: entry.name,
            path: path.join(target, entry.name),
            directory: entry.isDirectory(),
          }),
        )
        .sort(
          /* 将目录优先排列，同类条目按名称排序。 */ (a, b) =>
            Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
        );
      items.forEach(
        /* 把已列出的直接子项加入允许访问的路径集合。 */ (item) => this.allowed.add(item.path),
      );
      return items;
    }
    if (operation === 'scan-folder') {
      const result = await scanFolder(this.assertAllowed(input.path));
      result.items.forEach(
        /* 把递归扫描得到的子项加入已授权路径集合。 */ (item) => this.allowed.add(item.path),
      );
      return result;
    }
    if (operation === 'open') {
      const target = this.assertAllowed(input.path);
      if (!fs.existsSync(target)) throw new Error('文件已移动或不存在');
      if (process.platform !== 'win32') throw new Error('打开文件仅支持 Windows');
      // LiteralPath prevents file names from being interpreted as shell syntax.
      await runPowerShell(`Invoke-Item -LiteralPath '${target.replace(/'/g, "''")}'`);
      return { ok: true };
    }
    throw new Error('不支持的本机操作');
  }
}

module.exports = { NativeFiles };

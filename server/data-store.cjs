const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { retainElementTextbooks } = require('./learning-textbooks.cjs');

/** 原子写入 JSON 文件：写入带随机后缀的同目录临时文件后再重命名替换，避免并发冲突或半写损坏。 */
function writeJsonAtomicSync(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
    fs.renameSync(temporary, file);
  } finally {
    try {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    } catch {
      /* 忽略临时文件清理异常，保留原始错误。 */
    }
  }
}

/** 读取 JSON 文件并兼容 UTF-8 BOM；文件不存在时返回 null。 */
function readJsonFileSync(file) {
  return fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    : null;
}

/** 所有写入均通过唯一临时文件原子替换完成；视图状态独立存放于轻量侧边文件，避免拖动缩放重写整张地图。 */
class DataStore {
  /** 记录地图文件路径并创建父目录，不覆盖已有地图。 */
  constructor(file) {
    this.file = file;
    this.viewFile = `${file}.view.json`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  /** 读取侧边视图文件；损坏或缺失时忽略，不影响主地图读取。 */
  #readViewSidecar() {
    try {
      const state = readJsonFileSync(this.viewFile);
      return state && typeof state === 'object' && Number.isFinite(state.savedAt) ? state : null;
    } catch {
      return null;
    }
  }

  /** 读取地图 JSON 并合并更新的侧边视图状态；文件不存在时返回 null，主文件读取或解析失败时抛错。 */
  read() {
    const graph = readJsonFileSync(this.file);
    if (!graph) return null;
    const sidecar = this.#readViewSidecar();
    if (sidecar && (graph.uiState?.savedAt || 0) <= sidecar.savedAt) {
      graph.uiState = sidecar;
    }
    return graph;
  }

  /** 将数据原子写入正式文件，避免保存中断或并发写入冲突。 */
  write(value) {
    writeJsonAtomicSync(this.file, value);
  }

  /** 校验并保存整张地图；旧请求携带的视图较早时保留磁盘上的新视图，并同步轻量侧边视图文件。 */
  saveGraph(graph) {
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      throw new Error('数据格式不正确');
    }
    graph.themes = Array.isArray(graph.themes) ? graph.themes : [];
    const previous = this.read();
    retainElementTextbooks(previous, graph);
    // 延迟到达的整图保存不能覆盖更新的观察视图。
    if ((previous?.uiState?.savedAt || 0) > (graph.uiState?.savedAt || 0)) {
      graph.uiState = previous.uiState;
    }
    this.write(graph);
  }

  /** 校验视图数值，仅当地图存在且时间戳不旧于已存状态时写入轻量侧边文件，不重写整张地图。 */
  saveView(state) {
    const view = state?.view;
    if (
      !view ||
      !Number.isFinite(view.x) ||
      !Number.isFinite(view.y) ||
      !Number.isFinite(view.k) ||
      view.k <= 0 ||
      !Number.isFinite(state.savedAt)
    ) {
      throw new Error('视图状态无效');
    }
    if (!fs.existsSync(this.file)) return;
    const sidecar = this.#readViewSidecar();
    let currentSavedAt = sidecar?.savedAt || 0;
    if (!sidecar) {
      const graph = readJsonFileSync(this.file);
      if (!graph) return;
      currentSavedAt = graph.uiState?.savedAt || 0;
    }
    if (currentSavedAt <= state.savedAt) {
      writeJsonAtomicSync(this.viewFile, state);
    }
  }
}

module.exports = { DataStore, writeJsonAtomicSync };

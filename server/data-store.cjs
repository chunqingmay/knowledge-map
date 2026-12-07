const fs = require('node:fs');
const path = require('node:path');
const { retainElementTextbooks } = require('./learning-textbooks.cjs');

/** 所有写入均通过临时文件替换完成，包括关闭页面时提交的视图更新。 */
class DataStore {
  /** 记录地图文件路径并创建父目录，不覆盖已有地图。 */
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  /** 读取地图 JSON 并兼容旧文件的 UTF-8 BOM；不改写原文，文件不存在时返回 null，读取或解析失败时抛错。 */
  read() {
    return fs.existsSync(this.file)
      ? JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''))
      : null;
  }

  /** 将数据先写入同目录临时文件，再重命名替换正式文件，避免保存中断留下半份地图。 */
  write(value) {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
    fs.renameSync(temporary, this.file);
  }

  /** 校验并保存整张地图；旧请求携带的视图较早时保留磁盘上的新视图，会补充传入对象的兼容字段。 */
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

  /** 校验视图数值，仅当地图存在且时间戳不旧于已存状态时更新视图，不替换元素和连线。 */
  saveView(state) {
    const view = state.view;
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
    const graph = this.read();
    if (graph && (graph.uiState?.savedAt || 0) <= state.savedAt) {
      graph.uiState = state;
      this.write(graph);
    }
  }
}

module.exports = { DataStore };

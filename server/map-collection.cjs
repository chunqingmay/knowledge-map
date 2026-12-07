const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DataStore } = require('./data-store.cjs');

const pageSize = 12;
const previewLimit = 48;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** 只接受本版本目录和有效标识，地图文件名由已验证的标识生成。 */
function validateCatalog(catalog) {
  if (catalog?.version !== 1 || !Array.isArray(catalog.maps)) {
    throw new Error('地图集目录格式无效');
  }
  const ids = new Set();
  for (const entry of catalog.maps) {
    if (typeof entry?.id !== 'string' || !uuid.test(entry.id) || ids.has(entry.id) ||
      typeof entry.name !== 'string' || !entry.name.trim()) {
      throw new Error('地图集包含无效的地图条目');
    }
    ids.add(entry.id);
  }
  if ((catalog.legacyId !== undefined && catalog.legacyId !== null &&
    (typeof catalog.legacyId !== 'string' || !uuid.test(catalog.legacyId))) ||
    (catalog.activeId !== null && !ids.has(catalog.activeId))) {
    throw new Error('地图集目录包含无效的当前地图');
  }
  const pendingDeletes = catalog.pendingDeletes === undefined ? [] : catalog.pendingDeletes;
  if (!Array.isArray(pendingDeletes)) throw new Error('地图集目录包含无效的删除记录');
  for (const id of pendingDeletes) {
    if (typeof id !== 'string' || !uuid.test(id) || ids.has(id)) {
      throw new Error('地图集目录包含无效的删除记录');
    }
    ids.add(id);
  }
}

/** 在缩略图预算内保留四个边界极点，让预览沿用地图的实际布局和跨度。 */
function representativeRoots(roots) {
  if (roots.length <= previewLimit) return roots;
  let left = roots[0], right = roots[0], top = roots[0], bottom = roots[0];
  for (const node of roots) {
    if (node.x < left.x) left = node;
    if (node.x > right.x) right = node;
    if (node.y < top.y) top = node;
    if (node.y > bottom.y) bottom = node;
  }
  const selected = new Set([left, right, top, bottom]);
  const stride = roots.length / (previewLimit - selected.size);
  for (let offset = stride / 2; offset < roots.length && selected.size < previewLimit; offset += stride) {
    selected.add(roots[Math.floor(offset)]);
  }
  return roots.filter((node) => selected.has(node));
}

/** 预览只使用画布顶层可见节点和两端都可见的连线。 */
function previewGraph(graph) {
  const roots = graph.nodes.filter((node) =>
    node && !node.mapId && typeof node.id === 'string' && Number.isFinite(node.x) && Number.isFinite(node.y));
  const nodes = representativeRoots(roots).map((node) => ({
    id: node.id,
    x: node.x,
    y: node.y,
    label: typeof node.title === 'string' ? node.title.split(/\r?\n/, 1)[0].trim().slice(0, 80) : '',
  }));
  const ids = new Set(nodes.map(({ id }) => id));
  const edges = [];
  const drawn = new Map();
  for (const edge of graph.edges) {
    if (!edge || !ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to) continue;
    if (!drawn.has(edge.from)) drawn.set(edge.from, new Set());
    const targets = drawn.get(edge.from);
    if (targets.has(edge.to)) continue;
    targets.add(edge.to);
    edges.push({ from: edge.from, to: edge.to });
  }
  return { nodes, edges };
}

/** 将单个文件安全迁移到新位置：目标不存在时先复制到临时文件并原子替换，再清理源文件。 */
function moveFileSafeSync(source, target) {
  if (!fs.existsSync(source)) return;
  if (!fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      fs.copyFileSync(source, temporary);
      fs.renameSync(temporary, target);
    } finally {
      try {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
      } catch {
        /* 保留原始错误。 */
      }
    }
  }
  try {
    fs.unlinkSync(source);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

class MapCollection {
  /** 所有地图统一存放在 maps/ 目录中，不设特殊主地图；遇到旧版根 data.json 或 legacyId 时自动下放并命名为 knowledge。 */
  constructor(dataFile) {
    this.dataFile = path.resolve(dataFile);
    this.directory = path.join(path.dirname(this.dataFile), 'maps');
    this.catalogStore = new DataStore(path.join(this.directory, 'catalog.json'));
    this.summaryCache = new Map();
    if (fs.existsSync(this.catalogStore.file)) {
      this.catalog = this.catalogStore.read();
      validateCatalog(this.catalog);
      if (this.catalog.legacyId) {
        this.#migrateLegacyMap();
      }
    } else {
      const initial = { id: randomUUID(), name: 'knowledge' };
      const targetFile = this.#fileForKnownId(initial.id);
      if (fs.existsSync(this.dataFile)) {
        moveFileSafeSync(this.dataFile, targetFile);
        moveFileSafeSync(`${this.dataFile}.view.json`, `${targetFile}.view.json`);
      } else {
        new DataStore(targetFile).write({ nodes: [], edges: [], themes: [], zhiyeLearningMapId: randomUUID() });
      }
      this.#saveCatalog({ version: 1, activeId: initial.id, maps: [initial], pendingDeletes: [] });
    }
    this.#finishPendingDeletes();
  }

  /** 将旧版主地图（根 data.json + legacyId）下放到 maps/<id>.json，并把默认名称「总地图」重命名为 knowledge。 */
  #migrateLegacyMap() {
    const legacyId = this.catalog.legacyId;
    const targetFile = this.#fileForKnownId(legacyId);
    const hasEntry = this.catalog.maps.some((entry) => entry.id === legacyId);
    if (hasEntry) {
      if (fs.existsSync(this.dataFile)) {
        moveFileSafeSync(this.dataFile, targetFile);
        moveFileSafeSync(`${this.dataFile}.view.json`, `${targetFile}.view.json`);
      } else if (!fs.existsSync(targetFile)) {
        new DataStore(targetFile).write({ nodes: [], edges: [], themes: [], zhiyeLearningMapId: randomUUID() });
      }
    }
    const maps = this.catalog.maps.map((entry) =>
      entry.id === legacyId && entry.name === '总地图'
        ? { ...entry, name: 'knowledge' }
        : entry,
    );
    const nextCatalog = { ...this.catalog, maps };
    delete nextCatalog.legacyId;
    this.#saveCatalog(nextCatalog);
  }

  /** 读取已登记地图的信息，省略标识时返回当前地图。 */
  current(id) {
    const requestedId = id === undefined ? this.catalog.activeId : id;
    if (id === undefined && requestedId === null) return null;
    const entry = this.catalog.maps.find((map) => map.id === requestedId);
    if (!entry) {
      const error = new Error('地图不存在');
      error.code = 'MAP_NOT_FOUND';
      throw error;
    }
    return { id: entry.id, name: entry.name };
  }

  /** 解析指定地图的数据路径，旧地图沿用安装前的原文件。 */
  fileFor(id) {
    const entry = this.current(id);
    if (!entry) throw new Error('没有已打开的地图');
    return this.#fileForKnownId(entry.id);
  }

  /** 允许请求指定其所属地图，避免切换瞬间的延迟保存写入另一地图。 */
  storeFor(id) {
    return new DataStore(this.fileFor(id));
  }

  /** 读取指定地图的数据，已登记的地图须有对应数据文件。 */
  read(id) {
    const entry = this.current(id);
    if (!entry) return null;
    const graph = this.#readGraph(entry.id);
    if (!graph) throw new Error('地图文件不存在');
    return graph;
  }

  /** 返回地图集中全部地图的基本信息，用于跨地图超链接选择与名称解析。 */
  all() {
    return {
      maps: this.catalog.maps.map(({ id, name }) => ({ id, name })),
      activeId: this.catalog.activeId,
    };
  }

  /** 查找地图集中所有链接到指定地图的引用来源，用于双向跳转。 */
  backlinks(targetId) {
    const entry = this.current(targetId);
    if (!entry) return { backlinks: [] };
    const results = [];
    for (const source of this.catalog.maps) {
      if (source.id === entry.id) continue;
      let graph;
      try {
        graph = this.#readGraph(source.id);
      } catch {
        continue;
      }
      if (!graph) continue;
      for (const node of graph.nodes) {
        if (!node || typeof node.id !== 'string' || node.linkedMapId !== entry.id) continue;
        const title = typeof node.title === 'string' && node.title.trim()
          ? node.title.split(/\r?\n/, 1)[0].trim().slice(0, 80)
          : '未命名元素';
        results.push({
          mapId: source.id,
          mapName: source.name,
          nodeId: node.id,
          nodeTitle: title,
        });
      }
    }
    return { backlinks: results };
  }

  /** 逐页读取地图概要，单张损坏地图仅影响自身的缩略图。 */
  list(requestedPage) {
    const pageCount = Math.max(1, Math.ceil(this.catalog.maps.length / pageSize));
    const page = Number.isSafeInteger(requestedPage) ? Math.min(pageCount, Math.max(1, requestedPage)) : 1;
    const start = (page - 1) * pageSize;
    const maps = this.catalog.maps.slice(start, start + pageSize).map((entry) => this.#summarize(entry));
    return { maps, page, pageCount, activeId: this.catalog.activeId };
  }

  /** 先保存独立的空地图，再用目录的原子替换登记并激活它。 */
  create(name) {
    if (name != null && typeof name !== 'string') throw new Error('请填写有效的地图名称');
    let id;
    do {
      id = randomUUID();
    } while (this.catalog.maps.some((entry) => entry.id === id) ||
      this.catalog.pendingDeletes?.includes(id) || fs.existsSync(this.#fileForKnownId(id)));
    const entry = { id, name: name?.trim() || '未命名地图' };
    const newFile = this.#fileForKnownId(id);
    new DataStore(newFile).write({ nodes: [], edges: [], themes: [], zhiyeLearningMapId: randomUUID() });
    try {
      this.#saveCatalog({ ...this.catalog, activeId: entry.id, maps: [...this.catalog.maps, entry] });
    } catch (error) {
      // 这份刚分配的地图还没有发布，可在目录提交失败后安全清理。
      try { fs.unlinkSync(newFile); } catch { /* 保留原始保存错误。 */ }
      throw error;
    }
    return { ...entry };
  }

  /** 确认可读后切换当前地图，避免把损坏文件登记成下次启动入口。 */
  open(id) {
    if (typeof id !== 'string') throw new Error('地图不存在');
    const entry = this.current(id);
    this.read(entry.id);
    if (this.catalog.activeId !== entry.id) this.#saveCatalog({ ...this.catalog, activeId: entry.id });
    return entry;
  }

  /** 先提交删除记录和新的当前地图，再清理数据文件。旧页面无法再按已删除的标识保存。 */
  delete(id) {
    if (typeof id !== 'string') throw new Error('地图不存在');
    this.current(id);
    const maps = this.catalog.maps.filter((entry) => entry.id !== id);
    const activeId = this.catalog.activeId === id
      ? this.#firstReadableId(maps)
      : this.catalog.activeId;
    this.#saveCatalog({
      ...this.catalog,
      maps,
      activeId,
      pendingDeletes: [...(this.catalog.pendingDeletes ?? []), id],
    });
    const remaining = this.#finishPendingDeletes();
    this.summaryCache.delete(id);
    return { active: this.current(), ...(remaining.includes(id) ? { cleanupPending: true } : {}) };
  }

  /** 当前地图删除后，使用仍能打开的第一张地图。 */
  #firstReadableId(maps) {
    for (const entry of maps) {
      try {
        this.read(entry.id);
        return entry.id;
      } catch { /* 无法读取的地图仍留在地图集中。 */ }
    }
    return null;
  }

  /** 所有已校验的地图统一保存在 maps/<id>.json。 */
  #fileForKnownId(id) {
    return path.join(this.directory, `${id}.json`);
  }

  /** 重试已提交的文件清理，应用中断时仍保留明确的待清理记录。 */
  #finishPendingDeletes() {
    const pending = this.catalog.pendingDeletes ?? [];
    const remaining = pending.filter((id) => {
      const file = this.#fileForKnownId(id);
      let keepPending = false;
      for (const target of [file, `${file}.view.json`]) {
        try {
          fs.unlinkSync(target);
        } catch (error) {
          if (error.code !== 'ENOENT') keepPending = true;
        }
      }
      return keepPending;
    });
    if (remaining.length !== pending.length) {
      try { this.#saveCatalog({ ...this.catalog, pendingDeletes: remaining }); }
      catch { /* 已清理的文件可以在下次启动继续核对。 */ }
    }
    return remaining;
  }

  /** 读取并检查地图基本结构，保留历史地图首次空目录的状态。 */
  #readGraph(id) {
    const store = this.storeFor(id);
    if (!fs.existsSync(store.file)) return null;
    const graph = store.read();
    if (!Array.isArray(graph?.nodes) || !Array.isArray(graph?.edges)) throw new Error('地图数据格式无效');
    return graph;
  }

  /** 只提交完整合法的目录。写入失败时继续使用旧内存状态。 */
  #saveCatalog(nextCatalog) {
    validateCatalog(nextCatalog);
    this.catalogStore.write(nextCatalog);
    this.catalog = nextCatalog;
  }

  /** 将读取结果换成画廊需要的轻量预览和单张地图状态，按文件修改时间和大小缓存以减少重复解析。 */
  #summarize(entry) {
    const file = this.#fileForKnownId(entry.id);
    let stats = null;
    try {
      stats = fs.statSync(file);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.summaryCache.delete(entry.id);
        return {
          id: entry.id,
          name: entry.name,
          nodeCount: 0,
          preview: { nodes: [], edges: [] },
          availability: 'unreadable',
          unavailable: true,
        };
      }
    }

    if (stats) {
      const cached = this.summaryCache.get(entry.id);
      if (cached && cached.file === file && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
        return { ...cached.summary, name: entry.name };
      }
    }

    let availability = 'ready';
    let graph;
    try {
      graph = this.#readGraph(entry.id);
      if (!graph) availability = 'missing';
    } catch {
      availability = 'unreadable';
    }
    const summary = {
      id: entry.id,
      name: entry.name,
      nodeCount: graph?.nodes.length ?? 0,
      preview: graph ? previewGraph(graph) : { nodes: [], edges: [] },
      availability,
      unavailable: availability !== 'ready',
    };
    if (stats) {
      this.summaryCache.set(entry.id, { file, mtimeMs: stats.mtimeMs, size: stats.size, summary });
    } else {
      this.summaryCache.delete(entry.id);
    }
    return summary;
  }
}

module.exports = { MapCollection };

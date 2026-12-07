import { createHash, randomUUID } from 'node:crypto';

export function text(value, field, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim())) {
    throw new Error(`${field}需要有效文本`);
  }
  return value.trim();
}

export function list(value, field) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`${field}需要数组`);
  return value;
}

export function stableId(prefix, ...parts) {
  return `${prefix}-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`;
}

function reference(value, index) {
  const field = `第 ${index + 1} 条出处`;
  if (typeof value === 'string') return { title: text(value, field, true) };
  if (!value || typeof value !== 'object') throw new Error(`${field}格式无效`);
  const metadata = { title: text(value.title, `${field}标题`, true) };
  for (const name of ['url', 'location']) {
    const entry = text(value[name], `${field} ${name}`);
    if (entry) metadata[name] = entry;
  }
  return metadata;
}

/** 带路径索引的线性检测支持深链，且同一节点的父级只需检查一次。 */
function validateParents(nodes, byId) {
  const checked = new Set();
  for (const node of nodes) {
    const chain = new Set();
    let current = node;
    while (current && !checked.has(current.id)) {
      if (chain.has(current.id)) throw new Error(`目录层级存在循环：${current.id}`);
      chain.add(current.id);
      const parent = current.parentId ? byId.get(current.parentId) : null;
      if (current.parentId && !parent) {
        throw new Error(`节点 ${current.id} 的父节点不存在：${current.parentId}`);
      }
      current = parent;
    }
    for (const id of chain) checked.add(id);
  }
}

function normalizeRelations(relations, byId) {
  const seen = new Set();
  return list(relations, '关系').map((relation, index) => {
    const field = `第 ${index + 1} 条关系`;
    const from = text(relation?.from, `${field}起点`, true);
    const to = text(relation?.to, `${field}终点`, true);
    const label = text(relation?.label, `${field}类型`, true);
    const reason = text(relation?.reason, `${field}说明`);
    if (!byId.has(from) || !byId.has(to)) throw new Error(`${field}端点不存在：${from} → ${to}`);
    if (from === to) throw new Error(`${field}的起点和终点相同`);
    const key = JSON.stringify([from, to, label]);
    if (seen.has(key)) throw new Error(`重复关系：${from} → ${to}（${label}）`);
    seen.add(key);
    return { from, to, label, reason };
  });
}

/** 保留目录原始顺序和已有标识。未提供标识时，用地图身份、父级和同名顺序生成。 */
export function normalizeOutline(source, options = {}) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('目录需要一个包含 domain 和 nodes 的对象');
  }
  const domain = text(source.domain, '领域名称', true);
  const identity = text(source.identity ?? options.identity, '地图身份') || randomUUID();
  const byId = new Map();
  const occurrences = new Map();
  const nodes = list(source.nodes, '目录节点').map((entry, index) => {
    const field = `第 ${index + 1} 个节点`;
    const title = text(entry?.title, `${field}名称`, true);
    const parentId = text(entry?.parentId, `${field}父级`) || null;
    const position = text(entry?.position, `${field}定位`);
    const siblingKey = JSON.stringify([parentId, title]);
    const occurrence = (occurrences.get(siblingKey) ?? 0) + 1;
    occurrences.set(siblingKey, occurrence);
    const id =
      text(entry?.id, `${field}标识`) || stableId('outline', identity, parentId, title, occurrence);
    if (byId.has(id)) throw new Error(`重复节点标识：${id}`);
    const node = { id, parentId, title, position };
    if (entry.x != null || entry.y != null) {
      if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) {
        throw new Error(`${field}坐标需要一对有限数值`);
      }
      node.x = entry.x;
      node.y = entry.y;
    }
    byId.set(id, node);
    return node;
  });
  if (!nodes.length) throw new Error('目录至少需要一个节点');
  validateParents(nodes, byId);
  return {
    identity,
    domain,
    scope: text(source.scope, '领域范围'),
    nodes,
    relations: normalizeRelations(source.relations, byId),
    references: list(source.references, '出处').map(reference),
    gaps: list(source.gaps, '待确认项').map((entry, index) =>
      text(entry, `第 ${index + 1} 个待确认项`, true),
    ),
  };
}

function indentWidth(whitespace) {
  let width = 0;
  for (const char of whitespace) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
}

/** 支持层级标题和任意深度的缩进列表。正文和注释只属于最近的节点。 */
export function parseMarkdown(source, options = {}) {
  const identity = text(options.identity, '地图身份') || randomUUID();
  const outline = {
    identity,
    domain: text(options.domain, '领域名称'),
    scope: '',
    nodes: [],
    relations: [],
    references: [],
    gaps: [],
  };
  const headings = [];
  const bullets = [];
  const occurrences = new Map();
  let current;
  let fence;
  let hasDocumentTitle = false;

  function addNode(raw, parentId) {
    const explicit = raw.match(/\s*\{#([^\s{}]+)\}\s*$/u);
    const content = explicit ? raw.slice(0, explicit.index).trimEnd() : raw;
    const separator = content.match(/\s+[—–]\s+/u);
    const title = text(separator ? content.slice(0, separator.index) : content, '节点名称', true);
    const position = separator ? content.slice(separator.index + separator[0].length).trim() : '';
    const siblingKey = JSON.stringify([parentId, title]);
    const occurrence = (occurrences.get(siblingKey) ?? 0) + 1;
    occurrences.set(siblingKey, occurrence);
    const id = explicit?.[1] || stableId('outline', identity, parentId, title, occurrence);
    const node = { id, parentId, title, position };
    outline.nodes.push(node);
    current = node;
    return id;
  }

  function appendProse(line) {
    if (current) current.position += `${current.position ? '\n' : ''}${line.trim()}`;
    else if (!outline.domain && line.trim()) outline.domain = line.trim();
    else if (line.trim()) outline.scope += `${outline.scope ? '\n' : ''}${line.trim()}`;
  }

  for (const [index, line] of source
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .entries()) {
    const marker = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence || marker) {
      appendProse(line);
      if (!fence) fence = marker;
      else if (marker?.[0] === fence[0] && marker.length >= fence.length && line.trim() === marker)
        fence = undefined;
      continue;
    }
    const metadata = /^(范围|出处|待确认|关系)[:：]\s*(.+)$/u.exec(line);
    if (metadata) {
      const [, kind, detail] = metadata;
      if (kind === '范围') outline.scope += `${outline.scope ? '\n' : ''}${detail}`;
      if (kind === '出处') outline.references.push(detail);
      if (kind === '待确认') outline.gaps.push(detail);
      if (kind === '关系') {
        const match = /^(\S+)\s*->\s*(\S+)\s*\|\s*([^|]+)(?:\|\s*(.*))?$/u.exec(detail);
        if (!match) throw new Error(`第 ${index + 1} 行的关系格式为 起点 -> 终点 | 类型 | 说明`);
        outline.relations.push({ from: match[1], to: match[2], label: match[3], reason: match[4] });
      }
      continue;
    }
    const heading = /^ {0,3}(#+)\s+(.+?)\s*$/u.exec(line);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2].replace(/\s+#+$/u, '');
      if (level === 1 && !outline.nodes.length && !headings.length && !hasDocumentTitle) {
        outline.domain ||= title;
        hasDocumentTitle = true;
        continue;
      }
      bullets.length = 0;
      while (headings.length && headings.at(-1).level >= level) headings.pop();
      const id = addNode(title, headings.at(-1)?.id ?? null);
      headings.push({ level, id });
      continue;
    }
    const bullet = /^(\s*)(?:[-+*]|\d+[.)])\s+(.+?)\s*$/u.exec(line);
    if (bullet) {
      const level = indentWidth(bullet[1]);
      while (bullets.length && bullets.at(-1).level >= level) bullets.pop();
      const id = addNode(bullet[2], bullets.at(-1)?.id ?? headings.at(-1)?.id ?? null);
      bullets.push({ level, id });
      continue;
    }
    if (line.trim()) appendProse(line);
  }
  return outline;
}

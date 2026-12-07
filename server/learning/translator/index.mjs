import { normalizeOutline, parseMarkdown, stableId } from './outline.mjs';

export { drawOverview, expandBranch, generateOutline } from './generation.mjs';

/** 知野知识卡片按 176px 内容宽度换行。用偏保守的字符宽度为实际渲染留出行距。 */
function estimateCardHeight(content) {
  let lines = 0;
  for (const paragraph of content.split('\n')) {
    let width = 0;
    lines++;
    for (const char of paragraph) {
      const charWidth = /^[\x20-\x7e]$/u.test(char) ? 10 : 22;
      if (width + charWidth > 176) {
        lines++;
        width = 0;
      }
      width += charWidth;
    }
  }
  return 68 + (lines - 1) * 18;
}

/** 将自动排版的元素安排在手动坐标下方，行高按该行最高的卡片调整。 */
function placeSiblings(siblings) {
  const unplaced = [];
  let rowTop = 0;
  for (const { source, node } of siblings) {
    const height = estimateCardHeight(node.title);
    if (source.x == null) unplaced.push({ node, height });
    else rowTop = Math.max(rowTop, source.y + height / 2 + 64);
  }
  const columns = Math.ceil(Math.sqrt(unplaced.length));
  for (let start = 0; start < unplaced.length; start += columns) {
    const end = Math.min(start + columns, unplaced.length);
    let rowHeight = 0;
    for (let index = start; index < end; index++)
      rowHeight = Math.max(rowHeight, unplaced[index].height);
    for (let index = start; index < end; index++) {
      const { node } = unplaced[index];
      node.x = (index - start - (end - start - 1) / 2) * 300;
      node.y = rowTop + rowHeight / 2;
      if (!Number.isFinite(node.y)) throw new Error(`节点 ${node.id} 的坐标超出数值范围`);
    }
    rowTop += rowHeight + 64;
  }
}

/** 只在适配层使用知野备份字段。目录模型可以独立验证以及重导出。 */
function createBackup(outline) {
  const siblingGroups = new Map();
  const nodes = outline.nodes.map((source) => {
    const node = {
      id: source.id,
      mapId: source.parentId,
      type: 'knowledge',
      title: source.title,
      description: source.position,
      outlineTitle: source.title,
      outlinePosition: source.position,
      x: source.x ?? 0,
      y: source.y ?? 0,
    };
    if (!siblingGroups.has(source.parentId)) siblingGroups.set(source.parentId, []);
    siblingGroups.get(source.parentId).push({ source, node });
    return node;
  });
  for (const siblings of siblingGroups.values()) placeSiblings(siblings);

  const edges = outline.relations.map(({ from, to, label, reason }) => ({
    id: stableId('relation', outline.identity, from, to, label),
    from,
    to,
    label,
    direction: 'forward',
    outlineReason: reason,
  }));
  const { identity, domain, scope, references, gaps } = outline;
  return {
    nodes,
    edges,
    themes: [],
    domainOutline: { id: identity, domain, scope, references, gaps },
  };
}

export function convertOutline(textOrObject, options = {}) {
  const source =
    typeof textOrObject === 'string' ? parseMarkdown(textOrObject, options) : textOrObject;
  const outline = normalizeOutline(source, options);
  const missingPositions = [];
  let rootCount = 0;
  for (const node of outline.nodes) {
    if (!node.parentId) rootCount++;
    if (!node.position) missingPositions.push(node.id);
  }
  const notes = [...outline.gaps];
  if (!outline.scope) notes.push('源目录未说明领域范围。');
  if (!outline.references.length) notes.push('源目录未附可追溯出处，领域覆盖待核对。');
  if (missingPositions.length) notes.push(`有 ${missingPositions.length} 个节点缺少定位说明。`);
  const unexplainedRelations = outline.relations.filter((relation) => !relation.reason).length;
  if (unexplainedRelations) notes.push(`有 ${unexplainedRelations} 条显式关系缺少理由。`);
  return {
    backup: createBackup(outline),
    outline,
    report: {
      nodeCount: outline.nodes.length,
      relationCount: outline.relations.length,
      rootCount,
      missingPositions,
      notes,
    },
  };
}

import { createHash, randomUUID } from 'node:crypto';

const clean = (value) => typeof value === 'string' ? value.trim() : '';

function nodeIndex(backup) {
  if (!Array.isArray(backup?.nodes) || !Array.isArray(backup?.edges)) {
    throw new Error('知野地图缺少有效的 nodes 或 edges。');
  }
  const nodes = new Map();
  for (const node of backup.nodes) {
    if (!clean(node?.id) || typeof node.title !== 'string' || nodes.has(node.id)) {
      throw new Error('知野节点缺少有效标识、内容，或标识重复。');
    }
    if (node.mapId != null && typeof node.mapId !== 'string') {
      throw new Error(`节点 ${node.id} 的父级标识无效。`);
    }
    nodes.set(node.id, node);
  }
  return nodes;
}

const nodeName = (node) => node.title.split(/\r?\n/, 1)[0].trim() || node.id;

// 图结构摘要用于识别本轮输入。持久关联由应用提供的地图身份确认。
export function mapIdentity(backup) {
  const nodes = nodeIndex(backup);
  const hash = createHash('sha256');
  for (const id of [...nodes.keys()].sort()) {
    const node = nodes.get(id);
    hash.update(JSON.stringify([node.id, node.mapId || null, node.title, clean(node.description)]) + '\n');
  }
  hash.update('\n');
  const edges = backup.edges.map((edge) => JSON.stringify([edge?.from, edge?.to, edge?.label]));
  for (const edge of edges.sort()) hash.update(edge + '\n');
  return `snapshot:${hash.digest('hex')}`;
}

export function getNodeContext({ backup, nodeId, mapId }) {
  const nodes = nodeIndex(backup);
  const selected = nodes.get(nodeId);
  if (!selected) throw new Error('在当前知野地图中找不到指定节点。');

  const path = [];
  const visited = new Set();
  for (let id = nodeId; id; id = nodes.get(id).mapId) {
    if (visited.has(id)) throw new Error(`节点 ${id} 所在路径存在循环。`);
    const node = nodes.get(id);
    if (!node) throw new Error(`节点路径缺少父级 ${id}。`);
    visited.add(id);
    path.push({ id, name: nodeName(node) });
  }
  path.reverse();

  const related = [];
  for (const edge of backup.edges) {
    if (edge?.from !== nodeId && edge?.to !== nodeId) continue;
    const direction = edge.from === nodeId ? 'outgoing' : 'incoming';
    const other = nodes.get(direction === 'outgoing' ? edge.to : edge.from);
    if (other && other !== selected) {
      related.push({ id: other.id, name: nodeName(other), label: clean(edge.label), direction });
    }
  }
  for (const node of nodes.values()) {
    if (node.mapId === nodeId) {
      related.push({ id: node.id, name: nodeName(node), label: '包含', direction: 'outgoing' });
    }
  }

  return {
    id: selected.id,
    name: nodeName(selected),
    description: typeof selected.description === 'string' ? clean(selected.description)
      : clean(selected.title.split(/\r?\n/).slice(1).join('\n')),
    path,
    related,
    identity: clean(mapId) || mapIdentity(backup),
  };
}

export function recordLearning({ backup, nodeId, result, answer, reflection, mapId, review }) {
  const scope = clean(mapId);
  const node = getNodeContext({ backup, nodeId, mapId: scope });
  if (result?.node?.id !== nodeId || result.node.identity !== node.identity || !clean(result.question)) {
    throw new Error('当前地图或节点与本轮学习不匹配。');
  }
  if (!clean(result.exercise) || !clean(answer)) throw new Error('请先完成本轮独立练习。');
  return {
    id: randomUUID(),
    mapId: scope || null,
    association: scope ? 'linked' : 'pending',
    nodeId,
    nodePath: node.path,
    question: result.question,
    exercise: result.exercise,
    answer: answer.trim(),
    reflection: clean(reflection),
    review: clean(review) || null,
    recordedAt: new Date().toISOString(),
  };
}

export function recordsForNode({ backup, nodeId, records = [], mapId }) {
  getNodeContext({ backup, nodeId, mapId });
  const scope = clean(mapId);
  if (!scope) return [];
  return records.filter((record) => record?.association === 'linked' &&
    record.mapId === scope && record.nodeId === nodeId);
}

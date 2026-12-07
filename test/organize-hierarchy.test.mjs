import assert from 'node:assert/strict';
import { test } from 'node:test';
import layout from '../public/app/organize-hierarchy.js';
import relations from '../public/app/organize-relations.js';

const { calculateOffsets } = layout;

function card(id, x, y, { parentId = null, width = 100, height = 80, scale } = {}) {
  return { id, parentId, x, y, scale, rect: { left: x - width / 2, right: x + width / 2,
    top: y - height / 2, bottom: y + height / 2 } };
}

function group(root, members = [], movable = true) {
  return { id: root.id, x: root.x, y: root.y, movable, members: [root, ...members] };
}

function applyOffsets(groups, moves) {
  const byId = new Map(groups.flatMap(({ members }) => members).map((node) => [node.id, node]));
  const offset = new Map(moves.map((move) => [move.id, move]));
  return groups.map((branch) => {
    const members = branch.members.map((node) => {
      let dx = 0;
      let dy = 0;
      for (let row = node; row; row = byId.get(row.parentId)) {
        const move = offset.get(row.id);
        dx += move?.dx || 0;
        dy += move?.dy || 0;
      }
      return { ...node, x: node.x + dx, y: node.y + dy, rect: { left: node.rect.left + dx,
        right: node.rect.right + dx, top: node.rect.top + dy, bottom: node.rect.bottom + dy } };
    });
    const anchor = members.find(({ id }) => id === branch.id);
    return { ...branch, x: anchor.x, y: anchor.y, members };
  });
}

function assertSpacing(nodes, margin = 30) {
  for (let index = 0; index < nodes.length; index++) {
    for (let other = 0; other < index; other++) {
      const a = nodes[index].rect;
      const b = nodes[other].rect;
      const separated = a.right + margin <= b.left || b.right + margin <= a.left ||
        a.bottom + margin <= b.top || b.bottom + margin <= a.top;
      assert.ok(separated, `${nodes[index].id} and ${nodes[other].id} overlap`);
    }
  }
}

function measureRelations(groups, edges) {
  const cards = groups.flatMap(({ members }) => members).map(({ rect, ...node }) => ({ ...node, rects: [rect] }));
  return relations.measure(cards, edges);
}

test('同一个展开分支中的父、子和孙卡片先疏开，改动使用各自父级的局部偏移', () => {
  const parent = card('parent', 0, 0);
  const child = card('child', 0, 7, { parentId: parent.id });
  const grandchild = card('grandchild', 10, 7, { parentId: child.id });
  const map = [group(parent, [child, grandchild])];
  const moves = calculateOffsets(map);
  assert.deepEqual(new Set(moves.map(({ id }) => id)), new Set(['child', 'grandchild']));
  const result = applyOffsets(map, moves);
  assert.deepEqual(result[0].members[0], parent);
  assertSpacing(result[0].members);
  assert.deepEqual(calculateOffsets(result), []);
});

test('先疏开相邻分支的后代，然后让外层元素避开整理后的真实轮廓', () => {
  const root = card('root', 0, 0);
  const left = card('left', -230, 160, { parentId: root.id });
  const right = card('right', 230, 160, { parentId: root.id });
  const leftLeaf = card('left-leaf', 0, 310, { parentId: left.id });
  const rightLeaf = card('right-leaf', 20, 320, { parentId: right.id });
  const external = card('external', 20, 320);
  const map = [group(root, [left, right, leftLeaf, rightLeaf]), group(external, [], false)];
  const result = applyOffsets(map, calculateOffsets(map));
  assertSpacing(result.flatMap(({ members }) => members));
  assert.deepEqual(result[1], map[1]);
  assert.deepEqual(calculateOffsets(result), []);
});

test('选中内层分支时，未选择的父卡片和其他分支保持原位', () => {
  const parent = card('fixed-parent', 0, 0);
  const sibling = card('fixed-sibling', 0, 0, { parentId: parent.id });
  const selected = card('selected', 0, 0, { parentId: parent.id });
  const leaf = card('selected-leaf', 18, 0, { parentId: selected.id });
  const map = [group(parent, [sibling], false), group(selected, [leaf])];
  const moves = calculateOffsets(map);
  assert.deepEqual(new Set(moves.map(({ id }) => id)), new Set(['selected', 'selected-leaf']));
  const result = applyOffsets(map, moves);
  assert.deepEqual(result[0], map[0]);
  assertSpacing([parent, ...result[1].members]);
  assert.deepEqual(calculateOffsets(result), []);
});

test('深层分支按父级投影比例留间距，避免过大的局部偏移', () => {
  const parent = card('parent', 0, 0, { width: 120, height: 60, scale: 0.1 });
  const child = card('child', 0, 0, { width: 40, height: 20, parentId: parent.id });
  const map = [group(parent, [child])];
  const [move] = calculateOffsets(map);
  assert.ok(Math.abs(move.dy) >= 43 && Math.abs(move.dy) < 44);
  const result = applyOffsets(map, [move]);
  assertSpacing(result[0].members, 3);
  assert.deepEqual(calculateOffsets(result), []);
});

test('很深的无冲突分支用迭代遍历，退化投影不会让外层卡片失去避让', () => {
  const root = card('root', 0, 0);
  const descendants = Array.from({ length: 12_000 }, (_, index) =>
    card(`deep-${index}`, 0, (index + 1) * 200, { parentId: index ? `deep-${index - 1}` : root.id,
      width: index > 50 ? 0 : 100, height: index > 50 ? 0 : 80, scale: 0.55 ** index }));
  const obstacle = card('obstacle', 0, 0);
  const map = [group(root, descendants), group(obstacle, [], false)];
  assert.deepEqual(calculateOffsets(map).map(({ id }) => id), ['root']);
});

test('以直接子分支为单位优化关系时，组内实线更少交叉且卡片不重叠', () => {
  const parent = card('parent', 0, -300);
  const branches = [card('a', -150, 0, { parentId: parent.id }), card('b', 150, 0, { parentId: parent.id }),
    card('c', -150, 280, { parentId: parent.id }), card('d', 150, 280, { parentId: parent.id })];
  const map = [group(parent, branches)];
  const edges = [{ from: 'a', to: 'd' }, { from: 'b', to: 'c' }];
  const result = applyOffsets(map, calculateOffsets(map, edges, { byRelation: true }));
  assert.equal(measureRelations(map, edges).crossings, 1);
  assert.equal(measureRelations(result, edges).crossings, 0);
  assertSpacing(result[0].members);
  assert.deepEqual(result[0].members[0], parent);
});

test('局部换位影响其他分支时，整图关系计分保留全局收益', () => {
  const positions = [
    [[140, 700], [0, 700], [280, 560]],
    [[560, 0], [140, 420], [700, 980]],
    [[840, 140], [420, 280], [420, 700]],
  ];
  const map = positions.map(([origin, ...children], index) => {
    const parent = card(`g${index}`, ...origin, { width: 72, height: 32, scale: 1 });
    return group(parent, children.map((point, i) => card(`n${index}${i}`, ...point,
      { width: 72, height: 32, scale: 0.55, parentId: parent.id })));
  });
  const edges = [['n00', 'n01'], ['n10', 'n11'], ['n20', 'n21'], ['n01', 'g1'], ['n21', 'g2'],
    ['n00', 'n11'], ['n10', 'n01'], ['n01', 'n21'], ['n00', 'n21']].map(([from, to]) => ({ from, to }));
  const hard = measureRelations(applyOffsets(map, calculateOffsets(map, edges)), edges);
  const organized = applyOffsets(map, calculateOffsets(map, edges, { byRelation: true }));
  const score = measureRelations(organized, edges);
  assert.equal(hard.crossings, 0);
  assert.equal(score.crossings, 0);
  assert.ok(score.obstructions < hard.obstructions);
  assert.ok(score.length < hard.length);
  assertSpacing(organized.flatMap(({ members }) => members));
});

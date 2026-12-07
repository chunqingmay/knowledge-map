import assert from 'node:assert/strict';
import { test } from 'node:test';
import layout from '../public/app/organize-relations.js';

const { calculateOffsets, measure } = layout;

function card(id, x, y, { width = 215, height = 80, movable = true } = {}) {
  return { id, x, y, movable, rects: [
    { left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 },
  ] };
}

function apply(groups, offsets) {
  const state = new Map(offsets.map((move) => [move.id, move]));
  return groups.map((group) => {
    const { dx, dy } = state.get(group.id) || { dx: 0, dy: 0 };
    return { ...group, x: group.x + dx, y: group.y + dy,
      rects: group.rects.map(({ left, top, right, bottom }) => ({
        left: left + dx, top: top + dy, right: right + dx, bottom: bottom + dy,
      })) };
  });
}

function assertClearance(groups, gap = 30) {
  for (let i = 0; i < groups.length; i++) {
    for (let j = 0; j < i; j++) {
      assert.ok(groups[i].rects.every((a) => groups[j].rects.every((b) =>
        a.left >= b.right + gap - 1e-7 || a.right <= b.left - gap + 1e-7 ||
        a.top >= b.bottom + gap - 1e-7 || a.bottom <= b.top - gap + 1e-7)),
      `${groups[i].id} and ${groups[j].id} lack clearance`);
    }
  }
}

function crossing(a, b, c, d) {
  const orientation = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return orientation(a, b, c) * orientation(a, b, d) < 0 && orientation(c, d, a) * orientation(c, d, b) < 0;
}

test('交换卡片消除关系交叉，同时保留足够的卡片间距', () => {
  const groups = [card('a', 0, 0), card('b', 0, 360), card('c', 660, 0), card('d', 660, 360)];
  const edges = [{ from: 'a', to: 'd' }, { from: 'b', to: 'c' }];
  const offsets = calculateOffsets(groups, edges);
  assert.deepEqual(offsets, calculateOffsets([...groups].reverse(), edges));
  const [a, b, c, d] = apply(groups, offsets);
  assert.ok(crossing(groups[0], groups[3], groups[1], groups[2]));
  assert.ok(!crossing(a, d, b, c));
  assertClearance([a, b, c, d]);
});

test('连接的卡片靠近，固定卡片和没有关系线的卡片保持原位', () => {
  const groups = [card('a', 0, 0), card('b', 1500, 0, { movable: false }), card('unlinked', 700, 500)];
  const [a, b, unlinked] = apply(groups, calculateOffsets(groups, [{ from: 'a', to: 'b' }, { from: 'a', to: 'missing' }]));
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < 400);
  assert.deepEqual([b, unlinked], groups.slice(1));
  assertClearance([a, b, unlinked]);
});

test('关系线绕开无关卡片时仍能缩短，与展开组占用空间共同校验', () => {
  const branch = card('a', -300, 0, { width: 100 });
  branch.rects.push(...card('descendant', -300, 230, { width: 100 }).rects);
  const groups = [branch, card('b', 300, 0, { width: 100, movable: false }),
    card('blocker', 0, 0, { width: 100 })];
  const [a, b, blocker] = apply(groups, calculateOffsets(groups, [{ from: 'a', to: 'b' }]));
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < 400);
  assert.deepEqual([b, blocker], groups.slice(1));
  assert.equal(a.rects[1].top - a.rects[0].top, 230);
  assert.ok(a.rects[0].left >= blocker.rects[0].right || Math.abs(a.y) > blocker.rects[0].bottom);
  assertClearance([a, b, blocker]);
});

test('关系优化接受当前投影端点和采样连线，对实际内层尺寸使用指定间距', () => {
  const a = card('a', 0, 0, { width: 8, height: 3 });
  const b = card('b', 30, 0, { width: 8, height: 3, movable: false });
  const groups = [a, b];
  const edges = [{ from: 'a', to: 'b', fromX: 1, fromY: 1, fromMemberId: 'a-child', toMemberId: 'b' }];
  const calls = [];
  const offsets = calculateOffsets(groups, edges, { gap: 2, trace(edge, start, end) {
    calls.push({ edge, start, end });
    return [{ x: 5000, y: 5000 }, { x: 5050, y: 5050 }];
  } });
  assert.deepEqual(offsets, []);
  assert.ok(calls.length > 1);
  assert.deepEqual(calls[0], { edge: edges[0],
    start: { groupId: 'a', memberId: 'a-child', x: 1, y: 1, rect: { ...a.rects[0], memberId: undefined } },
    end: { groupId: 'b', memberId: 'b', x: 30, y: 0, rect: { ...b.rects[0], memberId: undefined } },
  });
  assert.ok(calls.some(({ start }) => start.x !== 1));
  const [moved] = apply(groups, calculateOffsets(groups, edges, { gap: 2 }));
  assert.ok(moved.x > 10);
  assertClearance([moved, b], 2);
});

test('一个展开组内部的关系可参与计分，单靠这条线不会移动整个分支', () => {
  const group = card('branch', 0, 0);
  group.rects.push(...card('child', 0, 150).rects);
  const trace = [];
  const offsets = calculateOffsets([group], [{ from: 'branch', to: 'branch', fromMemberId: 'branch', toMemberId: 'child',
    fromX: 0, fromY: 0, toX: 0, toY: 150 }], { trace(edge, start, end) { trace.push([start.y, end.y]); } });
  assert.deepEqual(trace, [[0, 150]]);
  assert.deepEqual(offsets, []);
});

test('整个画布的计分识别恰好穿过折线和曲线采样点的关系线', () => {
  const small = { width: 20, height: 20 };
  const groups = [card('left', -200, 0, small), card('right', 200, 0, small),
    card('top', 0, -200, small), card('bottom', 0, 200, small)];
  const edges = [{ from: 'left', to: 'right', route: 'elbow' }, { from: 'top', to: 'bottom', route: 'curve' }];
  const trace = (edge, start, end) => {
    const pivot = { x: 0, y: 0 };
    return edge.route === 'elbow' ? [start, pivot, pivot, end] : [start, pivot, end];
  };
  assert.deepEqual(measure(groups, edges, { trace }), { crossings: 1, obstructions: 0, length: 800 });
  assert.deepEqual(measure(groups, [...edges].reverse(), { trace }), { crossings: 1, obstructions: 0, length: 800 });
  const oneVertex = (edge, start, end) => edge.route === 'elbow' ? [start, end] : [start, { x: 0, y: 0 }, end];
  assert.equal(measure(groups, edges, { trace: oneVertex }).crossings, 1);

  const tangency = (edge, start, end) => edge.route === 'elbow' ? [start, end] :
    [start, { x: 0, y: 0 }, { x: 30, y: -60 }, { x: 55, y: 200 }, end];
  // The branch's first contact is tangential. Only the later, genuine crossing counts.
  assert.equal(measure(groups, edges, { trace: tangency }).crossings, 1);
  const onlyTangency = (edge, start, end) => edge.route === 'elbow' ? [start, end] :
    [start, { x: 0, y: 0 }, { x: 30, y: -60 }, { x: 55, y: -45 }];
  assert.equal(measure(groups, edges, { trace: onlyTangency }).crossings, 0);
});

test('大地图全图评分设有计算预算', () => {
  const groups = Array.from({ length: 2400 }, (_, index) => card(String(index), index * 300, 0));
  const edges = groups.slice(1).map(({ id }) => ({ from: '0', to: id }));
  assert.equal(measure(groups, edges), null);
});

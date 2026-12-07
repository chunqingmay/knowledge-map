import assert from 'node:assert/strict';
import { test } from 'node:test';
import layout from '../public/app/organize-layout.js';

const { calculateOffsets, clearance } = layout;

function card(id, x, y, { width = 100, height = 100, movable = true } = {}) {
  return { id, x, y, movable, rects: [{ left: x - width / 2, top: y - height / 2,
    right: x + width / 2, bottom: y + height / 2 }] };
}

function applyOffsets(groups, offsets) {
  const byId = new Map(offsets.map((move) => [move.id, move]));
  return groups.map((group) => {
    const { dx, dy } = byId.get(group.id) || { dx: 0, dy: 0 };
    return { ...group, x: group.x + dx, y: group.y + dy,
      rects: group.rects.map(({ left, top, right, bottom }) => ({
        left: left + dx, top: top + dy, right: right + dx, bottom: bottom + dy,
      })) };
  });
}

function assertClearance(groups) {
  for (let i = 0; i < groups.length; i++) {
    for (let j = 0; j < i; j++) {
      const first = groups[i];
      const second = groups[j];
      if (!first.movable && !second.movable) continue;
      const collides = first.rects.some((a) => second.rects.some((b) =>
        a.left < b.right + clearance && a.right > b.left - clearance &&
        a.top < b.bottom + clearance && a.bottom > b.top - clearance));
      assert.ok(!collides, `${first.id} and ${second.id} lack clearance`);
    }
  }
}

test('优先沿近距离错开拥挤元素，保留先后位置与原来舒展的元素', () => {
  const groups = [card('left', 0, 0), card('right', 85, 0), card('roomy', 550, 30)];
  const offsets = calculateOffsets(groups);
  assert.equal(offsets.length, 1);
  assert.equal(offsets[0].id, 'right');
  assert.ok(offsets[0].dx >= 45 && offsets[0].dx < 46);
  assert.equal(offsets[0].dy, 0);
  const result = applyOffsets(groups, offsets);
  assertClearance(result);
  assert.deepEqual(calculateOffsets(result), []);
  assert.deepEqual(calculateOffsets([...groups].reverse()), offsets);
  assert.equal(groups[1].x, 85);
});

test('只移动可整理的展开组，检查实际卡片并保留组内相对位置', () => {
  const parent = card('parent', 0, 0);
  parent.rects.push(...card('child', 0, 255).rects, ...card('grandchild', 130, 360).rects);
  const widerGap = card('more-room', 100, 127.5, { width: 25, height: 30, movable: false });
  assert.deepEqual(calculateOffsets([parent, widerGap]), []);

  const obstacle = card('obstacle', 130, 360, { movable: false });
  const groups = [parent, widerGap, obstacle];
  const offsets = calculateOffsets(groups);
  assert.equal(offsets.length, 1);
  assert.equal(offsets[0].id, parent.id);
  const result = applyOffsets(groups, offsets);
  assertClearance(result);
  assert.deepEqual(result.slice(1), groups.slice(1));
  assert.ok(Math.abs(result[0].rects[2].top - result[0].rects[0].top - 360) < 1e-6);
  assert.deepEqual(calculateOffsets(result), []);
});

test('等距的整理位置优先靠近相关元素', () => {
  const groups = [card('fixed', 0, 0, { movable: false }), card('moving', 0, 0),
    card('neighbor', -550, 0, { movable: false })];
  const [offset] = calculateOffsets(groups, [{ from: 'moving', to: 'neighbor' }]);
  assert.equal(offset.id, 'moving');
  assert.ok(offset.dx < 0);
  assert.equal(offset.dy, 0);
  assertClearance(applyOffsets(groups, [offset]));
});

test('极深后代的轮廓缩成一个点时，仍整理展开组的有效卡片', () => {
  const obstacle = card('fixed', 0, 0, { movable: false });
  const parent = card('expanded', 85, 0);
  const offsets = calculateOffsets([obstacle, parent]);
  assert.equal(offsets.length, 1);
  const projected = { ...parent, rects: [...parent.rects,
    { left: 800, right: 800, top: 1000, bottom: 1000 }] };
  assert.deepEqual(calculateOffsets([obstacle, projected]), offsets);
});

test('大量重叠元素能在一次整理后达到稳定', () => {
  const groups = Array.from({ length: 600 }, (_, index) => card(`dense-${index}`, 0, 0));
  const first = calculateOffsets(groups);
  assert.equal(first.length, 599);
  const result = applyOffsets(groups, first);
  assertClearance(result);
  assert.deepEqual(calculateOffsets(result), []);
  assert.ok(Math.max(...first.map(({ dx, dy }) => Math.hypot(dx, dy))) < 10_000);
});

test('宽地图保留坐标，忽略无效或超出精度范围的图形', () => {
  const groups = Array.from({ length: 5000 }, (_, index) => card(`wide-${index}`, index * 170, 0));
  groups.push(card('invalid', NaN, 0), card('extreme', Number.MAX_VALUE, 0),
    { id: 'no-footprint', x: 0, y: 0, movable: true, rects: [] });
  assert.deepEqual(calculateOffsets(groups), []);
});

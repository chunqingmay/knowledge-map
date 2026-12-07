import assert from 'node:assert/strict'
import test from 'node:test'
import MapColor from '../public/app/map-color.js'

const { calculateHierarchyColors, computeDepths, DEFAULT_PALETTE } = MapColor

test('按层级涂色：同层级颜色相同，相邻层级颜色不同', () => {
  const nodes = [
    { id: 'r1', title: '根 1' },
    { id: 'r2', title: '根 2' },
    { id: 'c1', mapId: 'r1', title: '子 1' },
    { id: 'c2', mapId: 'r2', title: '子 2' },
    { id: 'g1', mapId: 'c1', title: '孙 1' },
    { id: 'g2', mapId: 'c2', title: '孙 2' },
  ]
  const { changes, levelCount } = calculateHierarchyColors(nodes, DEFAULT_PALETTE, { startOffset: 2 })
  assert.equal(levelCount, 3)
  assert.equal(changes.length, 6)
  const colorById = new Map(changes.map((c) => [c.id, c.after.colorOverride]))

  // 同层级颜色相同
  assert.equal(colorById.get('r1'), colorById.get('r2'))
  assert.equal(colorById.get('c1'), colorById.get('c2'))
  assert.equal(colorById.get('g1'), colorById.get('g2'))

  // 相邻层级颜色不同
  assert.notEqual(colorById.get('r1'), colorById.get('c1'))
  assert.notEqual(colorById.get('c1'), colorById.get('g1'))
})

test('按层级涂色：超过调色板长度的深层树依然满足相邻层级颜色不同', () => {
  const nodes = []
  for (let i = 0; i < 12; i++) {
    nodes.push({ id: `n${i}`, ...(i > 0 ? { mapId: `n${i - 1}` } : {}) })
  }
  const { changes, levelCount } = calculateHierarchyColors(nodes, DEFAULT_PALETTE, { startOffset: 4 })
  assert.equal(levelCount, 12)
  const colorById = new Map(changes.map((c) => [c.id, c.after.colorOverride]))
  for (let i = 1; i < 12; i++) {
    assert.notEqual(colorById.get(`n${i}`), colorById.get(`n${i - 1}`))
  }
})

test('按层级涂色：已有相同颜色时跳过变更，异常循环引用不会死循环', () => {
  const nodes = [
    { id: 'a', colorOverride: DEFAULT_PALETTE[0] },
    { id: 'b', mapId: 'a', colorOverride: DEFAULT_PALETTE[1] },
  ]
  const { changes } = calculateHierarchyColors(nodes, DEFAULT_PALETTE, { startOffset: 0 })
  assert.equal(changes.length, 0)

  const cyclic = [
    { id: 'x', mapId: 'y' },
    { id: 'y', mapId: 'x' },
  ]
  const depths = computeDepths(cyclic)
  assert.equal(depths.size, 2)
})

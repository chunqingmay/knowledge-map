import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createLearningRoutes } from '../server/learning/routes.mjs'
import { decodeBody } from '../server/learning/public-page.mjs'
import { createProviders, normalizeBaseUrl } from '../server/learning/providers.mjs'
import { createLearningSettings } from '../server/learning/learning-settings.mjs'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(join(projectRoot, 'package.json'))
const { DataStore } = require('./server/data-store.cjs')
const { MapCollection } = require('./server/map-collection.cjs')

test('DataStore.saveView 仅写入轻量侧边文件且不影响主地图读取与时间戳保护', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zhiye-datastore-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'data.json')
  const store = new DataStore(file)
  store.saveGraph({ nodes: [{ id: 'a', title: '节点' }], edges: [], uiState: { view: { x: 1, y: 2, k: 1 }, savedAt: 100 } })
  const before = await stat(file)

  store.saveView({ view: { x: 42, y: 99, k: 1.5 }, savedAt: 200 })
  const after = await stat(file)
  assert.equal(after.mtimeMs, before.mtimeMs)
  assert.equal(after.size, before.size)
  assert.equal(store.read().uiState.view.x, 42)

  // Stale saveView must not overwrite newer view state.
  store.saveView({ view: { x: 7, y: 8, k: 1 }, savedAt: 150 })
  assert.equal(store.read().uiState.view.x, 42)

  // Stale saveGraph must retain newer sidecar view state.
  store.saveGraph({ nodes: [{ id: 'a', title: '更新后节点' }], edges: [], uiState: { view: { x: 0, y: 0, k: 1 }, savedAt: 120 } })
  const latest = store.read()
  assert.equal(latest.nodes[0].title, '更新后节点')
  assert.equal(latest.uiState.view.x, 42)
})

test('MapCollection 缓存缩略图摘要并在地图变更或删除时失效', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zhiye-mapcache-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const collection = new MapCollection(join(dir, 'data.json'))
  const created = collection.create('测试地图')
  const firstList = collection.list(1)
  const item1 = firstList.maps.find((m) => m.id === created.id)
  assert.equal(item1.nodeCount, 0)
  assert.equal(collection.summaryCache.has(created.id), true)

  // Modify map and verify cache updates.
  const store = collection.storeFor(created.id)
  store.saveGraph({ nodes: [{ id: 'n1', title: '新节点', x: 10, y: 20 }], edges: [] })
  const secondList = collection.list(1)
  const item2 = secondList.maps.find((m) => m.id === created.id)
  assert.equal(item2.nodeCount, 1)

  // Delete map and verify cache & view sidecar cleanup.
  store.saveView({ view: { x: 5, y: 6, k: 1 }, savedAt: 500 })
  collection.delete(created.id)
  assert.equal(collection.summaryCache.has(created.id), false)
})

test('学习记录并发读取与内存缓存保持一致', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zhiye-records-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const route = createLearningRoutes({
    directory: dir,
    providers: { aiConfigured: false, completeJson: async () => ({}), search: async () => [], read: async () => ({}) },
  })
  const mapId = '11111111-1111-4111-8111-111111111111'
  const backup = { zhiyeLearningMapId: mapId, nodes: [{ id: 'n1', title: '概念' }], edges: [] }
  const result = { node: { id: 'n1', identity: mapId, title: '概念' }, question: 'Q', exercise: 'E' }

  const saved1 = await route('node/record', { backup, nodeId: 'n1', result, answer: 'A1', reflection: 'R1' })
  const saved2 = await route('node/record', { backup, nodeId: 'n1', result, answer: 'A2', reflection: 'R2' })
  const listed = await route('node/records', { backup, nodeId: 'n1' })
  assert.equal(listed.length, 2)
  assert.deepEqual(new Set(listed.map((r) => r.id)), new Set([saved1.id, saved2.id]))
})

test('public-page decodeBody 遇到非法 charset 时回退为 utf-8', () => {
  const bytes = Buffer.from('知野测试正文', 'utf8')
  assert.equal(decodeBody(bytes, 'text/html; charset=nonexistent-encoding-xyz'), '知野测试正文')
  assert.equal(decodeBody(bytes, 'text/plain; charset=utf-8'), '知野测试正文')
})

test('providers 与 learning-settings 支持自定义 OpenAI 兼容接口及搜索降级', async (t) => {
  assert.equal(normalizeBaseUrl('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1')
  assert.throws(() => normalizeBaseUrl('http://example.com/v1'), /HTTPS/)

  const dir = await mkdtemp(join(tmpdir(), 'zhiye-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const settings = createLearningSettings(dir, { vault: null, env: {} })
  const saved = settings.save({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b', apiKey: 'sk-local-test-key' })
  assert.equal(saved.provider, 'OpenAI 兼容服务')
  assert.equal(saved.baseUrl, 'http://127.0.0.1:11434/v1')
  assert.equal(saved.model, 'qwen2.5:14b')

  let capturedBody
  const providers = createProviders({
    apiKey: 'sk-local-test-key',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
    fetchResponse: async (_url, init) => {
      capturedBody = JSON.parse(init.body)
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 })
    },
  })
  assert.deepEqual(await providers.search('test'), [])
  const output = await providers.completeJson({ instructions: 'test', input: 'hi' })
  assert.deepEqual(output, { ok: true })
  assert.equal(Object.hasOwn(capturedBody, 'thinking'), false)
})

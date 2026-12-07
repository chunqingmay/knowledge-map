import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { prepareDesktop } from '../desktop.mjs'
import { createProviders, deepSeekBaseUrl } from '../server/learning/providers.mjs'
import { createLearningSettings } from '../server/learning/learning-settings.mjs'
import { extractHtml, readPublicPage } from '../server/learning/public-page.mjs'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))

test('知野学习接口使用本机会话，并在独立地图数据中保存练习记录', async (t) => {
  const root = projectRoot
  const require = createRequire(join(root, 'package.json'))
  const { createApplication } = require('./server/application.cjs')
  const { project, validate } = require('./public/maps.js')
  const temporary = await mkdtemp(join(tmpdir(), 'zhiye-learning-test-'))
  assert.equal(dirname(temporary), tmpdir())
  const providers = mockProviders()
  const dataFile = join(temporary, 'data.json')
  const { server } = createApplication({ dataFile, learningProviders: providers })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    await rm(temporary, { recursive: true, force: true })
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  const page = await (await fetch(origin)).text()
  assert.match(page, /\/app\/learning\.js/)
  assert.match(page, /\/learning\.css/)
  assert.match(page, /\/app\/organize-layout\.js/)
  assert.match(page, /\/app\/organize-hierarchy\.js/)
  assert.match(page, /\/app\/organize-relations\.js/)
  assert.match(page, /\/app\/map-organize\.js/)
  const token = page.match(/LOCAL_TOKEN = '([a-f0-9]+)'/)?.[1]
  assert.ok(token)

  async function post(route, input, authenticate = true) {
    const response = await fetch(`${origin}/api/learning/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authenticate ? { 'x-local-token': token } : {}) },
      body: JSON.stringify(input),
    })
    const output = await response.json()
    return { output, status: response.status }
  }

  assert.equal((await post('config', {}, false)).status, 403)
  const settings = (await post('config', {})).output
  assert.equal(settings.aiConfigured, true)
  assert.equal(settings.provider, 'DeepSeek')
  assert.equal(settings.baseUrl, 'https://api.deepseek.com')
  assert.equal(settings.apiKey, undefined)
  const text = '# 网络协议\n\n## HTTP\n描述请求和响应。\n\n### 请求方法\n给服务端说明操作意图。\n'
  const { output: conversion } = await post('outline/convert', { text })
  assert.ok(validate(conversion.backup.nodes))
  assert.equal(conversion.report.nodeCount, 2)
  const backup = { ...conversion.backup, zhiyeLearningMapId: randomUUID() }
  const nodeId = backup.nodes.find((node) => node.outlineTitle === '请求方法').id
  const studyInput = {
    backup, nodeId, discipline: 'programming', question: 'HEAD 返回什么？',
    qualifiers: { problemType: 'api', project: 'HTTP', version: '1.1' },
  }
  const { output: lesson, status: studyStatus } = await post('node/study', studyInput)
  assert.equal(studyStatus, 200, JSON.stringify(lesson))
  assert.deepEqual(lesson.node.path.map(({ name }) => name), ['HTTP', '请求方法'])
  assert.match(lesson.main?.url || '', /\/v1\.1\//, JSON.stringify(lesson.pending))
  assert.equal(lesson.exercise, '用一句话说明 HEAD 的响应特点。')
  const programmedBook = (await post('node/textbook', studyInput)).output
  assert.equal(programmedBook.textbook.sources[0].url, programSource.url)
  assert.equal(programmedBook.textbook.sections[0].blocks[1].language, 'python')

  const saveGraph = (graph) => fetch(`${origin}/api/data`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-local-token': token }, body: JSON.stringify(graph),
  });
  assert.equal((await saveGraph(backup)).status, 200);
  const storedBooks = await Promise.all([post('node/textbook', { ...studyInput, saveToElement: true }),
    post('node/textbook', { ...studyInput, saveToElement: true })]);
  assert.ok(storedBooks.every(({ status, output }) => status === 200 && output.textbookSave.id && !output.textbookSave.error));
  assert.notEqual(storedBooks[0].output.textbookSave.id, storedBooks[1].output.textbookSave.id);
  assert.equal((await saveGraph(backup)).status, 200); // A second tab still has the pre-generation graph.
  const persisted = JSON.parse(await readFile(dataFile, 'utf8'));
  const nodeVersions = persisted.nodes.find(({ id }) => id === nodeId).learningTextbooks;
  assert.deepEqual(new Set(nodeVersions.map(({ id }) => id)),
    new Set(storedBooks.map(({ output }) => output.textbookSave.id)));
  assert.equal((await post('node/textbook/save', { ...studyInput, saveToElement: true, version: nodeVersions[0] })).status, 200);
  assert.equal(JSON.parse(await readFile(dataFile, 'utf8')).nodes.find(({ id }) => id === nodeId).learningTextbooks.length, 2);
  assert.equal((await post('node/textbook', { ...studyInput, saveToElement: true,
    backup: { ...backup, zhiyeLearningMapId: randomUUID() } })).status, 400);

  const humanitiesBackup = { zhiyeLearningMapId: randomUUID(), nodes: [{ id: 'zhuangzi', title: '庄子 · 逍遥游' }], edges: [] }
  const historicalBook = (await post('node/textbook', { backup: humanitiesBackup, nodeId: 'zhuangzi', discipline: 'humanities' })).output
  const quote = historicalBook.textbook.sections.flatMap(({ blocks }) => blocks).find(({ kind }) => kind === 'quote')
  assert.deepEqual([quote.text, quote.sourceUrl], [humanSource.evidence, humanSource.url])
  assert.ok(historicalBook.textbook.sources.some(({ url }) => url === humanSource.url))
  const { output: automaticProgram } = await post('node/short-lesson', { backup, nodeId });
  assert.equal(automaticProgram.discipline, 'programming');
  assert.deepEqual(automaticProgram.textbook.shortLesson.evidence.entries[0], {
    title: programSource.title, url: programSource.url, location: programSource.location, excerpt: programSource.evidence,
  });
  assert.equal(automaticProgram.textbook.shortLesson.evidence.status, 'supported');
  const { output: automaticHumanities } = await post('node/short-lesson', { backup: humanitiesBackup, nodeId: 'zhuangzi' });
  assert.equal(automaticHumanities.discipline, 'humanities');
  assert.equal(automaticHumanities.textbook.shortLesson.evidence.status, 'inference');
  assert.equal(automaticHumanities.textbook.shortLesson.evidence.entries[0].excerpt, humanSource.evidence);
  assert.equal(automaticHumanities.textbook.shortLesson.practice, undefined);
  const { output: programGuide } = await post('node/study-guide', { backup, nodeId, question: '只讲另一个概念' });
  assert.equal(programGuide.discipline, 'programming');
  assert.equal(programGuide.question, null);
  assert.equal(programGuide.exercise, null);
  assert.equal(programGuide.textbook.title, '请求方法');
  assert.deepEqual(programGuide.textbook.studyGuide.sections.map(({ key }) => key), ['what', 'why', 'how']);
  assert.equal(programGuide.textbook.studyGuide.sections[2].evidence.entries[0].excerpt, programSource.evidence);
  assert.equal(programGuide.textbook.studyGuide.actions[0].source.url, programSource.url);
  assert.ok(programGuide.textbook.studyGuide.actions.every(({ goal, material, action, observation }) => goal && material && action && observation));
  const { output: humanitiesGuide } = await post('node/study-guide', { backup: humanitiesBackup, nodeId: 'zhuangzi' });
  assert.equal(humanitiesGuide.discipline, 'humanities');
  assert.equal(humanitiesGuide.textbook.studyGuide.sections[2].evidence.status, 'inference');
  assert.equal(humanitiesGuide.textbook.studyGuide.actions[0].source.url, humanSource.url);
  const submissionId = randomUUID()
  const answerInput = { ...studyInput, result: lesson, submissionId, answer: '没有响应内容。' }
  const { output: record } = await post('node/record', answerInput)
  assert.equal(record.answer, '没有响应内容。')
  assert.equal(record.review, '作答辨认出了 HEAD 的核心行为。')
  assert.equal(JSON.parse(await readFile(join(temporary, 'learning-records', `${record.id}.json`), 'utf8')).id, record.id)
  assert.deepEqual((await post('node/record', answerInput)).output, record)
  assert.equal((await post('node/records', { backup, nodeId })).output[0].id, record.id)
  assert.deepEqual((await post('node/records', {
    backup: { ...backup, zhiyeLearningMapId: randomUUID() }, nodeId,
  })).output, [])
  assert.deepEqual((await post('node/records', { backup: conversion.backup, nodeId })).output, [])

  const splitText = Buffer.from(JSON.stringify({ text: '# 算法\n## 数据结构' }))
  const splitIndex = splitText.indexOf(Buffer.from('数')) + 1
  const splitOutput = await new Promise((resolve, reject) => {
    const client = request(`${origin}/api/learning/outline/convert`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-local-token': token },
    }, async (response) => {
      try { resolve(JSON.parse(await new Response(response).text())) } catch (error) { reject(error) }
    })
    client.on('error', reject)
    client.write(splitText.subarray(0, splitIndex))
    setTimeout(() => client.end(splitText.subarray(splitIndex)), 20)
  })
  assert.equal(splitOutput.outline.nodes[0].title, '数据结构')

  const { output: firstBatch } = await post('outline/generate', { domain: '数据库' })
  assert.equal(firstBatch.checkpoint.nextIndex, 3)
  assert.deepEqual((await post('outline/checkpoint', {})).output.checkpoint, firstBatch.checkpoint)
  const { output: finished } = await post('outline/generate', { checkpoint: firstBatch.checkpoint })
  assert.equal(finished.report.nodeCount, 6)
  assert.deepEqual((await post('outline/checkpoint', {})).output, { checkpoint: null })

  const { output: overview } = await post('outline/draw', { domain: '数据库' })
  assert.equal(overview.report.nodeCount, 3)
  assert.ok(overview.outline.nodes.every(({ parentId }) => parentId === null))
  const parentId = overview.outline.nodes[1].id
  const { output: expanded } = await post('outline/expand', { outline: overview.outline, parentId })
  assert.deepEqual(expanded.outline.nodes.slice(0, 3), overview.outline.nodes)
  assert.equal(expanded.outline.nodes.at(-1).parentId, parentId)
  assert.equal(expanded.outline.identity, overview.outline.identity)
  assert.equal((await post('outline/expand', { outline: expanded.outline, parentId })).status, 400)
  for (const original of [expanded.outline, expanded.backup]) {
    const { output: reloaded } = await post('outline/load', { text: `\uFEFF${JSON.stringify(original)}`, filename: '目录.json' })
    assert.deepEqual(reloaded.backup, expanded.backup)
  }
  const { output: historicalPreview } = await post('outline/load', { text: JSON.stringify(firstBatch.checkpoint), filename: '旧进度.json' })
  assert.equal(historicalPreview.report.nodeCount, firstBatch.checkpoint.outline.nodes.length)
  const { output: plainText } = await post('outline/load', { text: '[数据库](https://example.com)\n## 查询', filename: '目录.txt' })
  assert.equal(plainText.outline.nodes[0].title, '查询')

  const rootNode = { id: 'root', title: '根', x: 0, y: 0, _metrics: { width: 100, height: 60 } }
  const wide = [rootNode]
  for (let index = 0; index < 130_000; index++) {
    wide.push({ ...rootNode, id: `wide-${index}`, mapId: 'root' })
  }
  assert.equal(validate(wide), true)
  assert.equal(project(wide, null, new Set(['root'])).length, wide.length)

  const wideSave = await fetch(`${origin}/api/data`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-local-token': token },
    body: JSON.stringify({ nodes: [], edges: [], themes: [], preservedField: 'x'.repeat(10_000_001) }),
  })
  assert.equal(wideSave.status, 200, await wideSave.text())
  await checkMapCollectionApi(origin, token, dataFile)

  if (process.env.ZHIYE_VERIFY_BROWSER === '1') await checkBrowser(origin, temporary)
  if (process.env.ZHIYE_VERIFY_DESKTOP === '1') await checkDesktop(root, join(temporary, 'desktop'), firstBatch.checkpoint)
  await checkMapDeletionApi(origin, token, dataFile, require('./server/map-collection.cjs').MapCollection)
})

test('同一配置只允许启动一个浏览器进程', { skip: process.platform !== 'win32' }, async () => {
  const profile = fileURLToPath(new URL('../.local/browser/', import.meta.url))
  const fingerprint = createHash('sha256').update(profile.toLowerCase()).digest('hex').slice(0, 24)
  const lease = createServer()
  lease.listen(`\\\\.\\pipe\\zhiye-learning-${fingerprint}`)
  await once(lease, 'listening')
  try {
    const launcher = fileURLToPath(new URL('../start.mjs', import.meta.url))
    const second = spawn(process.execPath, [launcher, '--browser'], { stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''
    second.stderr.setEncoding('utf8').on('data', (chunk) => { error += chunk })
    const [code] = await once(second, 'close')
    assert.equal(code, 1)
    assert.match(error, /浏览器版已在运行/)
  } finally {
    await new Promise((resolve) => lease.close(resolve))
  }
})

const programSource = {
  url: 'https://manual.example.org/http/v1.1/head', title: 'HTTP reference', location: 'HEAD',
  evidence: 'The HEAD method is identical to GET except that the server MUST NOT send content in the response.',
}
const humanSource = {
  url: 'https://ctext.example.org/zhuangzi/inner-chapters', title: '庄子', location: '逍遥游',
  evidence: '北冥有鱼，其名为鲲。鲲之大，不知其几千里也。',
}

function mockProviders() {
  return {
    aiConfigured: true,
    search: async (query) => /无可读来源/.test(query) ? [unavailableSource] : [/庄子|逍遥/.test(query) ? humanSource : programSource],
    read: async ({ url }) => {
      if (url === unavailableSource.url) throw new Error('Fixture: page unavailable');
      const source = url === humanSource.url ? humanSource : programSource
      return { title: source.title, url, sections: [{ location: source.location, text: source.evidence, url }] }
    },
    completeJson: async ({ input }) => {
      if (input.task && !input.path.length) return {
        scope: '用于验证领域地图绘制。',
        nodes: ['代数', '检索', '事务'].map((title, index) => ({ key: `branch-${index}`, title, position: `学习${title}。`, expand: true })),
      }
      if (input.task) return { nodes: [{ key: 'example', title: '例子', position: '把概念用在真实问题中。', expand: false }] }
      if (input.answer) return { review: '作答辨认出了 HEAD 的核心行为。' }
      if (input.mode === 'study-guide-plan') {
        assert.equal(input.question, undefined);
        const humanities = input.discipline === 'humanities' || /庄子|逍遥/.test(input.node.name);
        return { discipline: humanities ? 'humanities' : 'programming', problemType: humanities ? 'interpretation' : 'api',
          searchTerm: humanities ? '庄子 逍遥游' : 'HTTP 请求方法', question: '这个字段应被忽略' };
      }
      if (input.mode === 'study-guide-review') return { checks: Object.fromEntries(input.sections.map(({ key, evidence }) =>
        [key, { status: evidence.status, reason: '只核对正文对本节结论的支持。' }])) };
      if (input.mode === 'study-guide') {
        const proof = input.proofs[0];
        const humanities = input.discipline === 'humanities';
        const explanations = humanities
          ? ['《逍遥游》以鲲鹏等寓言展开对尺度和处境的考察。', '巨大的尺度变化让读者重新审视从日常经验得出的判断。', '细读鲲的尺度描写，标出叙述如何超出日常经验。']
          : ['网络协议约定通信两端如何表示和理解报文。', '双方各自实现时，共享规则让接收方能够按同样的方式解释消息。', proof
            ? '用 HTTP 的 HEAD 取得响应元数据，响应不会发送消息内容。' : '没有可读规范时，先从通信双方的报文开始观察。'];
        return { sections: ['what', 'why', 'how'].map((key, index) => ({ key, text: explanations[index],
          evidence: index === 2 && proof ? { status: humanities ? 'inference' : 'supported', references: [{ id: proof.id, excerpt: proof.excerpt }] }
            : { status: 'unverified', references: [] } })), actions: humanities ? [
          { goal: '想细读叙述', material: '《逍遥游》开篇写鲲的段落。', action: '标出描写尺度的措辞。', observation: '区分原文字面信息和从中得出的解读。', sourceId: proof?.id },
          { goal: '想比较版本', material: '手边的两个《逍遥游》译本。', action: '并排读开篇相同的三句。', observation: '记下两个译本处理尺度词的差异。' },
        ] : [
          { goal: '想理解规则', material: proof ? 'HTTP 参考文档的 HEAD 节。' : '搜索 HTTP HEAD method 响应内容。',
            action: '对照读 HEAD 和 GET 对响应的要求。', observation: '记下两种方法对消息内容的区别。', sourceId: proof?.id },
          { goal: '想实际观察', material: '自己的测试服务和一条响应不为空的资源。',
            action: '对同一个资源分别发 GET 和 HEAD 请求。', observation: '比较响应头和实际收到的消息内容。' },
        ] };
      }
      if (input.mode === 'textbook-review') return { checks: {
        ...Object.fromEntries(['focus', 'explanation', 'workedExample', 'boundaries', 'exercise', 'substance']
          .map((key) => [key, { passed: true, reason: '接口测试中使用内容审查服务替身。' }])),
        conclusionEvidence: { status: input.textbook?.shortLesson?.evidence.status, reason: '核对当前结论及所引用的正文。' },
      } };
      if (input.mode === 'textbook' && input.short) {
        const proof = input.conclusionProofs[0];
        const humanities = input.discipline === 'humanities';
        const evidence = proof ? { status: humanities ? 'inference' : 'supported', references: [{ id: proof.id, excerpt: proof.excerpt }] }
          : { status: 'unverified', references: [] };
        const conclusion = humanities ? '鲲的巨大形象把读者带入超出日常尺度的叙述。' : 'HEAD 响应不发送消息内容。';
        const lesson = { title: humanities ? '从原文读庄子' : proof ? 'HEAD 请求的行为' : '待核实的 HEAD 短课',
          shortLesson: { conclusion, evidence }, sections: [{ title: '先看一个例子', blocks: [
            { kind: 'text', text: humanities ? '读开头的尺度描写，注意叙述如何超出日常经验。' : '比较 GET 与 HEAD 的响应，只有前者带响应内容。' },
            humanities ? { kind: 'quote' } : { kind: 'code', language: 'python', code: proof ? "print('HEAD：没有响应内容')" : "print('AI 示例已运行')" },
          ] }] };
        if (!humanities) lesson.shortLesson.practice = { prompt: '资源内容变长后，HEAD 响应会发送资源内容吗？',
          choices: ['会发送', '仍然不发送'], correctIndex: 1, explanation: 'HEAD 的方法语义仍要求省略响应内容。' };
        return lesson;
      }
      if (input.mode === 'textbook' && input.evidence === 'ai') return {
        title: '无来源的入门教材', sections: [{ title: '示例', blocks: [{ kind: 'text', text: '先理解基本概念。' },
          { kind: 'code', language: 'python', code: "print('AI 示例已运行')" }] }], exercise: '预测运行结果。',
      }
      if (input.mode === 'textbook') return input.discipline === 'humanities' ? {
        title: '从原文读庄子', sections: [{ title: '原文与讲解', blocks: [{ kind: 'text', text: '开篇从北冥的巨鱼讲起。' }, { kind: 'quote' }] }], exercise: '试着用自己的话讲述开篇。',
      } : {
        title: 'HEAD 请求的行为', sections: [{ title: '先看一个例子', blocks: [{ kind: 'text', text: 'HEAD 返回响应头，省去响应内容。' }, { kind: 'code', language: 'python', code: "print('HEAD：没有响应内容')" }] }], exercise: '用一句话说明 HEAD 的响应特点。',
      }
      if (input.main) return { lesson: 'HEAD 返回响应头，省去响应内容。', exercise: '用一句话说明 HEAD 的响应特点。' }
      if (input.sections && input.url === humanSource.url) return { relevant: true, kind: 'original', section: 0, quote: humanSource.evidence, reason: '直接阅读原文。', evidence: { argument: humanSource.evidence } }
      if (input.sections) return { relevant: true, kind: 'specification', section: 0, quote: programSource.evidence, reason: '通过规范定位此行为。', version: '1.1' }
      if (input.discipline === 'auto') return /庄子|逍遥/.test(input.node.name)
        ? { discipline: 'humanities', problemType: 'interpretation', question: '鲲的形象如何改变叙述尺度？', searchTerm: '庄子 逍遥游' }
        : { discipline: 'programming', problemType: 'api', question: 'HEAD 返回什么？', searchTerm: 'HEAD HTTP' }
      if (input.discipline === 'humanities') return { problemType: 'concept', question: '庄子如何写逍遥游？', searchTerm: '庄子 逍遥游' }
      return { problemType: 'api', searchTerm: 'HEAD HTTP' }
    },
  }
}

const unavailableSource = { title: '无法访问的候选', url: 'https://manual.example.org/unavailable' }

async function checkMapCollectionApi(origin, token, dataFile) {
  async function mapsApi(route, body, mapId) {
    const response = await fetch(`${origin}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-local-token': token, ...(mapId ? { 'x-zhiye-map': mapId } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.status, 200, JSON.stringify(value));
    return value;
  }

  const legacyBytes = await readFile(dataFile);
  const original = await mapsApi('maps/current');
  assert.equal(original.name, '总地图');
  assert.deepEqual(await readFile(dataFile), legacyBytes);

  const roots = [
    { id: 'left', title: '起点', x: -320, y: 40, type: 'knowledge' },
    { id: 'right', title: '终点', x: 160, y: 140, type: 'knowledge' },
  ];
  await mapsApi('data', { nodes: roots, edges: [{ from: 'left', to: 'right' }], themes: [] }, original.id);
  const created = await mapsApi('maps/create', { name: '隔离地图' });
  assert.notEqual(created.id, original.id);
  const empty = await mapsApi('data');
  assert.deepEqual(empty.nodes, []);
  assert.deepEqual(empty.edges, []);
  assert.ok(empty.zhiyeLearningMapId);

  // This represents a save still in flight from a previously opened map.
  await mapsApi('view-state', { view: { x: 23, y: 19, k: 1.2 }, savedAt: Date.now() }, original.id);
  await mapsApi('data', { nodes: roots, edges: [{ from: 'left', to: 'right' }], themes: [] }, original.id);
  assert.equal((await mapsApi('maps/current')).id, created.id);
  assert.equal((await mapsApi(`maps/current?map=${original.id}`)).id, original.id);
  assert.deepEqual((await mapsApi('data', undefined, created.id)).nodes, []);
  assert.equal((await mapsApi('data', undefined, original.id)).uiState.view.x, 23);

  const createdPath = join(dirname(dataFile), 'maps', `${created.id}.json`);
  const parkedPath = `${createdPath}.missing-for-test`;
  await rename(createdPath, parkedPath);
  try {
    const missing = await fetch(`${origin}/api/data`, {
      headers: { 'x-local-token': token, 'x-zhiye-map': created.id },
    });
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /地图文件不存在/);
    const entries = await mapsApi('maps/list', { page: 1 });
    assert.equal(entries.maps.find(({ id }) => id === created.id).availability, 'missing');
  } finally {
    await rename(parkedPath, createdPath);
  }

  for (let index = 0; index < 11; index++) await mapsApi('maps/create', { name: `第 ${index + 1} 张测试地图` });
  const first = await mapsApi('maps/list', { page: 1 });
  const second = await mapsApi('maps/list', { page: 2 });
  assert.equal(first.pageCount, 2);
  assert.equal(first.maps.length, 12);
  assert.equal(second.maps.length, 1);
  const legacyTile = first.maps.find((entry) => entry.id === original.id);
  assert.equal(legacyTile.nodeCount, roots.length);
  assert.equal(legacyTile.preview.nodes.length, roots.length);
  assert.deepEqual(legacyTile.preview.edges, [{ from: 'left', to: 'right' }]);
  await mapsApi('maps/open', { id: original.id });
  assert.equal((await mapsApi('maps/current')).id, original.id);
  assert.deepEqual((await mapsApi('data')).nodes, roots);
}

async function checkMapDeletionApi(origin, token, dataFile, MapCollection) {
  async function requestMap(route, body, mapId, authenticate = true) {
    const response = await fetch(`${origin}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authenticate ? { 'x-local-token': token } : {}),
        ...(mapId ? { 'x-zhiye-map': mapId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, value: await response.json() };
  }

  const former = (await requestMap('maps/current')).value;
  const temporary = (await requestMap('maps/create', { name: '删除流程验收地图' })).value;
  const mapFile = join(dirname(dataFile), 'maps', `${temporary.id}.json`);
  assert.equal((await requestMap('maps/delete', { id: temporary.id }, undefined, false)).status, 403);
  await access(mapFile);

  const deleted = await requestMap('maps/delete', { id: temporary.id });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.value));
  assert.equal(deleted.value.active.id, former.id);
  await assert.rejects(access(mapFile), { code: 'ENOENT' });
  const stale = await requestMap('data', { nodes: [], edges: [], themes: [] }, temporary.id);
  assert.notEqual(stale.status, 200);
  assert.equal(stale.value.code, 'MAP_NOT_FOUND');
  await assert.rejects(access(mapFile), { code: 'ENOENT' });

  let entries;
  do {
    entries = (await requestMap('maps/list', { page: 1 })).value.maps;
    for (const { id } of entries) assert.equal((await requestMap('maps/delete', { id })).status, 200);
  } while (entries.length);
  assert.equal((await requestMap('maps/current')).value, null);
  assert.equal(new MapCollection(dataFile).current(), null);
  await assert.rejects(access(dataFile), { code: 'ENOENT' });
  const revived = await requestMap('maps/create', { name: '空地图集中新建' });
  assert.equal(revived.status, 200);
  assert.equal((await requestMap('maps/current')).value.id, revived.value.id);
}

async function checkDesktop(root, dataDirectory, legacyCheckpoint) {
  const require = createRequire(join(projectRoot, 'package.json'))
  const { _electron } = require('playwright')
  // Reproduce a workspace that passes a Low integrity label to first-time package builds.
  await mkdir(dataDirectory, { recursive: true })
  execFileSync('icacls.exe', [dataDirectory, '/setintegritylevel', '(OI)(CI)Low'])
  const executablePath = await prepareDesktop(root, join(dataDirectory, 'runtime'))
  const lowLabel = readDesktopIntegrityLabel(dataDirectory);
  const appLabel = readDesktopIntegrityLabel(join(dataDirectory, 'runtime', 'resources', 'app'));
  assert.ok(lowLabel && appLabel);
  assert.notEqual(appLabel, lowLabel);
  const savedMap = join(dataDirectory, '.local', 'desktop', 'data.json');
  await mkdir(dirname(savedMap), { recursive: true });
  await writeFile(join(dirname(savedMap), 'outline-checkpoint.json'), JSON.stringify(legacyCheckpoint), 'utf8');
  const application = await _electron.launch({ executablePath, args: [] })
  try {
    const page = await application.firstWindow()
    const errors = []
    page.on('pageerror', (error) => errors.push(error))
    await checkMapOrganizeUi(page);
    await page.locator('#openTranslator').click()
    const translator = page.locator('#zhiye-translator')
    const preview = translator.getByRole('region', { name: '地图预览' })
    await translator.getByRole('status').filter({ hasText: '已恢复「数据库」的目录预览。' }).waitFor()
    await preview.getByRole('button', { name: /检索/ }).waitFor()
    const directoryFile = join(dataDirectory, '桌面目录.txt')
    await writeFile(directoryFile, '\uFEFF# 桌面验证\n## 新节点 — 只写进详情', 'utf16le')
    const picker = page.waitForEvent('filechooser')
    await translator.getByRole('button', { name: '载入目录文件' }).click()
    await (await picker).setFiles(directoryFile)
    await translator.getByRole('status').filter({ hasText: '已载入「桌面验证」。' }).waitFor()
    await preview.getByRole('button', { name: /新节点/ }).waitFor()
    const invalid = page.waitForEvent('filechooser')
    await translator.getByRole('button', { name: '载入目录文件' }).click()
    await (await invalid).setFiles({ name: '坏目录.json', mimeType: 'application/json', buffer: Buffer.from('{') })
    await translator.getByRole('status').filter({ hasText: 'JSON 格式有误' }).waitFor()
    await preview.getByRole('button', { name: /新节点/ }).waitFor()
    await preview.getByRole('button', { name: '创建分支', exact: true }).click()
    await page.locator('#learnFromSelection').click()
    await page.locator('#zhiye-study .zhiye-learning-context').filter({ hasText: '桌面验证' }).waitFor()
    await page.keyboard.press('Escape');
    await page.evaluate(() => panel(data.nodes.find((node) => node.outlineTitle === '新节点').id));
    assert.equal(await page.getByLabel('标题', { exact: true }).inputValue(), '新节点');
    assert.equal(await page.getByLabel('详情', { exact: true }).inputValue(), '只写进详情');
    await page.getByLabel('详情', { exact: true }).fill('修改后的详情');
    await page.evaluate(() => flushPendingChanges());
    await page.locator('#close').click();
    await page.locator('#mapNavigation').getByRole('button', { name: '总地图', exact: true }).click();
    await checkDesktopTextbook(page, dirname(savedMap));
    const originalWindow = await readWindowState(application);
    const checkNativeWindow = async () => assert.deepEqual(await readWindowState(application), originalWindow);
    await checkMapCollectionUi(page, { checkNativeWindow });
    const stored = JSON.parse(await readFile(savedMap, 'utf8'));
    assert.ok(stored.nodes.some((node) => node.outlineTitle === '桌面验证'));
    assert.equal(stored.nodes.find((node) => node.outlineTitle === '新节点').description, '修改后的详情');
    await checkLastMapUi(page, checkNativeWindow);
    assert.deepEqual(errors, [])
  } finally {
    const closed = application.waitForEvent('close', { timeout: 15_000 })
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await closed
  }
  await assert.rejects(access(savedMap), { code: 'ENOENT' });
}

async function checkDesktopTextbook(page, profile) {
  await page.locator('#openLearningSettings').click();
  const settings = page.locator('#zhiye-api-settings');
  const testKey = 'sk-test-desktop-key';
  await settings.getByLabel('API Key', { exact: true }).fill(testKey);
  await settings.getByRole('button', { name: '保存设置' }).click();
  await page.waitForFunction(async () => (await api('learning/config', {})).keyPersistence === 'desktop');
  assert.equal(await settings.getByLabel('API Key', { exact: true }).inputValue(), '');
  const configurationBytes = await readFile(join(profile, 'learning-settings.json'), 'utf8');
  assert.equal(configurationBytes.includes(testKey), false);
  assert.ok(JSON.parse(configurationBytes).protectedKey);
  await page.keyboard.press('Escape');
  await page.evaluate((source) => {
    const dialog = document.createElement('dialog');
    dialog.id = 'test-generated-textbook';
    document.body.append(dialog);
    renderTextbook(dialog, {
      title: '桌面代码隔离验收',
      sections: [{ title: '运行示例', blocks: [
        { kind: 'code', language: 'javascript', code: "console.log('桌面 JS 运行成功')" },
        { kind: 'code', language: 'python', code: "from statistics import mean\nprint('桌面 Python', mean([2, 4, 6]))" },
      ] }],
      sources: [{ title: source.title, url: source.url }],
    });
    dialog.showModal();
  }, programSource);
  const book = page.locator('#test-generated-textbook');
  await book.getByRole('button', { name: '运行代码' }).nth(0).click();
  await book.locator('.zhiye-textbook-output').filter({ hasText: '桌面 JS 运行成功' }).waitFor({ timeout: 5000 });
  await book.getByRole('button', { name: '运行代码' }).nth(1).click();
  await expectPythonOutput(book, '桌面 Python 4');
  await book.evaluate((dialog) => { dialog.close(); dialog.remove(); });
}

async function expectPythonOutput(book, text) {
  const output = book.locator('.zhiye-textbook-output');
  try {
    await output.filter({ hasText: text }).waitFor({ timeout: 20_000 });
  } catch (error) {
    assert.fail(`${error.message}\n教材输出：${(await output.allTextContents()).join('\n')}`);
  }
}

function readWindowState(application) {
  return application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    return { bounds: window.getBounds(), fullscreen: window.isFullScreen(), maximized: window.isMaximized() };
  });
}

async function checkMapOrganizeUi(page) {
  const menu = page.locator('#mapOrganize');
  await page.waitForFunction(() => viewReady);
  assert.equal(await page.locator('#new + #mapOrganize + #mapCollection').count(), 1);
  const original = await page.evaluate(() => ({ nodes: data.nodes, edges: data.edges,
    camera: { ...view }, expanded: [...expandedNodes], selection: [...picked], undo: [...undoStack], search: $('search').value }));
  const arrangedView = { x: 260, y: 60, k: 1.2 };
  const fixture = [
    { id: 'parent', title: '展开的父元素', description: '保留这段详情', x: 0, y: 0 },
    { id: 'overlap', title: '会占用较多空间的长标题'.repeat(5), x: 45, y: 6 },
    { id: 'distant', title: '已舒展的元素', x: 680, y: -320 },
    { id: 'footprint', title: '与子元素靠近的卡片', x: -8, y: 135 },
    { id: 'child', title: '内联子元素', mapId: 'parent', x: 30, y: 40 },
    { id: 'hidden-child', title: '收起的子元素', mapId: 'overlap', x: 72, y: 88 },
  ];
  const edges = [{ id: 'relation', from: 'child', to: 'footprint', label: '关联' }];
  const arrange = async (command) => {
    await menu.locator('summary').click();
    await menu.getByRole('button', { name: command, exact: true }).click();
  };
  const readMap = () => page.evaluate(() => ({ nodes: JSON.parse(JSON.stringify(data.nodes)), edges: data.edges, camera: { ...view },
    undoCount: undoStack.length, projected: Object.fromEntries(visible({ ignoreSearch: true }).map(({ id, x, y }) => [id, { x, y }])) }));
  const installMap = (nodes, edges, { opened = [], selection = [], stackedAt } = {}) => page.evaluate(
    ({ nodes, edges, camera, opened, selection, stackedAt }) => {
      data.nodes = nodes;
      data.edges = edges;
      view = camera;
      $('search').value = '';
      expandedNodes.clear();
      for (const id of opened) expandedNodes.add(id);
      picked = new Set(selection);
      undoStack.length = 0;
      // 将可见后代从浅到深堆到同一位置，覆盖任意层级的内联偏移换算。
      const stacked = stackedAt ? data.nodes.filter(({ mapId }) => mapId) : [];
      for (const node of stacked) {
        const projection = visible({ ignoreSearch: true }).find(({ id }) => id === node.id);
        if (!projection) continue;
        node.inlineOffset = {
          x: (node.inlineOffset?.x ?? 0) + (stackedAt.x - projection.x) / projection._parentScale,
          y: (node.inlineOffset?.y ?? 0) + (stackedAt.y - projection.y) / projection._parentScale,
        };
      }
      draw();
    }, { nodes, edges, camera: arrangedView, opened, selection, stackedAt });
  try {
    await installMap(fixture, edges, { opened: ['parent'], selection: ['parent', 'child'] });
    const starting = await readMap();
    await arrange('整理选中');
    const selectedGroup = await readMap();
    const displacement = (state, id, axis) => state.projected[id][axis] - starting.projected[id][axis];
    assert.notDeepEqual(selectedGroup.projected.parent, starting.projected.parent);
    for (const axis of ['x', 'y']) {
      assert.ok(Math.abs(displacement(selectedGroup, 'parent', axis) - displacement(selectedGroup, 'child', axis)) < 1e-7);
    }
    assert.deepEqual(selectedGroup.nodes.slice(1), fixture.slice(1));
    assert.deepEqual(selectedGroup.camera, arrangedView);
    assert.equal(selectedGroup.undoCount, 1);
    await page.locator('#undoDelete').click();
    assert.deepEqual((await readMap()).nodes, fixture);

    await page.evaluate(() => { picked = new Set(['child']); draw(); });
    await page.locator('#search').fill('长标题');
    await arrange('整理选中');
    const selectedChild = await readMap();
    assert.notDeepEqual(selectedChild.projected.child, starting.projected.child);
    assert.ok(selectedChild.nodes.find(({ id }) => id === 'child').inlineOffset);
    assert.deepEqual(selectedChild.nodes.filter(({ id }) => id !== 'child'), fixture.filter(({ id }) => id !== 'child'));
    await page.locator('#undoDelete').click();
    assert.deepEqual((await readMap()).nodes, fixture);

    await page.locator('#search').fill('');
    await arrange('整理当前层');
    const layer = await readMap();
    assert.notDeepEqual(layer.nodes, fixture);
    assert.deepEqual(layer.nodes.filter(({ id }) => ['distant', 'child', 'hidden-child'].includes(id)),
      fixture.filter(({ id }) => ['distant', 'child', 'hidden-child'].includes(id)));
    assert.deepEqual(layer.edges, edges);
    assert.deepEqual(layer.camera, arrangedView);
    assert.equal(layer.undoCount, 1);
    await arrange('整理当前层');
    assert.deepEqual(await readMap(), layer);
    await page.evaluate(() => flushPendingChanges());
    const persisted = await page.evaluate(() => api('data'));
    assert.deepEqual(persisted.nodes, layer.nodes);
    await page.locator('#undoDelete').click();
    assert.deepEqual((await readMap()).nodes, fixture);

    await checkExpandedMapOrganizing(page, { arrange, readMap, installMap });
    await checkRelationshipOrganizing(page, { arrange, readMap, installMap });
  } finally {
    await page.evaluate(({ nodes, edges, camera, expanded, selection, undo, search }) => {
      data.nodes = nodes;
      data.edges = edges;
      view = camera;
      $('search').value = search;
      expandedNodes.clear();
      for (const id of expanded) expandedNodes.add(id);
      picked = new Set(selection);
      undoStack.splice(0, undoStack.length, ...undo);
      draw();
      return flushPendingChanges();
    }, original);
  }
}

function assertOnlyPositionsChanged(before, after) {
  const cardData = ({ x, y, inlineOffset, ...node }) => node;
  assert.deepEqual(after.nodes.map(cardData), before.nodes.map(cardData));
  assert.deepEqual(after.edges, before.edges);
  assert.deepEqual(after.camera, before.camera);
  assert.equal(after.undoCount, 1);
}

async function overlappingCards(page) {
  return page.locator('#nodes .node').evaluateAll((cards) => {
    const boxes = cards.map((card) => ({ id: card.dataset.nodeId, box: card.getBoundingClientRect() }));
    const pairs = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const { box: a, id: first } = boxes[i];
        const { box: b, id: second } = boxes[j];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.01 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.01) {
          pairs.push([first, second].sort().join(':'));
        }
      }
    }
    return pairs;
  });
}

async function checkExpandedMapOrganizing(page, { arrange, readMap, installMap }) {
  const nodes = [
    { id: 'a-root', title: '模型与算法', description: '保留分支定位', x: 240, y: 160 },
    { id: 'b-root', title: '评估与模型选择', x: 295, y: 190 },
    { id: 'a-child', title: '线性模型', mapId: 'a-root', x: 15, y: 25 },
    { id: 'b-child', title: '评估指标', mapId: 'b-root', x: 35, y: 45 },
    { id: 'a-grandchild', title: '线性回归', mapId: 'a-child', x: 50, y: 70 },
    { id: 'hidden', title: '收起的后代', mapId: 'a-grandchild', x: 60, y: 80 },
  ];
  const links = [{ id: 'uses', from: 'a-grandchild', to: 'b-child', label: '性能衡量', route: 'straight' }];
  await installMap(nodes, links, { opened: ['a-root', 'a-child', 'b-root'], stackedAt: { x: 240, y: 160 } });
  const before = await readMap();
  const collisions = await overlappingCards(page);
  assert.ok(collisions.includes('a-child:a-root'), 'fixture has an overlap inside an expanded branch');
  assert.ok(collisions.includes('a-grandchild:b-child'), 'fixture has an overlap between levels in different branches');
  for (const mode of ['整理当前层', '按关系整理']) {
    await arrange(mode);
    const after = await readMap();
    assert.deepEqual(await overlappingCards(page), [], mode);
    assertOnlyPositionsChanged(before, after);
    assert.ok(after.nodes.slice(0, 2).some(({ x, y }, index) => x !== nodes[index].x || y !== nodes[index].y));
    assert.notDeepEqual(after.nodes.find(({ id }) => id === 'a-child').inlineOffset,
      before.nodes.find(({ id }) => id === 'a-child').inlineOffset);
    assert.deepEqual(after.nodes.find(({ id }) => id === 'hidden'), nodes.at(-1));
    await page.evaluate(() => flushPendingChanges());
    const saved = await page.evaluate(() => api('data'));
    assert.deepEqual(saved.nodes, after.nodes);
    await page.locator('#undoDelete').click();
    assert.deepEqual(await readMap(), before);
  }
}

async function renderedRelations(page) {
  return page.locator('#edges path.edge-visible').evaluateAll((paths) => paths.map((path) => {
    const length = path.getTotalLength();
    const { x, y } = path.getPointAtLength(0);
    const end = path.getPointAtLength(length);
    return { length, start: { x, y }, end: { x: end.x, y: end.y } };
  }));
}

function crosses([a, b]) {
  const orientation = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return orientation(a.start, a.end, b.start) * orientation(a.start, a.end, b.end) < 0 &&
    orientation(b.start, b.end, a.start) * orientation(b.start, b.end, a.end) < 0;
}

async function checkRelationshipOrganizing(page, { arrange, readMap, installMap }) {
  const corners = [
    { id: 'a', title: '左上', x: 0, y: 0 }, { id: 'b', title: '左下', x: 0, y: 360 },
    { id: 'c', title: '右上', x: 660, y: 0 }, { id: 'd', title: '右下', x: 660, y: 360 },
  ];
  const diagonals = [
    { id: 'diagonal-a', from: 'a', to: 'd', label: '前置', route: 'straight' },
    { id: 'diagonal-b', from: 'b', to: 'c', label: '应用', route: 'straight' },
  ];
  await installMap(corners, diagonals);
  const crossed = await readMap();
  const beforeLines = await renderedRelations(page);
  assert.equal(beforeLines.length, 2);
  assert.ok(crosses(beforeLines));
  await arrange('按关系整理');
  assert.ok(!crosses(await renderedRelations(page)));
  assert.deepEqual(await overlappingCards(page), []);
  assertOnlyPositionsChanged(crossed, await readMap());
  await page.locator('#undoDelete').click();
  assert.deepEqual(await readMap(), crossed);

  const spaced = [
    { id: 'source', title: '出发点', x: 0, y: 0 },
    { id: 'target', title: '关联内容', x: 1500, y: 0 },
    { id: 'independent', title: '独立主题', x: 720, y: 440 },
  ];
  await installMap(spaced, [{ id: 'join', from: 'source', to: 'target', label: '关联', route: 'straight' }]);
  const separated = await readMap();
  const [oldLink] = await renderedRelations(page);
  await arrange('按关系整理');
  const grouped = await readMap();
  const [newLink] = await renderedRelations(page);
  assert.ok(newLink.length < oldLink.length);
  assert.deepEqual(await overlappingCards(page), []);
  assert.deepEqual(grouped.nodes.find(({ id }) => id === 'independent'), spaced.at(-1));
  assertOnlyPositionsChanged(separated, grouped);
  await page.locator('#undoDelete').click();
  assert.deepEqual(await readMap(), separated);
}

function readDesktopIntegrityLabel(directory) {
  const acl = execFileSync('icacls.exe', [directory], { encoding: 'utf8' });
  return acl.match(/^[ \t]*(.+?):(?:\(I\))?\(OI\)\(CI\)\(NW\)[ \t]*\r?$/m)?.[1];
}

async function checkLastMapUi(page, checkNativeWindow) {
  const menu = page.locator('#mapCollection');
  const gallery = page.locator('#mapCollectionGallery');
  const create = page.locator('#mapCollectionCreate');
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: '现有地图' }).click();
  const card = gallery.locator('.map-collection-card');
  await card.waitFor();
  assert.equal(await card.count(), 1);
  await card.hover();
  await gallery.getByRole('button', { name: '删除总地图', exact: true }).click();
  await page.locator('#mapCollectionDelete').getByRole('button', { name: '确认删除', exact: true }).click();
  await gallery.getByText('暂无地图。点击「新建地图」开始。', { exact: true }).waitFor();
  await checkNativeWindow();
  assert.equal(await gallery.locator('.map-collection-card').count(), 0);
  await gallery.getByRole('button', { name: '新建地图', exact: true }).click();
  await create.getByLabel('地图名称').fill('删空后新建');
  await create.getByRole('button', { name: '新建', exact: true }).click();
  await page.locator('main h1').filter({ hasText: '删空后新建' }).waitFor();
  await checkNativeWindow();
}

async function checkBrowser(origin, temporary) {
  const require = createRequire(join(projectRoot, 'package.json'))
  const { chromium } = require('playwright')
  const executablePath = join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe')
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error))
    await page.goto(origin)
    await checkMapOrganizeUi(page);
    await page.locator('#openTranslator').click()
    const translator = page.locator('#zhiye-translator')
    const preview = translator.getByRole('region', { name: '地图预览' })
    const left = await translator.getByLabel('领域', { exact: true }).boundingBox()
    assert.ok((await preview.boundingBox()).x >= left.x + left.width)
    assert.equal(await translator.getByRole('button', { name: /继续绘制|导出进度/ }).count(), 0)
    await translator.getByLabel('领域', { exact: true }).fill('数据库')
    await translator.getByRole('button', { name: 'AI 绘制目录' }).click()
    await preview.getByText('3 个元素 · 3 个一级板块 · 0 条关系').waitFor()
    await preview.getByRole('button', { name: /检索/ }).click()
    await preview.getByRole('button', { name: '生成子目录' }).click()
    await preview.getByRole('button', { name: /例子/ }).waitFor()
    await preview.getByRole('button', { name: '生成子目录' }).click()
    await translator.getByRole('status').filter({ hasText: /重复/ }).waitFor()
    await preview.getByText('4 个元素 · 3 个一级板块 · 0 条关系').waitFor()
    await preview.getByRole('button', { name: '返回上一级' }).click()
    await preview.getByRole('button', { name: /检索/ }).waitFor()
    await translator.getByLabel('Markdown 目录').fill('# 网络协议\n## HTTP\n请求响应机制。')
    await translator.getByRole('button', { name: '转换目录' }).click()
    await preview.getByText('1 个元素 · 1 个一级板块 · 0 条关系').waitFor()
    await preview.getByRole('button', { name: '创建分支', exact: true }).click()
    await translator.waitFor({ state: 'hidden' })
    const wrapperId = await page.evaluate(() => data.nodes.find((node) => node.outlineTitle === '网络协议').id);
    let guideRequests = 0;
    page.on('request', (request) => { if (request.url().endsWith('/api/learning/node/study-guide')) guideRequests++; });
    await page.locator('#learnFromSelection').click()
    const learner = page.locator('#zhiye-study')
    await learner.locator('.zhiye-learning-context').filter({ hasText: '网络协议' }).waitFor()
    await learner.getByRole('heading', { name: '网络协议', exact: true }).waitFor();
    assert.equal(await learner.getByLabel('学科').isVisible(), false);
    assert.equal(guideRequests, 1);
    for (const name of ['是什么', '为什么', '怎么做', '怎么学']) await learner.getByRole('heading', { name, exact: true }).waitFor();
    await learner.getByRole('link', { name: '直接看怎么学' }).click();
    const how = learner.locator('[data-section="how"]');
    await how.getByText('依据', { exact: true }).click();
    await learner.getByText(programSource.evidence, { exact: true }).waitFor();
    assert.equal(await how.locator('.zhiye-lesson-evidence a').getAttribute('href'), programSource.url);
    assert.equal(await learner.locator('.zhiye-lesson-practice, .zhiye-textbook-run').count(), 0);
    assert.equal(await learner.locator('.zhiye-study-guide-option').count(), 2);
    await learner.getByText('比较响应头和实际收到的消息内容。', { exact: true }).waitFor();
    const sourceLink = learner.locator('.zhiye-textbook-sources a');
    assert.equal(await sourceLink.getAttribute('href'), programSource.url);
    const downloadStarted = page.waitForEvent('download');
    await learner.getByRole('button', { name: '导出 HTML 教材' }).click();
    const download = await downloadStarted;
    const textbookFile = join(temporary, '知野教材.html');
    await download.saveAs(textbookFile);
    const exported = await browser.newPage();
    await exported.goto(pathToFileURL(textbookFile).href);
    await exported.getByRole('link', { name: '直接看怎么学' }).click();
    await exported.getByRole('heading', { name: '想实际观察', exact: true }).waitFor();
    assert.equal(await exported.locator('.zhiye-textbook-sources a').getAttribute('href'), programSource.url);
    await exported.close();
    assert.equal(guideRequests, 1);
    await learner.getByText('调整生成范围', { exact: true }).click();
    await learner.getByLabel('学科').selectOption('programming');
    await learner.getByLabel('项目', { exact: true }).fill('无可读来源');
    await learner.getByRole('button', { name: '重新生成指南' }).click();
    await learner.getByText('没有可读规范时，先从通信双方的报文开始观察。', { exact: true }).waitFor();
    await how.getByText('待核实', { exact: true }).waitFor();
    assert.equal(await learner.locator('.zhiye-textbook-sources a').count(), 0);
    const fallbackDownload = page.waitForEvent('download');
    await learner.getByRole('button', { name: '导出 HTML 教材' }).click();
    const fallbackFile = join(temporary, 'AI 教材.html');
    await (await fallbackDownload).saveAs(fallbackFile);
    assert.match(await readFile(fallbackFile, 'utf8'), /暂未找到可回查的依据/);
    await page.keyboard.press('Escape');
    await page.reload();
    await page.waitForFunction(() => typeof data !== 'undefined' && data?.nodes?.length && viewReady);
    const savedVersions = await page.evaluate(async (id) => (await api('data')).nodes.find((node) => node.id === id).learningTextbooks, wrapperId);
    assert.deepEqual(savedVersions.map(({ result }) => result.textbook.studyGuide.sections[2].evidence.status), ['supported', 'unverified']);
    await page.evaluate((id) => { picked = new Set([id]); draw(); }, wrapperId);
    await page.locator('#learnFromSelection').click();
    await learner.getByText('没有可读规范时，先从通信双方的报文开始观察。', { exact: true }).waitFor();
    assert.equal(guideRequests, 2);
    await learner.getByText('已保存的教材', { exact: true }).click();
    await learner.getByLabel('教材版本').selectOption(savedVersions[0].id);
    await learner.getByText('用 HTTP 的 HEAD 取得响应元数据，响应不会发送消息内容。', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#openTranslator').click();
    await preview.getByRole('button', { name: /HTTP/ }).waitFor();
    await preview.getByRole('button', { name: '生成子目录' }).click();
    await preview.getByRole('button', { name: /例子/ }).waitFor();
    await preview.getByRole('button', { name: '创建分支', exact: true }).click();
    await translator.waitFor({ state: 'hidden' });
    const children = await page.evaluate((id) => data.nodes.filter((node) => node.mapId === id).map(({ title, description }) => ({ title, description })), wrapperId);
    assert.deepEqual(children.map(({ title }) => title), ['HTTP', '例子']);
    assert.equal(children[0].description, '请求响应机制。');
    await checkMapCollectionUi(page, { galleryHasSecondPage: true });
    const removedElsewhere = await page.evaluate(() => api('maps/create', { name: '别处删除的测试地图' }));
    const staleTab = await browser.newPage();
    await staleTab.goto(`${origin}/?map=${removedElsewhere.id}`);
    await staleTab.locator('main h1').filter({ hasText: '别处删除的测试地图' }).waitFor();
    await page.evaluate((id) => api('maps/delete', { id }), removedElsewhere.id);
    const menu = staleTab.locator('#mapCollection');
    await menu.locator('summary').click();
    await menu.getByRole('button', { name: '现有地图' }).click();
    await staleTab.locator('#mapCollectionGallery .map-collection-card').filter({ hasText: '总地图' }).click();
    await staleTab.locator('main h1').filter({ hasText: '总地图' }).waitFor();
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

async function checkMapCollectionUi(page, { galleryHasSecondPage = false, checkNativeWindow = async () => {} } = {}) {
  const menu = page.locator('#mapCollection');
  const gallery = page.locator('#mapCollectionGallery');
  const create = page.locator('#mapCollectionCreate');
  const heading = page.locator('main h1');
  assert.equal(await page.locator('#new + #mapOrganize + #mapCollection').count(), 1);
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: '新建地图' }).click();
  await create.getByLabel('地图名称').fill('新建界面验收地图');
  await create.getByRole('button', { name: '新建', exact: true }).click();
  await heading.filter({ hasText: '新建界面验收地图' }).waitFor();
  assert.equal(await page.locator('[data-node-id]').count(), 0);

  await menu.locator('summary').click();
  await menu.getByRole('button', { name: '现有地图' }).click();
  const original = gallery.locator('.map-collection-card').filter({ hasText: '总地图' });
  await original.waitFor();
  await checkNativeWindow();
  const fillsViewport = await gallery.evaluate((dialog) => {
    const bounds = dialog.getBoundingClientRect();
    return Math.abs(bounds.x) < 2 && Math.abs(bounds.y) < 2 &&
      Math.abs(bounds.width - window.innerWidth) < 2 && Math.abs(bounds.height - window.innerHeight) < 2;
  });
  assert.ok(fillsViewport);
  assert.ok(await original.locator('svg').count());
  await checkDeleteHover(gallery, original);
  if (galleryHasSecondPage) {
    assert.equal(await gallery.locator('.map-collection-card').count(), 12);
    const grid = await gallery.locator('.map-collection-card').evaluateAll((cards) => {
      const positions = cards.map((card) => card.getBoundingClientRect());
      return {
        columns: new Set(positions.map(({ x }) => x)).size,
        rows: new Set(positions.map(({ y }) => y)).size,
      };
    });
    assert.deepEqual(grid, { columns: 4, rows: 3 });
    await gallery.getByRole('button', { name: '下一页' }).click();
    await gallery.locator('.map-collection-card').filter({ hasText: '新建界面验收地图' }).waitFor();
    assert.equal(await gallery.locator('.map-collection-card').count(), 2);
    await gallery.getByRole('button', { name: '上一页' }).click();
  }
  await original.click();
  await heading.filter({ hasText: '总地图' }).waitFor();
  await checkNativeWindow();
  assert.ok(await page.locator('[data-node-id]').count());

  await menu.locator('summary').click();
  await menu.getByRole('button', { name: '现有地图' }).click();
  if (galleryHasSecondPage) await gallery.getByRole('button', { name: '下一页' }).click();
  const tile = gallery.locator('.map-collection-card').filter({ hasText: '新建界面验收地图' });
  const remove = gallery.getByRole('button', { name: '删除新建界面验收地图', exact: true });
  const confirmation = page.locator('#mapCollectionDelete');
  await tile.hover();
  await remove.click();
  await confirmation.getByText(/新建界面验收地图/).waitFor();
  const cancel = confirmation.getByRole('button', { name: '取消', exact: true });
  assert.ok(await cancel.evaluate((button) => button === document.activeElement));
  await cancel.click();
  await tile.hover();
  await remove.click();
  await confirmation.getByRole('button', { name: '确认删除', exact: true }).click();
  await tile.waitFor({ state: 'detached' });
  assert.ok(await gallery.isVisible());
  await gallery.getByRole('button', { name: '关闭', exact: true }).click();
  await checkNativeWindow();
}

async function checkDeleteHover(gallery, card) {
  const heading = gallery.getByRole('heading', { name: '现有地图', exact: true });
  const controls = gallery.locator('.map-collection-delete');
  const readControls = () => controls.evaluateAll((buttons) => buttons.map((button) => {
    const style = getComputedStyle(button);
    return { name: button.getAttribute('aria-label'), opacity: style.opacity, pointerEvents: style.pointerEvents };
  }));
  const assertHidden = (items) => {
    assert.ok(items.length > 1);
    assert.ok(items.every(({ opacity, pointerEvents }) => opacity === '0' && pointerEvents === 'none'));
  };

  await heading.hover();
  assertHidden(await readControls());
  await card.hover();
  const visible = (await readControls()).filter(({ opacity }) => opacity !== '0');
  assert.deepEqual(visible, [{ name: '删除总地图', opacity: '1', pointerEvents: 'auto' }]);
  await heading.hover();
  assertHidden(await readControls());
}

test('DeepSeek 搜索读取结构化结果，教材网页保留可核验的正文位置', async () => {
  const provider = createProviders({
    apiKey: 'sk-test-provider',
    fetchResponse: async (url, request) => {
      const body = JSON.parse(request.body)
      assert.equal(request.headers.Authorization, 'Bearer sk-test-provider')
      if (url === deepSeekBaseUrl + '/v1/tools/search') {
        assert.equal(body.count, 8);
        assert.equal(body.need_content, false);
        assert.ok(body.query === '检索词' || ([...body.query].length <= 128 && body.query.endsWith(' site:example.com')));
        return new Response(JSON.stringify({ results: [
          { title: '教材', url: 'https://example.com/reference', snippet: '摘要', summary: '长摘要' },
          { title: '不安全链接', url: 'https://secret@example.com/' },
          { title: '非站点地址', url: 'https://8.8.8.8/' },
          { title: '无效链接', url: 'javascript:alert(1)' },
        ] }));
      }
      assert.equal(url, deepSeekBaseUrl + '/chat/completions');
      assert.equal(body.model, 'deepseek-flash');
      assert.equal(body.response_format.type, 'json_object');
      assert.match(body.messages[0].content, /JSON/);
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"answer":3}' } }] }));
    },
  })
  assert.deepEqual(await provider.search('检索词'), [{ title: '教材', url: 'https://example.com/reference', snippet: '摘要' }])
  assert.equal((await provider.search(`${'很长的问题'.repeat(60)} site:example.com`)).length, 1);
  assert.deepEqual(await provider.completeJson({ instructions: '回答', input: '一加二' }), { answer: 3 });
  const page = extractHtml('<title>教材</title><nav><p>目录</p></nav><main><h2 id="head">正文</h2><p>A &amp; B</p></main>', new URL('https://example.com/reference'))
  assert.deepEqual(page.sections, [{ location: '正文', text: 'A & B', url: 'https://example.com/reference#head' }])
  await assert.rejects(() => readPublicPage({ url: 'https://127.0.0.1/' }), /公开访问的 HTTPS 地址/)
  await assert.rejects(() => readPublicPage({ url: 'https://1.1.1.1/' }), /公开访问的 HTTPS 地址/)
})

test('学习 API 设置保存受保护密钥，读回接口只提供配置状态', async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), 'zhiye-settings-test-'));
  assert.equal(dirname(temporary), tmpdir());
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const protectedBytes = Buffer.from('ciphertext from a test vault');
  const vault = {
    encryptString(key) { assert.equal(key, 'sk-test-vault'); return protectedBytes; },
    decryptString(bytes) { assert.deepEqual(bytes, protectedBytes); return 'sk-test-vault'; },
  };
  const first = createLearningSettings(temporary, { vault, env: {} });
  assert.equal(first.publicSettings().aiConfigured, false);
  assert.equal(first.save({ apiKey: 'sk-test-vault', model: 'deepseek-flash' }).keyPersistence, 'desktop');
  const second = createLearningSettings(temporary, { vault, env: {} });
  assert.equal(second.credentials().apiKey, 'sk-test-vault');
  assert.equal(second.publicSettings().apiKey, undefined);
  assert.equal((await readFile(join(temporary, 'learning-settings.json'), 'utf8')).includes('sk-test-vault'), false);
  assert.equal(second.save({ clearKey: true }).aiConfigured, false);
  const file = join(temporary, 'learning-settings.json');
  await writeFile(file, '{"model":');
  const recovered = createLearningSettings(temporary, { vault, env: {} });
  assert.equal(recovered.publicSettings().model, 'deepseek-flash');
  assert.equal(await readFile(file, 'utf8'), '{"model":');
  assert.equal(recovered.save({ apiKey: 'sk-test-vault' }).aiConfigured, true);
});

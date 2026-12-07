import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createProviders } from './providers.mjs'
import { createLearningSettings } from './learning-settings.mjs'
import { convertOutline, drawOverview, expandBranch, generateOutline } from './translator/index.mjs'
import { loadOutlineFile } from './translator/load-outline.mjs'
import { generateStudyGuide, generateTextbook, getNodeContext, learnNode, recordLearning, recordsForNode, reviewExercise } from './learner/index.mjs'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function readLocalJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}

async function writeLocalJson(file, value, { exclusive = false } = {}) {
  const payload = JSON.stringify(value, null, 2)
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, payload, { flag: 'wx' })
    if (exclusive) {
      try {
        await link(temporary, file)
      } catch (error) {
        if (!['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS'].includes(error.code)) throw error
        await writeFile(file, payload, { flag: 'wx' })
      }
    } else {
      await rename(temporary, file)
    }
  } finally {
    await rm(temporary, { force: true })
  }
}

function getTextbookElement(getMapStore, mapId, nodeId) {
  const store = getMapStore?.()
  const graph = store?.read()
  const node = graph?.nodes?.find((entry) => entry?.id === nodeId)
  if (!node || !mapId || graph.zhiyeLearningMapId !== mapId) {
    throw Object.assign(new Error('原元素已不在当前地图中，教材无法保存。'), { code: 'TEXTBOOK_ELEMENT_MISSING' })
  }
  return { store, graph, node }
}

function writeElementTextbook(getMapStore, mapId, nodeId, version) {
  const { store, graph, node } = getTextbookElement(getMapStore, mapId, nodeId)
  const previous = Array.isArray(node.learningTextbooks) ? node.learningTextbooks : []
  if (previous.some((entry) => entry?.id === version.id)) return
  node.learningTextbooks = [...previous, version]
  store.write(graph)
}

function saveElementTextbook(getMapStore, mapId, nodeId, result) {
  const saved = { id: randomUUID(), createdAt: new Date().toISOString() }
  const { candidates: _candidates, ...savedResult } = result
  try {
    writeElementTextbook(getMapStore, mapId, nodeId, { ...saved, result: savedResult })
    return saved
  } catch (error) {
    return { ...saved, error: error.message, retryable: !['TEXTBOOK_ELEMENT_MISSING', 'MAP_NOT_FOUND'].includes(error.code) }
  }
}

export function createLearningRoutes({ directory, providers: injectedProviders }) {
  const settings = createLearningSettings(directory)
  const recordsDirectory = join(directory, 'learning-records')
  const checkpointFile = join(directory, 'outline-checkpoint.json')
  const recordsCache = new Map()
  let generating = false

  async function readRecords() {
    await mkdir(recordsDirectory, { recursive: true })
    const files = await readdir(recordsDirectory)
    const validIds = new Set()
    const candidates = []
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (!uuid.test(id)) continue
      validIds.add(id)
      candidates.push(id)
    }
    for (const cachedId of recordsCache.keys()) {
      if (!validIds.has(cachedId)) recordsCache.delete(cachedId)
    }
    if (candidates.length) {
      await Promise.all(
        candidates.map(async (id) => {
          const file = join(recordsDirectory, `${id}.json`)
          let info
          try {
            info = await stat(file)
          } catch (error) {
            if (error.code === 'ENOENT') {
              recordsCache.delete(id)
              return
            }
            throw error
          }
          const cached = recordsCache.get(id)
          if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return
          const record = await readLocalJson(file, null)
          if (record) recordsCache.set(id, { mtimeMs: info.mtimeMs, size: info.size, record })
          else recordsCache.delete(id)
        }),
      )
    }
    return [...recordsCache.values()]
      .map(({ record }) => record)
      .sort((first, second) => first.recordedAt.localeCompare(second.recordedAt))
  }

  function validateRepeatedAnswer(existing, record) {
    if (['mapId', 'nodeId', 'question', 'exercise', 'answer', 'reflection'].some((key) => existing[key] !== record[key])) {
      throw new Error('此作答标识已有另一份学习记录。请重新打开该元素。')
    }
    return existing
  }

  async function saveRecord(record, result, providers) {
    await mkdir(recordsDirectory, { recursive: true })
    // Each completed answer gets its own file, so concurrent commits cannot overwrite other answers.
    const file = join(recordsDirectory, `${record.id}.json`)
    const previous = await readLocalJson(file, null)
    if (previous) return validateRepeatedAnswer(previous, record)
    if (providers.aiConfigured) {
      try {
        record.review = await reviewExercise({ result, answer: record.answer, completeJson: providers.completeJson })
      } catch {
        // A solution or reflection can still be saved during a provider outage.
      }
    }
    try {
      await writeLocalJson(file, record, { exclusive: true })
      const info = await stat(file).catch(() => null)
      if (info) recordsCache.set(record.id, { mtimeMs: info.mtimeMs, size: info.size, record })
      return record
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const existing = validateRepeatedAnswer(await readLocalJson(file), record)
      const info = existing ? await stat(file).catch(() => null) : null
      if (existing && info) recordsCache.set(record.id, { mtimeMs: info.mtimeMs, size: info.size, record: existing })
      return existing
    }
  }

  async function generate(input, providers) {
    requireProvider(providers)
    if (generating) throw new Error('有一批目录正在绘制，请等待该批处理完成。')
    const domain = typeof input.domain === 'string' ? input.domain.trim() : ''
    if (!domain && !input.checkpoint) throw new Error('请输入要绘制的领域名称。')
    generating = true
    let latest
    try {
      const stored = await readLocalJson(checkpointFile, null)
      let checkpoint = input.checkpoint
      if (checkpoint && stored?.outline?.identity === checkpoint.outline?.identity &&
        stored.nextIndex > checkpoint.nextIndex) checkpoint = stored
      const references = checkpoint ? [] : await findDomainReferences(providers, domain)
      const outline = await generateOutline({
        domain: domain || undefined, objective: input.objective, checkpoint,
        completeJson: providers.completeJson, maxSteps: 3, references,
        onCheckpoint: async (state) => {
          await writeLocalJson(checkpointFile, state)
          latest = state
        },
      })
      const converted = convertOutline(outline)
      await rm(checkpointFile, { force: true })
      return converted
    } catch (error) {
      if (error.code !== 'GENERATION_INCOMPLETE' || !error.checkpoint) throw error
      let message = error.message
      if (latest?.nextIndex !== error.checkpoint.nextIndex) {
        try {
          await writeLocalJson(checkpointFile, error.checkpoint)
        } catch {
          message += ' 本机保存进度失败，请导出进度文件。'
        }
      }
      return { checkpoint: error.checkpoint, message }
    } finally {
      generating = false
    }
  }

  return async (action, input, getMapStore) => {
    if (action === 'settings/save') return settings.save(input)
    if (action === 'config') {
      const config = settings.publicSettings()
      return injectedProviders ? { ...config, aiConfigured: Boolean(injectedProviders.aiConfigured) } : config
    }
    const providers = injectedProviders || createProviders(settings.credentials())
    const backup = input.backup
    const nodeId = input.nodeId
    const mapId = typeof backup?.zhiyeLearningMapId === 'string' && uuid.test(backup.zhiyeLearningMapId)
      ? backup.zhiyeLearningMapId
      : undefined

    switch (action) {
      case 'outline/convert': {
        const document = typeof input.text === 'string' && input.text.trimStart().startsWith('{')
          ? JSON.parse(input.text)
          : input.text
        return convertOutline(document, { identity: input.identity })
      }
      case 'outline/load':
        return convertOutline(loadOutlineFile(input.text, input.filename), { identity: input.identity })
      case 'outline/draw': {
        requireProvider(providers)
        const domain = typeof input.domain === 'string' ? input.domain.trim() : ''
        if (!domain) throw new Error('请输入要绘制的领域名称。')
        return convertOutline(await drawOverview({
          domain, objective: input.objective, completeJson: providers.completeJson,
          references: await findDomainReferences(providers, domain),
        }))
      }
      case 'outline/expand':
        requireProvider(providers)
        return convertOutline(await expandBranch({
          outline: input.outline, parentId: input.parentId, objective: input.objective,
          completeJson: providers.completeJson,
        }))
      case 'outline/generate':
        return generate(input, providers)
      case 'outline/checkpoint':
        return { checkpoint: await readLocalJson(checkpointFile, null) }
      case 'node/context':
        return getNodeContext({ backup, nodeId, mapId })
      case 'node/study':
      case 'node/short-lesson':
      case 'node/study-guide':
      case 'node/textbook': {
        requireProvider(providers)
        const short = action === 'node/short-lesson'
        const textbook = action !== 'node/study'
        const saveToElement = textbook && input.saveToElement === true
        if (saveToElement) getTextbookElement(getMapStore, mapId, nodeId)
        const study = action === 'node/study-guide' ? generateStudyGuide : textbook ? generateTextbook : learnNode
        const result = await study({
          backup, nodeId, mapId, short, discipline: input.discipline, question: input.question,
          scope: input.scope, qualifiers: input.qualifiers, completeJson: providers.completeJson,
          search: providers.search, read: providers.read,
        })
        if (saveToElement && result.textbook) result.textbookSave = saveElementTextbook(getMapStore, mapId, nodeId, result)
        return result
      }
      case 'node/textbook/save': {
        const version = input.version
        const context = version?.result?.node
        if (!uuid.test(version?.id || '') || !Number.isFinite(Date.parse(version.createdAt)) || !version.result?.textbook ||
          context?.id !== nodeId || context?.identity !== mapId) throw new Error('教材及其元素标识无效。')
        writeElementTextbook(getMapStore, mapId, nodeId, version)
        return { id: version.id }
      }
      case 'node/record': {
        const record = recordLearning({
          backup, nodeId, mapId, result: input.result, answer: input.answer, reflection: input.reflection,
        })
        if (typeof input.submissionId === 'string' && uuid.test(input.submissionId)) record.id = input.submissionId.toLowerCase()
        return saveRecord(record, input.result, providers)
      }
      case 'node/records':
        return recordsForNode({ backup, nodeId, mapId, records: await readRecords() })
      default:
        throw new Error('学习接口不存在。')
    }
  }
}

function requireProvider(providers) {
  if (!providers.aiConfigured) throw new Error('请先在「API 设置」中配置 DeepSeek API Key。')
}

/** Find readable tables of contents or course overviews to check against the generated map. */
async function findDomainReferences(providers, domain) {
  try {
    const candidates = await providers.search(`${domain} 领域 大学课程大纲 教材目录 权威综述 syllabus textbook table of contents。优先可阅读全文。`)
    const results = await Promise.allSettled(candidates.slice(0, 4).map(async (candidate) => {
      const page = await providers.read(candidate)
      const headings = page.sections?.map(({ location }) => location).filter(Boolean) || []
      if (!headings.length) return null
      return { title: page.title, url: page.url, location: [...new Set(headings)].slice(0, 20).join('；') }
    }))
    return results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : [])
  } catch {
    return []
  }
}

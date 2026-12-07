import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { deepSeekBaseUrl, deepSeekModel, isDeepSeekEndpoint, normalizeBaseUrl } from './providers.mjs'

/** 在桌面主进程使用 Windows 用户凭据加密。普通 Node 下的浏览器预览只在内存保留密钥。 */
function desktopVault() {
  if (!process.versions.electron) return null
  const { safeStorage } = createRequire(import.meta.url)('electron')
  return safeStorage.isEncryptionAvailable() ? safeStorage : null
}

export function createLearningSettings(directory, {
  vault = desktopVault(),
  env = process.env,
} = {}) {
  const file = join(directory, 'learning-settings.json')
  let stored = {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed
  } catch (error) {
    // Leave unreadable JSON in place until the user explicitly saves a replacement.
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw new Error('无法读取本机学习设置。', { cause: error })
  }
  let sessionKey = ''

  function credentials() {
    const fallbackKey = env.ZHIYE_DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY || ''
    let diskKey = ''
    if (vault && typeof stored.protectedKey === 'string' && stored.protectedKey) {
      try { diskKey = vault.decryptString(Buffer.from(stored.protectedKey, 'base64')) } catch {
        // Settings moved to a different account can be replaced by entering a new credential.
      }
    }
    const apiKey = sessionKey || diskKey || fallbackKey
    const keyPersistence = sessionKey ? 'session' : diskKey ? 'desktop' : fallbackKey ? 'environment' : 'none'
    const configuredModel = typeof stored.model === 'string' ? stored.model.trim() : ''
    let baseUrl = deepSeekBaseUrl
    try {
      baseUrl = normalizeBaseUrl(stored.baseUrl || env.ZHIYE_AI_BASE_URL || env.DEEPSEEK_BASE_URL || deepSeekBaseUrl)
    } catch {
      baseUrl = deepSeekBaseUrl
    }
    return { apiKey, baseUrl, model: configuredModel || env.ZHIYE_DEEPSEEK_MODEL || deepSeekModel, keyPersistence }
  }

  function publicSettings() {
    const { apiKey, baseUrl, model, keyPersistence } = credentials()
    const provider = isDeepSeekEndpoint(baseUrl) ? 'DeepSeek' : 'OpenAI 兼容服务'
    return { provider, baseUrl, model, aiConfigured: Boolean(apiKey), keyPersistence, canStoreKey: Boolean(vault) }
  }

  function save({ apiKey, baseUrl, model, clearKey } = {}) {
    if (apiKey !== undefined && typeof apiKey !== 'string') throw new Error('请输入有效的 API Key。')
    const key = apiKey?.trim() || ''
    if (key && !/^[!-~]{8,512}$/.test(key)) throw new Error('API Key 含有无效字符或长度不正确。')
    if (model !== undefined && (typeof model !== 'string' || !/^[A-Za-z0-9._:/-]{1,120}$/.test(model.trim()))) {
      throw new Error('请输入有效的模型名称。')
    }
    const nextBaseUrl = baseUrl !== undefined ? normalizeBaseUrl(baseUrl) : credentials().baseUrl
    const next = { ...stored, baseUrl: nextBaseUrl, model: model?.trim() || credentials().model }
    let nextSessionKey = sessionKey
    if (clearKey === true) {
      delete next.protectedKey
      nextSessionKey = ''
    } else if (key) {
      if (vault) next.protectedKey = vault.encryptString(key).toString('base64')
      else nextSessionKey = key
    }
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 })
      renameSync(temporary, file)
    } finally {
      rmSync(temporary, { force: true })
    }
    stored = next
    sessionKey = nextSessionKey
    return publicSettings()
  }

  return { credentials, publicSettings, save }
}

import { isPublicSourceUrl, readPublicPage } from './public-page.mjs'

export const deepSeekBaseUrl = 'https://api.deepseek.com'
export const deepSeekModel = 'deepseek-flash'

export function normalizeBaseUrl(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return deepSeekBaseUrl
  if (typeof raw !== 'string') throw new Error('请输入有效的 API 接口地址。')
  let parsed
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new Error('请输入有效的 API 接口地址。')
  }
  const isLocalHttp = parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)
  if ((parsed.protocol !== 'https:' && !isLocalHttp) || parsed.username || parsed.password) {
    throw new Error('API 接口地址须为 HTTPS（或本机 localhost/127.0.0.1 HTTP）且不包含认证信息。')
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}

export function isDeepSeekEndpoint(baseUrl) {
  try {
    return new URL(baseUrl).origin === deepSeekBaseUrl
  } catch {
    return false
  }
}

export function createProviders({
  apiKey = process.env.ZHIYE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY,
  baseUrl = process.env.ZHIYE_AI_BASE_URL || process.env.DEEPSEEK_BASE_URL || deepSeekBaseUrl,
  model = process.env.ZHIYE_DEEPSEEK_MODEL || deepSeekModel,
  fetchResponse = globalThis.fetch,
  read = readPublicPage,
} = {}) {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  const usingDeepSeek = isDeepSeekEndpoint(normalizedBaseUrl)
  const providerName = usingDeepSeek ? 'DeepSeek' : 'AI 服务'

  async function request(endpoint, body, timeout = 120_000, externalSignal) {
    if (!apiKey) throw new Error('请先在「API 设置」中配置 API Key。')
    const timeoutSignal = AbortSignal.timeout(timeout)
    const signal = externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal
    let response
    try {
      response = await fetchResponse(normalizedBaseUrl + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      })
    } catch (error) {
      if (externalSignal?.aborted) throw new Error('已取消本次请求。', { cause: error })
      throw new Error(`无法连接 ${providerName}（${error.name}）。`, { cause: error })
    }
    if (!response.ok) {
      const descriptions = { 401: 'API Key 无效', 402: '账户余额不足', 403: '没有服务权限', 429: '请求过于频繁' }
      const error = new Error(`${providerName} 返回 HTTP ${response.status}。${descriptions[response.status] || '请检查模型配置与服务状态'}。`)
      error.status = response.status
      throw error
    }
    const result = await response.json()
    if (result.error) throw new Error(`${providerName} 未完成本次请求，请重试。`)
    return result
  }

  async function completeJson({ instructions, input, signal }) {
    const payload = {
      model,
      messages: [
        { role: 'system', content: `${instructions}\n只返回一个合法的 JSON 对象。` },
        { role: 'user', content: typeof input === 'string' ? input : JSON.stringify(input) },
      ],
      response_format: { type: 'json_object' },
      stream: false,
      max_tokens: 8192,
    }
    if (usingDeepSeek) payload.thinking = { type: 'disabled' }
    const result = await request('/chat/completions', payload, 120_000, signal)
    const choice = result.choices?.[0]
    if (choice?.finish_reason === 'length') {
      throw Object.assign(new Error(`${providerName} 输出已达到单次长度上限，请缩小当前主题。`), { code: 'MODEL_OUTPUT_INVALID' })
    }
    try {
      const parsed = JSON.parse(choice?.message?.content || '')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // The caller can retain its checkpoint when a response is empty or malformed.
    }
    throw Object.assign(new Error(`${providerName} 没有返回可读取的 JSON 对象。`), { code: 'MODEL_OUTPUT_INVALID' })
  }

  async function search(query, { signal } = {}) {
    if (!usingDeepSeek) return []
    const normalized = compactSearchQuery(query)
    let result
    try {
      result = await request('/v1/tools/search', { query: normalized, count: 8, need_content: false }, 20_000, signal)
    } catch (error) {
      if ([404, 405, 501].includes(error.status)) return []
      throw error
    }
    if (!Array.isArray(result.results)) throw new Error('DeepSeek 搜索未返回有效结果。')
    const sources = new Map()
    for (const { title, url, snippet, summary } of result.results.filter(Boolean)) {
      try {
        const candidate = new URL(url)
        if (!isPublicSourceUrl(candidate)) continue
        if (!sources.has(candidate.href)) sources.set(candidate.href, { title: title || candidate.href, url: candidate.href, snippet: snippet || summary || '' })
      } catch {
        // Only structured, valid search result URLs become candidates.
      }
    }
    return [...sources.values()]
  }

  return { aiConfigured: Boolean(apiKey), baseUrl: normalizedBaseUrl, completeJson, search, read }
}

/** Keep the official-site qualifier intact when clipping a search to DeepSeek's documented limit. */
function compactSearchQuery(query) {
  const normalized = query.trim().replace(/\s+/g, ' ')
  if (!normalized) throw new Error('请输入要检索的主题。')
  if ([...normalized].length <= 128) return normalized
  const site = normalized.match(/ site:[a-z0-9.-]+$/i)?.[0] || ''
  if (site.length >= 128) throw new Error('官方文档域名超过搜索长度限制。')
  const terms = site ? normalized.slice(0, -site.length) : normalized
  return [...terms].slice(0, 128 - site.length).join('').trimEnd() + site
}

import { isPublicSourceUrl, readPublicPage } from './public-page.mjs'

export const deepSeekBaseUrl = 'https://api.deepseek.com'
export const deepSeekModel = 'deepseek-flash'

export function createProviders({
  apiKey = process.env.ZHIYE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY,
  model = process.env.ZHIYE_DEEPSEEK_MODEL || deepSeekModel,
  fetchResponse = globalThis.fetch,
  read = readPublicPage,
} = {}) {
  async function request(endpoint, body, timeout = 120_000) {
    if (!apiKey) throw new Error('请先在「API 设置」中配置 DeepSeek API Key。')
    let response
    try {
      response = await fetchResponse(deepSeekBaseUrl + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new Error(`无法连接 DeepSeek（${error.name}）。`, { cause: error })
    }
    if (!response.ok) {
      const descriptions = { 401: 'API Key 无效', 402: '账户余额不足', 403: '没有服务权限', 429: '请求过于频繁' }
      throw new Error(`DeepSeek 返回 HTTP ${response.status}。${descriptions[response.status] || '请检查模型配置与服务状态'}。`)
    }
    const result = await response.json()
    if (result.error) throw new Error('DeepSeek 未完成本次请求，请重试。')
    return result
  }

  async function completeJson({ instructions, input }) {
    const result = await request('/chat/completions', {
      model,
      messages: [
        { role: 'system', content: `${instructions}\n只返回一个合法的 JSON 对象。` },
        { role: 'user', content: typeof input === 'string' ? input : JSON.stringify(input) },
      ],
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
      stream: false,
      max_tokens: 8192,
    })
    const choice = result.choices?.[0]
    if (choice?.finish_reason === 'length') {
      throw Object.assign(new Error('DeepSeek 输出已达到单次长度上限，请缩小当前主题。'), { code: 'MODEL_OUTPUT_INVALID' })
    }
    try {
      const parsed = JSON.parse(choice?.message?.content || '')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // The caller can retain its checkpoint when a response is empty or malformed.
    }
    throw Object.assign(new Error('DeepSeek 没有返回可读取的 JSON 对象。'), { code: 'MODEL_OUTPUT_INVALID' })
  }

  async function search(query) {
    const normalized = compactSearchQuery(query)
    const result = await request('/v1/tools/search', { query: normalized, count: 8, need_content: false }, 20_000)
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

  return { aiConfigured: Boolean(apiKey), completeJson, search, read }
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

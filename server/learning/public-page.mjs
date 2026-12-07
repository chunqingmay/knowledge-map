import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

const maxPageBytes = 3_000_000
export function isPublicSourceUrl(url) {
  const hostname = url.hostname.replace(/\.$/, '')
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    hostname.includes('.') && !isIP(hostname) && !hostname.endsWith('.localhost') && !hostname.endsWith('.local')
}

const localAddresses = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) localAddresses.addSubnet(address, prefix, 'ipv4')

export function decodeBody(bytes, contentType = '') {
  const encoding = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8'
  try {
    return new TextDecoder(encoding).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** Fetch public HTTPS material with a DNS-pinned connection and recheck every redirect. */
export async function readPublicPage(candidate) {
  let url = new URL(candidate.url)
  const timeout = AbortSignal.timeout(14_000)
  for (let redirects = 0; redirects <= 4; redirects++) {
    const page = await requestPage(url, timeout)
    if (page.redirect) {
      url = new URL(page.redirect, url)
      continue
    }
    const body = decodeBody(page.bytes, page.type)
    if (page.type.toLowerCase().startsWith('text/plain')) {
      const lines = body.split(/\r?\n/)
      const sections = []
      for (let offset = 0; offset < lines.length; offset += 35) {
        const text = lines.slice(offset, offset + 35).join('\n').trim()
        if (text) sections.push({ location: `第 ${offset + 1}–${Math.min(offset + 35, lines.length)} 行`, text, url: url.href })
      }
      return { title: candidate.title || url.href, url: url.href, sections }
    }
    return extractHtml(body, url, candidate.title)
  }
  throw new Error('正文重定向次数过多。')
}

async function requestPage(url, signal) {
  if (!isPublicSourceUrl(url)) {
    throw new Error('教材正文需要可公开访问的 HTTPS 地址。')
  }
  const { address } = await lookup(url.hostname, { family: 4 })
  if (isIP(address) !== 4 || localAddresses.check(address)) {
    throw new Error('教材地址没有可访问的公网 IPv4。')
  }

  return new Promise((resolve, reject) => {
    const connection = request(url, {
      lookup: (_host, options, callback) => options.all
        ? callback(null, [{ address, family: 4 }])
        : callback(null, address, 4),
      agent: false,
      headers: { Accept: 'text/html, text/plain;q=0.9', 'User-Agent': 'ZhiyeLearning/0.1' },
      signal,
    }, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.destroy()
        resolve({ redirect: response.headers.location })
        return
      }
      const type = response.headers['content-type'] || ''
      if (response.statusCode !== 200 || !/^(text\/html|text\/plain)(?:\s*;|$)/i.test(type)) {
        response.destroy()
        reject(new Error(`无法读取教材正文（HTTP ${response.statusCode}，${type || '媒体类型未知'}）。`))
        return
      }
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        size += chunk.length
        if (size > maxPageBytes) {
          connection.destroy(new Error('正文超过单页读取容量。'))
          return
        }
        chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => resolve({ type, bytes: Buffer.concat(chunks) }))
    })
    connection.on('error', reject)
    connection.end()
  })
}

export function extractHtml(html, url, fallbackTitle) {
  const title = plainText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '') || fallbackTitle || url.href
  const clean = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  const main = clean.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]
    || clean.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] || clean
  const sections = []
  let location = title
  const canonicalPage = new URL(url)
  canonicalPage.hash = ''
  let locationUrl = canonicalPage.href
  let paragraphs = []
  for (const match of main.matchAll(/<(h[1-6]|p|pre|li|blockquote|dt|dd|td)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)) {
    const [, tag, attributes, contents] = match
    const text = plainText(contents, tag.toLowerCase() === 'pre')
    if (!text) continue
    if (/^h[1-6]/i.test(tag)) {
      if (paragraphs.length) sections.push({ location, url: locationUrl, text: paragraphs.join('\n\n') })
      const anchor = attributes.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1]
        || contents.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1]
      locationUrl = new URL(canonicalPage)
      if (anchor) locationUrl.hash = decodeEntities(anchor)
      locationUrl = locationUrl.href
      location = text
      paragraphs = []
    } else {
      paragraphs.push(text)
    }
  }
  if (paragraphs.length) sections.push({ location, url: locationUrl, text: paragraphs.join('\n\n') })
  return { title, url: url.href, sections }
}

function plainText(markup, preserveWhitespace = false) {
  const text = decodeEntities(markup.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))
  return (preserveWhitespace ? text : text.replace(/\s+/g, ' ')).trim()
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' }
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (!name.startsWith('#')) return Object.hasOwn(named, name) ? named[name] : entity
    const isHex = name[1].toLowerCase() === 'x'
    const codePoint = Number.parseInt(name.slice(isHex ? 2 : 1), isHex ? 16 : 10)
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity
  })
}

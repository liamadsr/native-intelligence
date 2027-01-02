/**
 * What a business's website says, read page by page: the agent answers
 * visitors from this and its owner's notes, and nothing else. The same careful
 * fetch the crawl uses (public addresses only, nothing of anyone's sent
 * along); nothing on the pages is run. Server only.
 */
import { Parser } from 'htmlparser2'
import { crawlFetch, type CrawlFetch, type CrawlResponse } from '@/lib/seo/audit/fetch'
import { publicHttpsUrl } from '@/lib/website/fetch'
import { pageName, readPage } from '@/lib/website-forms/look'
import { cleanWords } from './guard'

export const PAGES_MAX = 20
const BODY_MAX = 20_000
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'head', 'select', 'button'])
const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'li', 'ul', 'ol', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'dt', 'dd', 'nav', 'form', 'figure', 'blockquote', 'details', 'summary'])
/** Other companies' chats, by what their code loads. */
const OTHER_CHATS: ReadonlyArray<readonly [RegExp, string]> = [
  [/code\.tidio\.co|tidiochat/i, 'Tidio'],
  [/widget\.intercom\.io|js\.intercomcdn\.com/i, 'Intercom'],
  [/embed\.tawk\.to/i, 'Tawk.to'],
  [/client\.crisp\.chat/i, 'Crisp'],
  [/js\.driftt\.com/i, 'Drift'],
  [/static\.zdassets\.com/i, 'Zendesk'],
  [/cdn\.livechatinc\.com/i, 'LiveChat'],
  [/js\.usemessages\.com/i, 'HubSpot chat'],
]

/** The words a person sees on a page, block by block. Pure. */
export function pageText(html: string): string {
  let out = ''
  const stack: boolean[] = []
  let hidden = 0
  const parser = new Parser(
    {
      onopentag(name, a) {
        const skip = SKIP.has(name) || a['aria-hidden'] === 'true' || 'hidden' in a || /display:\s*none/i.test(a.style ?? '')
        stack.push(skip)
        if (skip) hidden++
        if (!hidden && BLOCK.has(name)) out += '\n'
        if (!hidden && (name === 'td' || name === 'th')) out += ' '
      },
      ontext(t) {
        if (!hidden) out += t
      },
      onclosetag(name) {
        if (stack.pop()) hidden--
        else if (!hidden && BLOCK.has(name)) out += '\n'
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  )
  parser.write(html)
  parser.end()
  const seen = new Set<string>()
  return cleanWords(
    out
      .split('\n')
      .map((l) => l.replace(/[\s\u00a0]+/g, ' ').trim())
      // A long line said twice (a menu, a card shown again on phones) is said once.
      .filter((l) => l && (l.length < 12 || (!seen.has(l) && !!seen.add(l))))
      .join('\n'),
    BODY_MAX,
  )
}

/** The website's own color, where it says one that words can sit on. Pure. */
export function siteColor(html: string): string | null {
  const c = /<meta[^>]+name=["']theme-color["'][^>]*content=["'](#[0-9a-f]{6})["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["'](#[0-9a-f]{6})["'][^>]*name=["']theme-color["']/i.exec(html)?.[1]
  return c && !/^#(?:f[a-f0-9]){3}$/i.test(c) ? c.toLowerCase() : null
}
export const otherChat = (html: string): string | null => OTHER_CHATS.find(([re]) => re.test(html))?.[1] ?? null

const NEVER = /\.(?:pdf|jpe?g|png|gif|webp|svg|zip|mp4|ics|xml|json)$|\/(?:cart|checkout|account|login|signin|wp-admin|feed|tag|category|author)(?:\/|$)/i

async function get(start: string, fetchPage: CrawlFetch): Promise<CrawlResponse | null> {
  let url = publicHttpsUrl(start)
  for (let hop = 0; url && hop <= 4; hop++) {
    const res = await fetchPage(url.toString(), { timeoutMs: 10_000 }).catch(() => null)
    if (!res) return null
    const to = res.status >= 300 && res.status < 400 ? res.header('location') : null
    if (!to) return res.status < 400 && /html|^$/.test(res.contentType) ? res : null
    url = publicHttpsUrl(to, url.toString())
  }
  return null
}

export interface ReadSite {
  origin: string
  pages: Array<{ url: string; title: string; body: string }>
  color: string | null
  otherChat: string | null
  privacyUrl: string | null
  html: string
}

/** The front page and up to nineteen it links to, a few at a time. Null when the front page doesn't open. */
export async function readSite(address: string, deps: { fetch?: CrawlFetch } = {}): Promise<ReadSite | null> {
  const fetchPage = deps.fetch ?? crawlFetch
  const front = await get(address, fetchPage)
  if (!front) return null
  const origin = new URL(front.url).origin
  const home = readPage(front.body, front.url)
  const site = home.siteName ?? (home.title.split(/\s+[|–—·»-]\s+/)[0] || new URL(front.url).hostname)
  const seen = new Set([new URL(front.url).pathname])
  const links = home.links.filter((l) => {
    const u = new URL(l.href)
    if (u.origin !== origin || NEVER.test(u.pathname) || seen.has(u.pathname)) return false
    seen.add(u.pathname)
    return true
  })
  const pages: ReadSite['pages'] = []
  const add = (res: CrawlResponse, text: string) => {
    const u = new URL(res.url)
    const url = `${u.origin}${u.pathname}`
    const body = pageText(res.body)
    if (u.origin !== origin || !body || url.length > 500 || pages.some((p) => p.url === url)) return
    const title = u.pathname === '/' ? 'Home' : pageName(readPage(res.body, res.url).title, text, site, u.pathname)
    pages.push({ url, title: title.slice(0, 160) || 'Page', body })
  }
  add(front, '')
  const more = links.slice(0, PAGES_MAX - 1)
  for (let i = 0; i < more.length; i += 4) {
    const got = await Promise.all(more.slice(i, i + 4).map(async (l) => ({ l, res: await get(l.href, fetchPage) })))
    for (const { l, res } of got) if (res) add(res, l.text)
  }
  return { origin, pages, color: siteColor(front.body), otherChat: otherChat(front.body), privacyUrl: home.links.find((l) => new URL(l.href).origin === origin && /privacy/i.test(`${l.href} ${l.text}`))?.href ?? null, html: front.body }
}

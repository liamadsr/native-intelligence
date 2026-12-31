/**
 * A look at the website a business already has: what it is made with and which
 * pages have a form. It asks for the front page and a few pages it links to,
 * as the crawl does (public addresses only, checked at the dial, nothing of
 * the person's sent along), runs nothing on them and changes nothing. Server only.
 */
import { Parser } from 'htmlparser2'
import { crawlFetch, type CrawlFetch, type CrawlResponse } from '@/lib/seo/audit/fetch'
import { publicHttpsUrl } from '@/lib/website/fetch'
import type { FoundForm, LinkMaker, WebsiteLook } from './types'

/** Pages read beside the front one. */
export const LOOK_PAGES = 7
const REDIRECTS = 4
const tidy = (s: string) => s.replace(/[\s\u00a0\u200b]+/g, ' ').trim()

const MADE_WITH: ReadonlyArray<readonly [RegExp, RegExp | null, string]> = [
  [/wordpress/i, /\/wp-(?:content|includes)\//, 'WordPress'],
  [/wix/i, /static\.wixstatic\.com|wix-code/, 'Wix'],
  [/squarespace/i, /static1?\.squarespace\.com/, 'Squarespace'],
  [/shopify/i, /cdn\.shopify\.com/, 'Shopify'],
  [/webflow/i, /assets(?:-global)?\.website-files\.com|cdn\.prod\.website-files\.com/, 'Webflow'],
  [/framer/i, /framerusercontent\.com/, 'Framer'],
  [/weebly/i, /editmysite\.com/, 'Weebly'],
  [/go ?daddy|starfield/i, /img1\.wsimg\.com/, 'GoDaddy'],
  [/duda/i, /irp\.cdn-website\.com/, 'Duda'],
  [/next\.js/i, /\/_next\/static\//, 'Next.js'],
]
const TOOLS: ReadonlyArray<readonly [RegExp, LinkMaker]> = [
  [/(?:^|\/\/|\.)typeform\.com\//i, 'typeform'],
  [/(?:^|\/\/|\.)jotform\.com\/|jotfor\.ms\//i, 'jotform'],
]

export interface SeenPage {
  title: string
  siteName: string | null
  madeWith: string | null
  links: Array<{ href: string; text: string }>
  form: boolean
  tool: LinkMaker | null
  shop: boolean
}

interface FormTally { fields: number; typed: number; secret: boolean; search: boolean }
/** A form customers fill in: not a search, a sign-in, a newsletter's one box or a checkout. */
const isTheirs = (f: FormTally) => !f.secret && !f.search && f.fields >= 2 && f.typed >= 1

/** What one page says about itself. Pure. */
export function readPage(html: string, url: string): SeenPage {
  const out: SeenPage = { title: '', siteName: null, madeWith: null, links: [], form: false, tool: null, shop: false }
  let generator = ''
  let inTitle = false
  let svg = 0
  let form: FormTally | null = null
  let link: { href: string; text: string } | null = null
  const toolIn = (v: string | undefined) => {
    if (v) out.tool ??= TOOLS.find(([re]) => re.test(v))?.[1] ?? null
  }
  const parser = new Parser(
    {
      onopentag(name, a) {
        if (name === 'svg') svg++
        if (name === 'title' && !svg) inTitle = true
        if (name === 'meta') {
          const key = (a.name ?? a.property ?? '').toLowerCase()
          if (key === 'generator') generator += ` ${a.content ?? ''}`
          if (key === 'og:site_name') out.siteName ??= tidy(a.content ?? '').slice(0, 80) || null
        }
        if (name === 'iframe') toolIn(a.src ?? a['data-src'])
        if (name === 'script') toolIn(a.src)
        if ('data-tf-live' in a || 'data-tf-widget' in a) out.tool ??= 'typeform'
        if (/add[-_ ]to[-_ ]cart|woocommerce-cart|shopping-cart/i.test(a.class ?? '')) out.shop = true
        if (name === 'form') {
          form = { fields: 0, typed: 0, secret: false, search: a.role === 'search' || /search|login|sign-?in|checkout|cart|subscribe|newsletter/i.test(`${a.action ?? ''} ${a.id ?? ''} ${a.class ?? ''}`) }
          toolIn(a.action)
        }
        if (form && (name === 'input' || name === 'textarea' || name === 'select')) {
          const type = (a.type ?? 'text').toLowerCase()
          if (type === 'password' || /^cc-/.test(a.autocomplete ?? '')) form.secret = true
          if (type === 'search') form.search = true
          if (!['hidden', 'submit', 'button', 'reset', 'image'].includes(type)) {
            form.fields++
            if (name === 'textarea' || ['email', 'tel', 'text'].includes(type)) form.typed++
          }
        }
        if (name === 'a' && a.href) link = { href: a.href, text: '' }
      },
      ontext(t) {
        if (inTitle) out.title += t
        if (link) link.text += t
      },
      onclosetag(name) {
        if (name === 'svg') svg--
        if (name === 'title') inTitle = false
        if (name === 'form') {
          if (form && isTheirs(form)) out.form = true
          form = null
        }
        if (name === 'a' && link) {
          const href = publicHttpsUrl(link.href, url)
          if (href) {
            href.hash = ''
            if (/\/(?:cart|checkout|basket)(?:\/|$)/i.test(href.pathname)) out.shop = true
            if (out.links.length < 400) out.links.push({ href: href.toString(), text: tidy(link.text).slice(0, 80) })
          }
          link = null
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  )
  parser.write(html)
  parser.end()
  out.title = tidy(out.title).slice(0, 160)
  out.madeWith = MADE_WITH.find(([re]) => re.test(generator))?.[2] ?? MADE_WITH.find(([, re]) => re?.test(html))?.[2] ?? null
  // Framer's own forms are drawn by its script, and post to a link set in Framer.
  if (out.madeWith === 'Framer' && out.form) out.tool ??= 'framer'
  return out
}

const LIKELY = /contact|quote|estimate|book|appointment|find[-_ ]?us|enquir|inquir|get[-_ ]in[-_ ]touch|request|wedding|event|visit|hire|reach/i
const NEVER = /\.(?:pdf|jpe?g|png|gif|webp|svg|zip|mp4|ics|xml|json)$|\/(?:cart|checkout|account|login|signin|wp-admin|feed|tag|category|author)(?:\/|$)/i
/** The pages a form is likeliest on, from the front page's links. Pure. */
export function pagesToRead(links: SeenPage['links'], url: string): Array<{ href: string; text: string }> {
  const origin = new URL(url).origin
  const seen = new Set([new URL(url).pathname])
  const own = links.filter((l) => {
    const u = new URL(l.href)
    if (u.origin !== origin || NEVER.test(u.pathname) || seen.has(u.pathname)) return false
    seen.add(u.pathname)
    return true
  })
  const likely = (l: { href: string; text: string }) => LIKELY.test(`${new URL(l.href).pathname} ${l.text}`)
  return [...own.filter(likely), ...own.filter((l) => !likely(l))].slice(0, LOOK_PAGES)
}

/** Whether a browser would show the page inside ours. Pure. */
export function mayFrame(res: Pick<CrawlResponse, 'header' | 'url'>): boolean {
  if (!res.url.startsWith('https:') || res.header('x-frame-options')) return false
  const ancestors = /frame-ancestors([^;]*)/i.exec(res.header('content-security-policy') ?? '')?.[1]
  return ancestors === undefined || /\s\*(?:\s|$)/.test(ancestors)
}

/** A page's name in the site's own words: "Find Us", not "Find Us | Fernhill Flowers". Pure. */
export function pageName(title: string, linkText: string, site: string, path: string): string {
  if (path === '/') return 'your front page'
  const parts = title.split(/\s+[|–—·»-]\s+/).map(tidy).filter((p) => p && p.toLowerCase() !== site.toLowerCase())
  const word = tidy(linkText)
  return (word && word.length <= 40 && !/^(?:here|more|read more|learn more)$/i.test(word) ? word : parts[0] || decodeURIComponent(path.split('/').filter(Boolean).at(-1) ?? 'a page').replace(/[-_]+/g, ' ')).slice(0, 60)
}

async function get(start: string, fetchPage: CrawlFetch): Promise<CrawlResponse | null> {
  let url = publicHttpsUrl(start)
  for (let hop = 0; url && hop <= REDIRECTS; hop++) {
    const res = await fetchPage(url.toString(), { timeoutMs: 10_000 }).catch(() => null)
    if (!res) return null
    const to = res.status >= 300 && res.status < 400 ? res.header('location') : null
    if (!to) return res.status < 400 && /html|^$/.test(res.contentType) ? res : null
    url = publicHttpsUrl(to, url.toString())
  }
  return null
}

export type LookResult = { ok: true; url: string; look: WebsiteLook } | { ok: false; why: 'address' | 'unread' }

/** Looks at a website (see the header). `typed` is what a person would type: "fernhillflowers.com". */
export async function lookAtWebsite(typed: string, deps: { fetch?: CrawlFetch } = {}): Promise<LookResult> {
  const address = publicHttpsUrl(/^[a-z]+:\/\//i.test(typed.trim()) ? typed.trim().replace(/^http:/i, 'https:') : `https://${typed.trim()}`)
  if (!address) return { ok: false, why: 'address' }
  const fetchPage = deps.fetch ?? crawlFetch
  const front = await get(address.toString(), fetchPage)
  if (!front) return { ok: false, why: 'unread' }
  const home = readPage(front.body, front.url)
  const more = pagesToRead(home.links, front.url)
  const rest = await Promise.all(
    more.map(async (l) => {
      const res = await get(l.href, fetchPage)
      return res ? { res, link: l, page: readPage(res.body, res.url) } : null
    }),
  )
  const name = home.siteName ?? (home.title.split(/\s+[|–—·»-]\s+/)[0] || new URL(front.url).hostname)
  const forms: FoundForm[] = []
  for (const p of [{ res: front, link: { href: front.url, text: '' }, page: home }, ...rest]) {
    if (!p || (!p.page.form && !p.page.tool) || forms.some((f) => f.url === p.res.url)) continue
    forms.push({ page: pageName(p.page.title, p.link.text, name, new URL(p.res.url).pathname), url: p.res.url, tool: p.page.tool })
  }
  return {
    ok: true,
    url: front.url,
    look: {
      name: name.slice(0, 80),
      madeWith: home.madeWith,
      frame: mayFrame(front),
      shop: home.shop || rest.some((p) => p?.page.shop),
      blog: home.links.some((l) => new URL(l.href).origin === new URL(front.url).origin && /^\/(?:blog|news|journal)(?:\/|$)/i.test(new URL(l.href).pathname)),
      forms,
    },
  }
}

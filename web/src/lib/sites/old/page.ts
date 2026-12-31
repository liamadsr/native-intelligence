/**
 * One page of an old website, down to what may be used: its words in order,
 * its pictures, where its links go. Never its code: scripts, styles and
 * anything hidden are skipped, and nothing on the page is run. Pure.
 */
import { Parser } from 'htmlparser2'
import { isSameOrigin, normalizeUrl } from '@/lib/seo/audit/url-utils'
import { OLD_LIMITS, type OldImage, type OldPageData } from './types'

const SKIP = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'object', 'head', 'select', 'button'])
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'form', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tr', 'ul', ...HEADINGS])
const LINKS_MAX = 600
const IMAGES_MAX = 200
const LINE_MAX = 1_200

export interface ParsedPage extends OldPageData {
  title: string
  /** The site's own name, when the page says it. */
  siteName: string | null
  generator: string | null
  viewport: boolean
  year: number | null
  /** The links of its menu, in order. */
  menu: Array<{ href: string; text: string }>
}

const tidy = (s: string) => s.replace(/[\s\u00a0\u200b]+/g, ' ').trim()
const hidden = (a: Record<string, string>) => 'hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? '')

/** The largest picture of a srcset, else the plain one; lazy ones too. */
function pictureOf(a: Record<string, string>): string | null {
  const set = a.srcset || a['data-srcset'] || a['data-lazy-srcset']
  const best = set
    ?.split(/,\s+/)
    .map((s) => s.trim().split(/\s+/))
    .map(([url, size]) => ({ url, size: parseFloat(size ?? '1') || 1 }))
    .sort((x, y) => y.size - x.size)[0]?.url
  return best || a['data-src'] || a['data-lazy-src'] || a['data-original'] || a.src || null
}

export function parsePage(html: string, url: string): ParsedPage {
  const lines: string[] = []
  const images: OldImage[] = []
  const links: ParsedPage['links'] = []
  const menu: ParsedPage['menu'] = []
  const stack: Array<{ name: string; skip: boolean; menu: boolean }> = []
  const out = { title: '', siteName: null as string | null, generator: null as string | null, viewport: false, signIn: false, shop: false, forms: 0, date: null as string | null }
  let inTitle = false
  let text = ''
  let heading = ''
  let headingText: string | null = null
  let anchor: { href: string; text: string; menu: boolean } | null = null
  const at = () => stack[stack.length - 1]
  const flush = () => {
    const words = tidy(text)
    text = ''
    if (!words || words.length < 2) return
    // A menu's words are its links; the page says them again as headings.
    if (at()?.menu) return
    const line = (headingText === null ? words : `# ${words}`).slice(0, LINE_MAX)
    if (headingText !== null) heading = words
    if (lines[lines.length - 1] !== line) lines.push(line)
  }
  const addImage = (raw: string | null, alt: string) => {
    if (!raw || images.length >= IMAGES_MAX || raw.startsWith('data:')) return
    const src = normalizeUrl(raw, url)
    if (src && !images.some((i) => i.src === src)) images.push({ src, alt: tidy(alt).slice(0, 160), near: heading.slice(0, 120) })
  }

  const parser = new Parser(
    {
      onopentag(name, a) {
        if (name === 'title') inTitle = stack.length === 0 || !stack.some((s) => s.name === 'svg')
        if (name === 'meta') {
          const key = (a.name ?? a.property ?? '').toLowerCase()
          if (key === 'generator') out.generator ??= a.content ?? null
          if (key === 'viewport') out.viewport = true
          if (key === 'og:site_name') out.siteName ??= tidy(a.content ?? '').slice(0, 80) || null
          if (key === 'article:published_time') out.date ??= a.content?.slice(0, 10) ?? null
        }
        if (name === 'time' && a.datetime) out.date ??= /^\d{4}-\d{2}-\d{2}/.exec(a.datetime)?.[0] ?? null
        if (VOID.has(name) && name !== 'br' && name !== 'hr') {
          if (at()?.skip) return
          if (name === 'img') addImage(pictureOf(a), a.alt ?? '')
          if (name === 'input' && a.type?.toLowerCase() === 'password') out.signIn = true
          return
        }
        const skip = !!at()?.skip || SKIP.has(name) || hidden(a)
        // A page keeps its <title> inside <head>, which is skipped as words.
        if (!skip && BLOCKS.has(name)) flush()
        if (name === 'br' || name === 'hr') return
        if (!skip && name === 'form') out.forms++
        if (!skip) {
          const back = /background(?:-image)?\s*:[^;]*url\((['"]?)([^'")]+)\1\)/i.exec(a.style ?? '')?.[2]
          if (back) addImage(back, '')
          if (/add[-_ ]to[-_ ]cart|woocommerce-cart|shopping-cart/i.test(a.class ?? '')) out.shop = true
          if (HEADINGS.has(name)) headingText = ''
        }
        const isMenu = !!at()?.menu || name === 'nav' || a.role === 'navigation' || /(?:^|[-_ ])(?:nav|menu|navbar)(?:$|[-_ ])/i.test(a.class ?? '')
        if (!skip && name === 'a' && a.href) anchor = { href: a.href, text: '', menu: isMenu }
        stack.push({ name, skip, menu: isMenu })
      },
      ontext(t) {
        if (inTitle) out.title += t
        if (at()?.skip) return
        text += t
        if (anchor) anchor.text += t
      },
      onclosetag(name) {
        if (name === 'title') inTitle = false
        if (VOID.has(name)) return
        const skip = !!at()?.skip
        if (!skip && BLOCKS.has(name)) flush()
        // Cells of a row stay on one line: a name and its price.
        if (!skip && (name === 'td' || name === 'th')) text += ' '
        if (!skip && HEADINGS.has(name)) headingText = null
        if (name === 'a' && anchor) {
          const href = /^(?:mailto|tel):/i.test(anchor.href) ? anchor.href : normalizeUrl(anchor.href, url)
          const link = href ? { href, text: tidy(anchor.text).slice(0, 120) } : null
          if (link && links.length < LINKS_MAX) links.push(link)
          if (link && anchor.menu && link.text && isSameOrigin(link.href, new URL(url).origin)) menu.push(link)
          if (link && /\/(?:cart|checkout|basket)(?:\/|$|\?)/i.test(link.href)) out.shop = true
          anchor = null
        }
        if (at()?.name === name) stack.pop()
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  )
  parser.write(html)
  parser.end()
  flush()

  let size = 0
  const kept = lines.filter((l) => (size += l.length + 1) <= OLD_LIMITS.pageChars)
  const years = [...lines.join('\n').matchAll(/(?:©|copyright|\(c\))[^\d\n]{0,20}(?:\d{4}\s*[-–]\s*)?((?:19|20)\d{2})/gi)].map((m) => Number(m[1]))
  const h1 = lines.find((l) => l.startsWith('# '))?.slice(2)
  return { ...out, title: tidy(out.title).slice(0, 160) || h1?.slice(0, 160) || '', lines: kept, images, links, menu, year: years.length ? Math.max(...years) : null }
}

/** What it is made with, from what the page says itself. */
export function madeWith(page: Pick<ParsedPage, 'generator'>, html: string): string | null {
  const by = `${page.generator ?? ''}`
  for (const [re, name] of [
    [/wordpress/i, 'WordPress'], [/wix/i, 'Wix'], [/squarespace/i, 'Squarespace'], [/shopify/i, 'Shopify'], [/webflow/i, 'Webflow'], [/weebly/i, 'Weebly'], [/joomla/i, 'Joomla'], [/drupal/i, 'Drupal'], [/framer/i, 'Framer'], [/go ?daddy|starfield/i, 'GoDaddy'], [/duda/i, 'Duda'],
  ] as const) if (re.test(by)) return name
  for (const [re, name] of [
    [/\/wp-(?:content|includes)\//, 'WordPress'], [/static\.wixstatic\.com|wix-code/, 'Wix'], [/static1?\.squarespace\.com/, 'Squarespace'], [/cdn\.shopify\.com/, 'Shopify'], [/assets(?:-global)?\.website-files\.com|cdn\.prod\.website-files\.com/, 'Webflow'], [/editmysite\.com/, 'Weebly'], [/img1\.wsimg\.com/, 'GoDaddy'], [/framerusercontent\.com/, 'Framer'], [/irp\.cdn-website\.com/, 'Duda'],
  ] as const) if (re.test(html)) return name
  return null
}

const POST = /\/(?:blog|news|journal|articles?|posts?)\/[^/]+|\/(?:19|20)\d{2}\/\d{1,2}\//i
const NOT_A_PAGE = /\/(?:cart|checkout|basket|my-account|account|login|signin|sign-in|register|wp-admin|wp-json|wp-login\.php|feed|rss|tag|tags|category|categories|author|search|page\/\d+|cdn-cgi)(?:\/|$|\?)/i
/** A post of a blog, a page worth reading, or neither (a cart, a list of tags). */
export function kindOfUrl(url: string): 'page' | 'post' | null {
  const { pathname, search } = new URL(url)
  if (NOT_A_PAGE.test(pathname + search) || /\.(?:jpe?g|png|gif|webp|svg|zip|mp4|mov|docx?|xlsx?|ics|xml|json|css|js)$/i.test(pathname)) return null
  return POST.test(pathname) ? 'post' : 'page'
}

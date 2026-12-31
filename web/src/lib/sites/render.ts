/**
 * A customer's website from its data to plain files. The preview and the live
 * site are this same function; only where links and pictures point differs
 * (`RenderPlace`).
 *
 * Rules it keeps, whatever the data says: every word is escaped; no script;
 * no cookie; no link but the site's own pages, a phone call, "Report this
 * page" and the few of ./outside-links.ts; the form is a plain post to the site's own address, asking for a
 * name, a phone or email, a message and a day. Pure.
 */
import { bookCss } from './booking/css'
import { lookOf, type Look } from './looks'
import { BOOK_MARK, BOOK_PATH, BOOK_TYPE, type BookShell } from './booking/shell'
import { linkAllowed, readable } from './outside-links'
import { BOOK_SLUG, type Fact, type PlaceItem, type SiteBlock, type SiteContent, type SiteLink, type SitePage } from './types'

/** Stands for the site's own address in its map for search engines. */
export const SITE_BASE = 'https://site.invalid'

export const escapeHtml = (s: string) => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`)
const e = escapeHtml

export interface RenderPlace {
  /** Where a page is: '' is the home page. */
  page(slug: string): string
  photo(id: string): string
  font(name: 'serif' | 'sans'): string
  /** Where the form posts: always the site's own address. */
  form: string
  report: string
  preview?: boolean
}

/** What a page may load and do. Sent as a header by the host, and in the page for a copy without one. */
export const SITE_CSP = "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

/** The field a person never sees: a post that fills it is a robot's. */
export const TRAP_FIELD = 'company_website'
/** Names one post, so the same one sent twice is one request (./hosting/serve.ts fills it). */
export const FORM_PATH = '/send'

const telOf = (f: Fact) => `tel:${f.text.replace(/[^\d+]/g, '')}`

function css(l: Look, place: RenderPlace): string {
  const head = l.serif ? `"Site Serif",Georgia,serif` : `"Site Sans",system-ui,sans-serif`
  return `@font-face{font-family:"Site Serif";src:url("${place.font('serif')}") format("woff2");font-weight:300 700;font-display:swap}
@font-face{font-family:"Site Sans";src:url("${place.font('sans')}") format("woff2");font-weight:400 700;font-display:swap}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:${l.bg};color:${l.ink};font:400 17px/27px "Site Sans",system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:break-word}
a{color:inherit}:focus-visible{outline:3px solid ${l.main};outline-offset:3px}
.w{max-width:1232px;margin:0 auto;padding:0 48px}
.note{margin:0;padding:12px 48px;background:${l.main};color:${l.onMain};font-size:16px;line-height:24px;text-align:center}
header .w{display:flex;align-items:center;flex-wrap:wrap;gap:4px 34px;min-height:80px}
.name{margin-right:auto;font-family:${head};font-size:27px;line-height:34px;font-weight:${l.serif ? 400 : 600};letter-spacing:-.01em;color:${l.heading};text-decoration:none}
nav{display:flex;flex-wrap:wrap;gap:0 34px}nav a{padding:10px 0;text-decoration:none}nav a:hover,nav a[aria-current]{text-decoration:underline;text-underline-offset:6px}
.pill{display:inline-flex;align-items:center;min-height:44px;padding:0 22px;border:1.5px solid ${l.serif ? l.main : l.ink};border-radius:${l.radius.button};color:${l.serif ? l.main : l.ink};font-weight:600;text-decoration:none}.pill.full{border-color:${l.main};background:${l.main};color:${l.onMain}}.phone{display:none}
h1,h2{margin:0;font-family:${head};font-weight:${l.headWeight};color:${l.heading};text-wrap:balance}
h1{font-size:68px;line-height:72px;letter-spacing:-.025em}h2{font-size:44px;line-height:50px;letter-spacing:-.015em}
h3{margin:0;font-size:20px;line-height:28px;font-weight:600}p{margin:0}
.soft{color:${l.soft}}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:56px;padding:0 28px;border:0;border-radius:${l.radius.button};background:${l.main};color:${l.onMain};font:600 18px/24px "Site Sans",system-ui,sans-serif;text-decoration:none;cursor:pointer}
.top{display:flex;align-items:center;gap:40px}.top>div{flex:1 1 0;min-width:0}.top p{margin:22px 0 28px;max-width:440px;font-size:20px;line-height:30px}
.top picture{flex:0 0 49.3%;height:400px}
picture{display:block;overflow:hidden;border-radius:${l.radius.picture}}picture img{display:block;width:100%;height:100%;object-fit:cover}
.words{padding-top:56px;padding-bottom:12px}.words p{max-width:640px}
${l.centered ? '.words{text-align:center}.words p{margin-left:auto;margin-right:auto}' : ''}
.things{margin-top:44px}.things h2,.places h2{margin-bottom:22px}.things ul,.places ul{list-style:none;margin:0;padding:0}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:32px 24px}.grid picture{height:190px;border-radius:${l.radius.picture === '28px' ? '18px' : l.radius.picture};margin-bottom:14px}
.row{display:flex;justify-content:space-between;gap:12px;font-size:18px;line-height:26px}.row strong{font-weight:600}.row span{white-space:nowrap}.grid p{margin-top:2px;font-size:16px;line-height:24px}
.list li{padding:16px 0;border-bottom:1px solid ${l.line}}.list li:first-child{border-top:1px solid ${l.line}}.list .row span{font-weight:600}.list p{font-size:16px;line-height:24px}
section.w{margin-top:72px}
.places ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}.places li{padding:28px 30px;border-radius:${l.radius.card};background:${l.card}}.places p{margin-top:8px}.places a,.call a{color:${l.serif ? l.main : l.ink};font-weight:600;text-decoration:none}
.about{display:flex;align-items:center;gap:48px}.about>div{flex:1 1 0}.about p{margin-top:16px;max-width:640px;font-size:18px;line-height:29px}.about picture{flex:0 0 42%;height:320px}
.btn.alt{margin:12px 0 0;background:none;box-shadow:inset 0 0 0 1.5px currentColor;color:${l.serif ? l.main : l.ink}}
.said ul{list-style:none;margin:22px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}.said li{padding:26px 30px;border-radius:${l.radius.card};background:${l.card}}blockquote{margin:0;font-size:18px;line-height:28px}.said p{margin-top:12px}
dl{margin:22px 0 0;max-width:760px}dt{padding-top:18px;border-top:1px solid ${l.line};font-weight:600}dd{margin:6px 0 18px}
.ask{display:flex;gap:64px;padding:48px;border-radius:${l.radius.picture};background:${l.panel};scroll-margin-top:16px}.ask>div{flex:1 1 0;min-width:0}.ask p{margin-top:14px;max-width:360px;font-size:18px;line-height:28px}
form{flex:0 1 560px;display:grid;grid-template-columns:1fr 1fr;gap:16px;min-width:0}
label{display:block;font-size:15px;line-height:22px;font-weight:600}.full{grid-column:1/-1}
input,textarea{display:block;width:100%;height:48px;margin-top:6px;padding:0 14px;border:1px solid ${l.fieldLine};border-radius:${l.radius.field};background:${l.field};color:${l.fieldInk};font:400 17px/24px "Site Sans",system-ui,sans-serif}textarea{height:92px;padding:10px 14px;resize:vertical}
form .btn{min-height:48px;padding:0 24px;font-size:17px;justify-self:start;align-self:end}
.trap{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
footer{margin-top:56px;border-top:1px solid ${l.line};font-size:15px;line-height:22px;color:${l.soft}}footer .w{display:flex;flex-wrap:wrap;gap:4px 24px;padding-top:26px;padding-bottom:30px}footer .made{margin-left:auto}
.plain{padding-top:72px;padding-bottom:40px;max-width:760px}.plain p{margin:18px 0 28px;font-size:20px;line-height:30px}
@media(max-width:760px){.w{padding:0 20px}.note{padding:12px 20px}header .w{min-height:64px;padding-top:10px}.name{font-size:23px;line-height:30px}.order,.jump{display:none}.phone,.pill.full{display:inline-flex;padding:0 18px;font-size:16px}header .w:has(.full){column-gap:8px}header:has(.full) .phone{padding:0 14px}nav{order:3;width:100%;gap:0 22px;padding-bottom:6px;font-size:16px}
h1{font-size:42px;line-height:46px;letter-spacing:-.02em}h2{font-size:32px;line-height:38px}
.top{flex-direction:column-reverse;align-items:stretch;gap:24px;margin-top:4px}.top>div,.top picture{flex:none}.top picture{height:250px;border-radius:${l.radius.picture === '28px' ? '24px' : l.radius.picture}}.top p{margin:14px 0 20px;font-size:18px;line-height:27px}.top .btn{min-height:52px}.words{padding-top:26px}
.things{margin-top:36px}.grid{display:flex;flex-direction:column;gap:18px}.grid li{display:grid;grid-template-columns:112px 1fr;gap:0 14px;align-items:center}.grid li:not(:has(picture)){grid-template-columns:1fr}.grid picture{height:84px;margin:0;border-radius:${l.radius.picture === '28px' ? '14px' : l.radius.picture}}.grid .row{flex-direction:column;gap:0;font-size:17px;line-height:24px}.grid .row span{white-space:normal;color:${l.soft};font-size:16px}.grid .line{display:none}
section.w{margin-top:40px}.places h2,.things h2{margin-bottom:14px}.places ul{grid-template-columns:1fr;gap:12px}.places li{padding:18px 20px;font-size:16px;line-height:24px}.places p{margin-top:4px}
.about{flex-direction:column;align-items:stretch;gap:20px}.about>div,.about picture{flex:none}.about picture{height:240px}
.ask{flex-direction:column;gap:18px;padding:26px 22px}.ask>div,form{flex:none}form{grid-template-columns:minmax(0,1fr);gap:14px}form .btn{justify-self:stretch}
footer{margin-top:36px;font-size:14px}footer .w{display:block;padding-top:20px;padding-bottom:28px}footer .w>*{display:block;width:fit-content}footer .made{margin:0}.plain{padding-top:40px}}`
}

const picture = (id: string | null, place: RenderPlace, first = false) => (id ? `<picture><img src="${e(place.photo(id))}" alt=""${first ? '' : ' loading="lazy"'}></picture>` : '')

/** The page the form is on ('' when it is on the page asked about). */
const formHref = (content: SiteContent, page: SitePage, place: RenderPlace): string | null => {
  if (page.blocks.some((b) => b.type === 'form')) return '#ask'
  const other = content.pages.find((p) => p.blocks.some((b) => b.type === 'form'))
  return other ? `${place.page(other.slug)}#ask` : null
}

const linksOf = (content: SiteContent, ...kinds: Array<SiteLink['kind']>) => (content.links ?? []).filter((l) => kinds.includes(l.kind) && linkAllowed(l, content.from?.host))
const out = (l: SiteLink, cls = '') => `<a${cls ? ` class="${cls}"` : ''} href="${e(l.url)}" rel="noopener nofollow">${e(l.label)}</a>`
const digits = (s: string): string[] => s.match(/\d{2,}/g) ?? []
/** The map of a place: the link that names its street number, or the only one of the only place. */
function mapOf(content: SiteContent, item: PlaceItem, places: readonly PlaceItem[]): SiteLink | null {
  const maps = linksOf(content, 'map')
  const [number] = digits(item.address?.text ?? '')
  const says = (l: SiteLink) => digits(`${readable(l.url)} ${l.near ?? ''}`)
  return maps.find((l) => number && says(l).includes(number)) ?? (places.length === 1 && maps.length === 1 ? maps[0] : null)
}

function block(b: SiteBlock, content: SiteContent, page: SitePage, place: RenderPlace): string {
  switch (b.type) {
    case 'top': {
      const href = b.button ? (b.button.to === 'call' ? (content.phone ? telOf(content.phone) : null) : formHref(content, page, place)) : null
      const label = b.button?.to === 'call' && content.phone ? `Call ${content.phone.text}` : b.button?.label
      const words = `<h1>${e(b.headline)}</h1>${b.sub ? `<p class="soft">${e(b.sub)}</p>` : '<p></p>'}${href && label ? `<a class="btn" href="${e(href)}">${e(label)}</a>` : ''}${page.slug === '' ? linksOf(content, ...(content.booking ? [] : (['booking'] as const)), 'shop').slice(0, 2).map((l) => ` ${out(l, 'btn alt')}`).join('') : ''}`
      return b.photo ? `<div class="w top"><div>${words}</div>${picture(b.photo, place, true)}</div>` : `<div class="w"><div class="top words"><div>${words}</div></div></div>`
    }
    case 'products': {
      const pictures = b.items.some((i) => i.photo)
      const items = b.items
        .map((i) => `<li>${pictures ? picture(i.photo, place) : ''}<div><div class="row"><strong>${e(i.name)}</strong>${i.price ? `<span>${e(i.price.text)}</span>` : ''}</div>${i.line ? `<p class="soft line">${e(i.line)}</p>` : ''}</div></li>`)
        .join('')
      return `<div class="w things">${pictures ? '' : `<h2>${e(b.title)}</h2>`}<ul class="${pictures ? 'grid' : 'list'}"${pictures ? ` aria-label="${e(b.title)}"` : ''}>${items}</ul></div>`
    }
    case 'about':
      return `<section class="w"><div class="about"><div><h2>${e(b.title)}</h2><p class="soft">${e(b.text)}</p></div>${picture(b.photo, place)}</div></section>`
    case 'places':
      return `<section class="w places" id="places"><h2>${e(b.title)}</h2><ul>${b.items
        .map((i) => ({ i, map: mapOf(content, i, b.items) }))
        .map(({ i, map }) => `<li><h3>${e(i.name)}</h3>${i.address || i.hours ? `<p class="soft">${[i.address, i.hours].flatMap((f) => (f ? [e(f.text)] : [])).join('<br>')}</p>` : ''}${i.phone ? `<p><a href="${e(telOf(i.phone))}">${e(i.phone.text)}</a></p>` : ''}${map ? `<p>${out(map)}</p>` : ''}</li>`)
        .join('')}</ul></section>`
    case 'questions':
      return `<section class="w"><h2>${e(b.title)}</h2><dl>${b.items.map((q) => `<dt>${e(q.question)}</dt><dd class="soft">${e(q.answer)}</dd>`).join('')}</dl></section>`
    case 'reviews':
      return `<section class="w said"><h2>${e(b.title)}</h2><ul>${b.items.map((r) => `<li><blockquote>${e(r.words)}</blockquote><p class="soft">${e(r.who)}</p></li>`).join('')}</ul></section>`
    case 'form':
      return `<section class="w"><div class="ask" id="ask"><div><h2>${e(b.title)}</h2>${b.intro ? `<p class="soft">${e(b.intro)}</p>` : ''}${content.phone ? `<p class="call">Or call <a href="${e(telOf(content.phone))}">${e(content.phone.text)}</a></p>` : ''}</div><form method="post" action="${e(place.form)}"><label>Your name<input name="name" autocomplete="name" maxlength="120" required></label><label>Phone or email<input name="contact" maxlength="200" required></label><label class="full">${e(b.messageLabel)}<textarea name="message" maxlength="2000" required></textarea></label>${b.askDate ? `<label>${e(b.dateLabel)}<input name="date" maxlength="60"></label>` : ''}<div class="trap" aria-hidden="true"><label>Leave this empty<input name="${TRAP_FIELD}" tabindex="-1" autocomplete="off"></label></div><button class="btn"${place.preview ? ' type="button"' : ''}>${e(b.button)}</button></form></div></section>`
  }
}

function shell(content: SiteContent, place: RenderPlace, opts: { title: string; description: string; page: SitePage | null; index: boolean; book?: boolean }, main: string): string {
  const look = lookOf(content.look, content.accent)
  const home = content.pages[0]
  const order = opts.page ? formHref(content, opts.page, place) : formHref(content, home, place)
  const others = content.pages.filter((p) => p.slug !== '')
  const nav = [
    ...others.map((p) => `<a href="${e(place.page(p.slug))}"${opts.page?.slug === p.slug ? ' aria-current="page"' : ''}>${e(p.title)}</a>`),
    // One page: its places are one jump away.
    ...home.blocks.flatMap((b) => (b.type === 'places' && others.length < SITE_NAV_MAX ? [`<a href="${opts.page?.slug === '' ? '' : e(place.page(''))}#places" class="jump">${e(b.title)}</a>`] : [])),
  ].join('')
  const ask = content.pages.flatMap((p) => p.blocks).find((b) => b.type === 'form')
  const write = ask?.type === 'form' ? (ask.title.split(/\s+/).length <= 2 ? ask.title : 'Write to us') : null
  // One filled button: booking, when people can; the form is then a plain link beside the pages.
  const form = order && write && (content.booking ? { nav: `<a href="${e(order)}" class="jump">${e(write)}</a>`, pill: '' } : { nav: '', pill: `<a class="pill order" href="${e(order)}">${e(write)}</a>` })
  const menu = `${nav}${form ? form.nav : ''}`
  const book = content.booking ? `<a class="pill full" href="${e(place.page(BOOK_SLUG))}"${opts.book ? ' aria-current="page"' : ''}>${e(content.booking.button)}</a>` : ''
  const today = content.notice?.text.trim()
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${e(SITE_CSP.replace(/; frame-ancestors.*$/, ''))}"><title>${e(opts.title)}</title><meta name="description" content="${e(opts.description)}"><meta property="og:title" content="${e(opts.title)}"><meta property="og:description" content="${e(opts.description)}"><meta name="theme-color" content="${look.bg}"><meta name="format-detection" content="telephone=no">${opts.index && !place.preview ? '' : '<meta name="robots" content="noindex">'}<style>${css(look, place)}${opts.book ? `\n${bookCss(look)}` : ''}</style></head>
<body>${today ? `<p class="note" role="note">${e(today)}</p>` : ''}<header><div class="w"><a class="name" href="${e(place.page(''))}">${e(content.name)}</a>${menu ? `<nav aria-label="Pages">${menu}</nav>` : ''}${form ? form.pill : ''}${content.phone ? `<a class="pill phone" href="${e(telOf(content.phone))}">Call</a>` : ''}${book}</div></header>
<main>${main}</main>
<footer><div class="w"><span>${e(content.name)}</span>${linksOf(content, 'social').map((l) => out(l)).join('')}<span class="made">Made with Native Intelligence</span><a href="${e(place.report)}" rel="nofollow">Report this page</a></div></footer></body></html>
`
}
const SITE_NAV_MAX = 4

export function renderPage(content: SiteContent, slug: string, place: RenderPlace): string | null {
  const page = content.pages.find((p) => p.slug === slug)
  if (!page) return null
  return shell(content, place, { title: page.slug ? `${page.title} · ${content.name}` : content.name, description: page.description, page, index: true }, page.blocks.map((b) => block(b, content, page, place)).join('\n'))
}

/** The Book page without its middle, which is made at each visit (./booking/page.ts). Null: nothing can be booked here. */
export function bookShell(content: SiteContent, place: RenderPlace): BookShell | null {
  if (!content.booking) return null
  const shellHtml = shell(content, place, { title: `Book a time · ${content.name}`, description: `Pick a time with ${content.name}.`, page: null, index: true, book: true }, BOOK_MARK)
  return { shell: shellHtml, phone: content.phone && { text: content.phone.text, href: telOf(content.phone) }, links: content.booking.links }
}

/** After a form is sent. No promise of when. */
export function renderThanks(content: SiteContent, place: RenderPlace): string {
  const call = content.phone ? ` In a hurry? Call <a href="${e(telOf(content.phone))}">${e(content.phone.text)}</a>.` : ''
  return shell(content, place, { title: `Thanks · ${content.name}`, description: content.name, page: null, index: false }, `<div class="w plain"><h1>Thanks, we have it.</h1><p class="soft">${e(content.name)} will write or call you back.${call}</p><a class="btn" href="${e(place.page(''))}">Back to the page</a></div>`)
}
/** A post that said too little: what to do, and nothing lost that wasn't sent. */
export function renderTryAgain(content: SiteContent, place: RenderPlace): string {
  return shell(content, place, { title: `Something is missing · ${content.name}`, description: content.name, page: null, index: false }, `<div class="w plain"><h1>Something is missing.</h1><p class="soft">We need your name, what you’d like, and a phone number or an email to answer you. Go back and your words are still there.</p>${content.phone ? `<p>Or call <a href="${e(telOf(content.phone))}">${e(content.phone.text)}</a></p>` : ''}</div>`)
}

export interface SiteFile {
  path: string
  type: string
  body: string | Uint8Array
}

/** Every page of one version as files, by the path a visitor asks for. Pictures and fonts are added beside them (./publish.ts). */
export function renderFiles(content: SiteContent, report: string): SiteFile[] {
  const place: RenderPlace = { page: (s) => (s ? `/${s}` : '/'), photo: (id) => `/p/${id}.webp`, font: (n) => `/f/${n}.woff2`, form: FORM_PATH, report }
  const html = 'text/html; charset=utf-8'
  const book = bookShell(content, place)
  return [
    ...content.pages.map((p) => ({ path: p.slug ? `/${p.slug}` : '/', type: html, body: renderPage(content, p.slug, place)! })),
    { path: '/thanks', type: html, body: renderThanks(content, place) },
    { path: '/try-again', type: html, body: renderTryAgain(content, place) },
    ...(book ? [{ path: BOOK_PATH, type: BOOK_TYPE, body: JSON.stringify(book) }] : []),
  ]
}

/** The photos a version shows. */
export function photosOf(content: SiteContent): string[] {
  const ids = content.pages.flatMap((p) => p.blocks.flatMap((b) => (b.type === 'top' || b.type === 'about' ? [b.photo] : b.type === 'products' ? b.items.map((i) => i.photo) : [])))
  return [...new Set(ids.filter((id): id is string => !!id))]
}

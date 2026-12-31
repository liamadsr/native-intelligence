/**
 * What answers a customer's website: the same code on a person's own machine
 * or our own server (scripts/site-host.ts) and in the Cloudflare Worker
 * (deploy/sites/worker.ts).
 * It needs nothing of the app to show a page, so a site stays up while the
 * app is down.
 *
 *   GET          the address's line says which version; its file is sent, with
 *                headers that let the page run nothing and load nothing but
 *                its own pictures. No cookie is ever set.
 *                A name the customer owns answers the same (../own), and an
 *                old website's address there leads to the page that took its
 *                place. The free address then sends people on to that name.
 *   POST /send   the form. The key the app wants is the host's own secret, so
 *                it is never in a page. When the app doesn't answer, the post
 *                is kept (SITE_LIMITS.holdDays) and handed over later, by
 *                deliverHeld; the visitor sees the same thank-you page.
 *   /book        a time booked on the site (./book.ts): the page is saved with
 *                the version, the open times are the app's, asked at each visit.
 *   /__host/…    the app's calls (hostApi), behind the same secret and only on
 *                the host's own name, never on a customer's address. One needs
 *                no secret: `ask`, whether a name is one of our sites.
 *
 * Web standard Request and Response only: no Node import.
 */
import { BOOK_PATH, BOOK_TYPE } from '../booking/shell'
import { FORM_PATH, SITE_BASE, SITE_CSP, TRAP_FIELD } from '../render'
import { SITE_LIMITS } from '../types'
import { getBook, postBook } from './book'
import type { FormPost, LiveLine, NameLine, SiteStore } from './types'

export interface ServeContext {
  store: SiteStore
  /** The domain sites are on, with its port on a person's own machine: `nativesites.app`, `localhost:4480`. */
  domain: string
  /** The app: `https://…`, no slash at the end. */
  app: string
  key: string
  fetch?: typeof fetch
  now?: () => number
  /** Runs work after the answer went out (the Worker's waitUntil). */
  later?: (work: Promise<unknown>) => void
  /** Where this visitor asks from, as whoever runs this host knows it. It never leaves here as it is (`scramble`). */
  visitor?: string | null
}

/** Form posts one site may have waiting: past it a visitor is asked to call. */
export const HELD_MAX = 200
const BODY_MAX = 16_000
const APP_TIMEOUT_MS = 6_000
const HOLD_MS = SITE_LIMITS.holdDays * 24 * 60 * 60_000

const HEADERS: Record<string, string> = {
  'content-security-policy': SITE_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()',
}

const plainPage = (title: string, line: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-content:center;padding:24px;font:17px/27px system-ui,sans-serif;text-align:center;color:#222;background:#fafafa}h1{margin:0 0 8px;font-size:24px;line-height:32px;font-weight:600}p{margin:0}@media(prefers-color-scheme:dark){body{color:#eee;background:#161616}}</style></head><body><h1>${title}</h1><p>${line}</p></body></html>`

export function answer(status: number, body: string | Uint8Array | null, type = 'text/html; charset=utf-8', extra: Record<string, string> = {}): Response {
  return new Response(body as BodyInit | null, { status, headers: { ...HEADERS, 'content-type': type, 'cache-control': 'no-store', ...extra } })
}
const closed = () => answer(503, plainPage('This website is closed for now', 'Please try again another day.'), undefined, { 'retry-after': '86400' })
const gone = () => answer(410, plainPage('This page is gone', 'The website has a new one. <a href="/" style="color:inherit">Go to the front page</a>'))
export const missing = () => answer(404, plainPage('There’s no page here', 'The address may have a typing mistake in it.'))

/** The host's own name under the domain: the app calls `host.<domain>` (no customer can have it, ../store.ts RESERVED). */
const HOST_NAME = 'host'

/** The site's name in the host asked for (`fernhill` of fernhill.nativesites.app), or null. */
export function addressOf(host: string | null, domain: string): string | null {
  const h = (host ?? '').toLowerCase().replace(/\.$/, '')
  if (!h.endsWith(`.${domain}`)) return null
  const name = h.slice(0, -domain.length - 1)
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) ? name : null
}

/** The whole name asked for, without a port; null when it isn't one a customer can own. */
export function wholeName(host: string | null): string | null {
  const h = (host ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  return h.length <= 253 && /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,}$/.test(h) ? h : null
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\p{Cc}+/gu, (c) => (c.includes('\n') ? '\n' : ' ')).trim().slice(0, max) : '')

/**
 * A visitor's address as the app may see it: a code made with this host's key,
 * so that five tries an hour can be counted and nobody can read who it was. A
 * home's whole IPv6 network counts as one.
 */
export async function scramble(ctx: ServeContext): Promise<string | null> {
  const from = ctx.visitor?.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '')
  if (!from) return null
  const network = from.includes(':') ? expand(from).slice(0, 4).join(':') : from
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(ctx.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`visitor ${network}`))))
}
/** The eight groups of an IPv6 address, "::" written out. */
function expand(ip: string): string[] {
  const [head, tail] = ip.replace(/%.*$/, '').split('::')
  const a = head ? head.split(':') : []
  const b = tail ? tail.split(':') : []
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]
  return all.map((g) => g.replace(/^0+(?=.)/, ''))
}
const hex = (bytes: Uint8Array) => [...bytes.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function digest(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

/** At most `max` bytes of a body, or null when it is longer. */
export async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** An email, or a number the app can dial (src/lib/twilio/phone.ts): ten digits, or a country's own with "+". */
export const reachable = (contact: string) => {
  const digits = contact.replace(/\D/g, '')
  return /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i.test(contact) || digits.length === 10 || (digits.length === 11 && digits.startsWith('1')) || (contact.includes('+') && digits.length >= 8 && digits.length <= 15)
}

const hostOf = (origin: string) => {
  try {
    return new URL(origin).host.toLowerCase()
  } catch {
    return ''
  }
}

const go = (path: string) => answer(303, null, undefined, { location: path })

/** A form on somebody else's page can't post here. A browser that hides where it comes from still may. */
export function fromElsewhere(request: Request): Response | null {
  const origin = request.headers.get('origin')
  return origin && origin !== 'null' && hostOf(origin) !== request.headers.get('host')?.toLowerCase() ? answer(403, plainPage('That didn’t work', 'Please use the form on the website itself.')) : null
}

async function takeForm(request: Request, line: LiveLine, ctx: ServeContext): Promise<Response> {
  const elsewhere = fromElsewhere(request)
  if (elsewhere) return elsewhere
  if (!/^application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? '')) return go('/try-again')
  const body = await readBody(request, BODY_MAX)
  if (!body) return go('/try-again')
  const form = new URLSearchParams(new TextDecoder().decode(body))
  // The field people never see: a robot is thanked, and nothing is kept.
  if (form.get(TRAP_FIELD)) return go('/thanks')
  const fields = { name: clip(form.get('name'), 120), contact: clip(form.get('contact'), 200), message: clip(form.get('message'), 2000), date: clip(form.get('date'), 60) }
  if (!fields.name || !fields.message || !reachable(fields.contact)) return go('/try-again')
  return takePost(line, { name: fields.name, contact: fields.contact, message: fields.message, ...(fields.date ? { date: fields.date } : {}) }, ctx, undefined, fields)
}

/** One request, handed to the app or kept until it is back; the visitor reads the same thank-you either way. `words`: what makes two of them the same. */
export async function takePost(line: LiveLine, fields: FormPost['fields'], ctx: ServeContext, ask?: FormPost['ask'], words: unknown = [fields, ask]): Promise<Response> {
  const now = (ctx.now ?? Date.now)()
  const post: FormPost = {
    id: await digest(JSON.stringify([line.siteId, day(now), words])),
    siteId: line.siteId,
    sentAt: new Date(now).toISOString(),
    tries: 0,
    fields,
    ...(ask ? { ask } : {}),
  }
  const told = await hand(post, ctx)
  if (told === 'refused') return go('/try-again')
  if (told !== 'taken') {
    if ((await ctx.store.heldCount(line.siteId)) >= HELD_MAX) return answer(503, plainPage('We can’t take this right now', 'Please call instead, or try again later.'), undefined, { 'retry-after': '3600' })
    await ctx.store.hold({ ...post, tries: 1 })
  }
  return go('/thanks')
}

/** Hands one post to the app. Kept when `later` (the app is away, or doesn't know our key) or `busy` (it answered, but not for this site now). */
async function hand(post: FormPost, ctx: ServeContext): Promise<'taken' | 'refused' | 'busy' | 'later'> {
  try {
    const res = await (ctx.fetch ?? fetch)(`${ctx.app}/api/sites/${post.ask ? 'booking/ask' : 'form'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ctx.key}` },
      body: JSON.stringify(post),
      redirect: 'manual',
      signal: AbortSignal.timeout(APP_TIMEOUT_MS),
    })
    if (res.ok) return 'taken'
    // Only the app's own "this can't be used" ends it: a proxy's 404 or 403 while it restarts doesn't.
    if (res.status === 422) return 'refused'
    return res.status === 429 || res.status === 500 ? 'busy' : 'later'
  } catch {
    return 'later'
  }
}

/** Hands over what waited, oldest first. A site the app has no room for waits for the next pass, and only that site; an app that is away ends the pass. */
export async function deliverHeld(ctx: ServeContext): Promise<{ delivered: number; waiting: number; dropped: number }> {
  const now = (ctx.now ?? Date.now)()
  const posts = (await ctx.store.held()).sort((a, b) => a.sentAt.localeCompare(b.sentAt))
  const out = { delivered: 0, waiting: 0, dropped: 0 }
  let away = 0
  const busy = new Set<string>()
  for (const post of posts) {
    if (now - Date.parse(post.sentAt) > HOLD_MS) {
      await ctx.store.drop(post)
      out.dropped++
      continue
    }
    // Two in a row unanswered: the app is away, not one post's fault.
    const told = away >= 2 ? 'later' : busy.has(post.siteId) ? 'busy' : await hand(post, ctx)
    if (told === 'later' || told === 'busy') {
      if (told === 'later') away++
      else busy.add(post.siteId)
      out.waiting++
      continue
    }
    away = 0
    await ctx.store.drop(post)
    out[told === 'taken' ? 'delivered' : 'dropped']++
  }
  return out
}

/** One visitor's request. */
export async function serveSite(request: Request, ctx: ServeContext): Promise<Response> {
  const url = new URL(request.url)
  const host = request.headers.get('host') ?? url.host
  const free = addressOf(host, ctx.domain)
  const whole = wholeName(host)
  const [freeLine, named] = await Promise.all([free ? ctx.store.live(free) : null, whole ? ctx.store.name(whole) : null])
  const line = free ? freeLine : named && (await ctx.store.live(named.address))
  if (!line) return missing()
  // The free address changed hands, or this name's site is another one's by now.
  const name = named?.siteId === line.siteId ? named : null
  if (!free && !name) return missing()
  if (line.state !== 'online') return closed()
  // For now, not for good: when their own name stops working, people are back here at once.
  if (name?.to && (request.method === 'GET' || request.method === 'HEAD')) return answer(free ? 302 : 301, null, undefined, { location: `https://${name.to}${url.pathname}${url.search}` })
  if (request.method === 'POST') {
    if (url.pathname === FORM_PATH) return takeForm(request, line, ctx)
    const book = url.pathname === BOOK_PATH ? await ctx.store.file({ siteId: line.siteId, versionId: line.versionId, path: BOOK_PATH }) : null
    return book?.type === BOOK_TYPE ? postBook(request, book.body, line, ctx) : missing()
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer(405, plainPage('That didn’t work', 'Please go back and try again.'), undefined, { allow: 'GET, HEAD, POST' })
  if (url.pathname === '/robots.txt') return answer(200, `User-agent: *\nAllow: /\nSitemap: ${url.protocol}//${host}/sitemap.xml\n# ${line.siteId}\n`, 'text/plain; charset=utf-8')
  const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '') || '/'
  /** Where an address of their old website leads: undefined when it had none like it. */
  const oldLink = (key: string): Response | undefined => {
    const to = name && Object.hasOwn(name.links, key) ? name.links[key] : undefined
    return to === undefined ? undefined : to === null ? gone() : answer(301, null, undefined, { location: `/${to}` })
  }
  // "?page_id=7" was a page of its own there. What a link from an advertisement adds is not.
  const asked = url.search ? oldLink(`${path}${url.search}`) : undefined
  if (asked) return asked
  if (!/^\/[a-z0-9._/-]*$/i.test(path) || path.includes('..')) return oldLink(path) ?? missing()
  const file = await ctx.store.file({ siteId: line.siteId, versionId: line.versionId, path })
  if (!file) return oldLink(path) ?? missing()
  if (path === '/sitemap.xml') return answer(200, new TextDecoder().decode(file.body).replaceAll(SITE_BASE, `${url.protocol}//${host}`), file.type, { 'cache-control': 'no-cache' })
  const book = file.type === BOOK_TYPE
  const page = book || file.type.startsWith('text/html')
  if (page && request.method === 'GET' && !/bot|crawl|spider|preview/i.test(request.headers.get('user-agent') ?? '')) {
    const counted = ctx.store.count(line.siteId, day((ctx.now ?? Date.now)())).catch(() => undefined)
    if (ctx.later) ctx.later(counted)
    else await counted
  }
  if (book) return request.method === 'HEAD' ? answer(200, null) : getBook(url, file.body, line, ctx)
  // A page is asked for again each time, so going back shows at once; a picture's name never holds another picture.
  return answer(200, request.method === 'HEAD' ? null : file.body, file.type, { 'cache-control': page ? 'no-cache' : 'public, max-age=31536000, immutable' })
}

const same = (a: string, b: string) => {
  let diff = a.length ^ b.length
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i)
  return diff === 0
}
const ID = /^[0-9a-f-]{36}$/

const LINKS_MAX = 1_000
function nameLine(v: unknown): NameLine | null {
  const l = v as Partial<NameLine> | null
  if (!l || typeof l !== 'object' || !ID.test(l.siteId ?? '') || !/^[a-z0-9-]{1,63}$/.test(l.address ?? '') || !(l.to === null || wholeName(l.to ?? '') === l.to)) return null
  if (!l.links || typeof l.links !== 'object') return null
  const links = Object.entries(l.links)
  // A link leads to a page of this website and nowhere else.
  if (links.length > LINKS_MAX || links.some(([from, to]) => !from.startsWith('/') || !(to === null || (typeof to === 'string' && /^[a-z0-9-]*$/.test(to))))) return null
  return { siteId: l.siteId!, address: l.address!, to: l.to!, links: Object.fromEntries(links) }
}

/** The app's calls to a host that isn't on its own disk (./remote.ts). Null: not one of them. */
export async function hostApi(request: Request, ctx: ServeContext): Promise<Response | null> {
  const url = new URL(request.url)
  if (!url.pathname.startsWith('/__host/')) return null
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  // Never on a customer's address, and never without the key.
  const called = request.headers.get('host') ?? url.host
  if ((addressOf(called, ctx.domain) ?? HOST_NAME) !== HOST_NAME) return missing()
  const own = addressOf(called, ctx.domain) ? null : wholeName(called)
  if (own && (await ctx.store.name(own))) return missing()
  // The web server in front on our own server, before it gets a certificate for a name
  // (deploy/sites/server/Caddyfile). It says no more than opening the site would.
  if (url.pathname === '/__host/ask') {
    const wanted = url.searchParams.get('domain')
    const address = addressOf(wanted, ctx.domain)
    const whole = address ? null : wholeName(wanted)
    return (address && (await ctx.store.live(address))) || (whole && (await ctx.store.name(whole))) ? json(200, { ours: true }) : json(404, { ours: false })
  }
  if (!ctx.key || !same(request.headers.get('authorization') ?? '', `Bearer ${ctx.key}`)) return json(401, { error: 'no' })
  const [what, a, b] = url.pathname.slice('/__host/'.length).split('/').map(decodeURIComponent)
  if (what === 'files' && ID.test(a ?? '') && ID.test(b ?? '')) {
    const key = { siteId: a, versionId: b, path: url.searchParams.get('path') ?? '' }
    if (!key.path.startsWith('/')) return json(400, { error: 'path' })
    if (request.method === 'PUT') {
      const body = await readBody(request, SITE_LIMITS.photoBytes)
      if (!body) return json(413, { error: 'too large' })
      await ctx.store.putFile(key, { type: request.headers.get('content-type') ?? 'application/octet-stream', body })
      return json(200, { ok: true })
    }
    if (request.method === 'GET') return json(200, { there: await ctx.store.hasFile(key) })
  }
  if (what === 'waiting' && request.method === 'GET') return json(200, { count: (await ctx.store.held()).length })
  if (what === 'live' && addressOf(`${a}.${ctx.domain}`, ctx.domain)) {
    if (request.method === 'PUT') {
      const line = (await request.json().catch(() => null)) as LiveLine | null
      if (!line || !ID.test(line.siteId) || !ID.test(line.versionId) || (line.state !== 'online' && line.state !== 'closed')) return json(400, { error: 'line' })
      await ctx.store.setLive(a, { siteId: line.siteId, versionId: line.versionId, state: line.state, at: line.at })
      return json(200, { ok: true })
    }
    if (request.method === 'GET') {
      const line = await ctx.store.live(a)
      return json(200, { line, visits: line ? await ctx.store.visits(line.siteId) : {}, held: line ? await ctx.store.heldCount(line.siteId) : 0 })
    }
  }
  if (what === 'names' && wholeName(a) === a) {
    if (request.method === 'PUT') {
      const line = nameLine(await request.json().catch(() => null))
      if (!line) return json(400, { error: 'line' })
      await ctx.store.setName(a, line)
      return json(200, { ok: true })
    }
    if (request.method === 'DELETE') {
      if ((await ctx.store.name(a))?.siteId === url.searchParams.get('site')) await ctx.store.setName(a, null)
      return json(200, { ok: true })
    }
  }
  return json(404, { error: 'no such call' })
}

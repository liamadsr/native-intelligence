/**
 * Reading an old website: a look at its front page first, then every page in
 * a background run (src/lib/inngest/site-functions.ts), a page a second at
 * most. It only looks. What robots.txt keeps out is left out, a site that
 * keeps programs out is left alone, and nothing here follows what a page says.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { AuditFailure } from '@/lib/seo/audit/failure'
import { crawlFetch } from '@/lib/seo/audit/fetch'
import { discoverUrls, parseRobotsTxt } from '@/lib/seo/audit/discovery'
import { createRobotsGate, dropPartialLastLine } from '@/lib/seo/audit/robots'
import { normalizeStartUrl, StartUrlError } from '@/lib/seo/audit/start-url'
import { isSameOrigin, normalizeUrl } from '@/lib/seo/audit/url-utils'
import { cleanPhoto } from '../photos'
import { SITES_BUCKET } from '../store'
import { getFile, getPage, mayFrame, type Got, type OldDeps } from './fetch'
import { kindOfUrl, madeWith, parsePage, type ParsedPage } from './page'
import { readable } from '../outside-links'
import { addPages, getOld, listPages, oldPhotoPath, robotsOf, savePage } from './store'
import { OLD_LIMITS, type OldLook, type OldPage, type OldPageData, type OldPhoto, type OldState } from './types'

const LOOK_MS = 12_000
const ROBOTS_MAX = 200_000
const KNOWN_MAX = 400
/** What the table holds (757). Longer ones are filters and return links, never a page of their own. */
const URL_MAX = 2048

/** The same page however it is written: with or without its last slash. */
const keyOf = (url: string) => url.replace(/\/(?:index\.(?:html?|php))?(?=$|\?)/i, '')
const titleOf = (url: string): string => {
  const last = readable(new URL(url).pathname).split('/').filter(Boolean).pop() ?? ''
  return last.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 80) || 'Front page'
}
/** "Weddings | Fernhill Flowers" is the page called Weddings. */
export function pageName(title: string, site: string): string {
  const parts = title.split(/\s+[|–—·•-]\s+/).map((p) => p.trim()).filter(Boolean)
  const own = parts.filter((p) => p.toLowerCase() !== site.toLowerCase())
  return (own[0] ?? parts[0] ?? '').slice(0, 80)
}
const dataOf = (p: ParsedPage): OldPageData => ({ lines: p.lines, images: p.images.slice(0, 60), links: p.links.slice(0, 200), forms: p.forms, signIn: p.signIn, shop: p.shop, date: p.date })
const wordsIn = (lines: readonly string[]) => lines.join(' ').split(/\s+/).filter(Boolean).length
/** Too few words to be of use: the page is mostly pictures, or needs a program to show itself. */
const isThin = (d: Pick<OldPageData, 'lines'>) => wordsIn(d.lines) < 25

export type LookedAt =
  | { ok: false; error: string }
  | { ok: true; state: Extract<OldState, 'looked' | 'blocked' | 'down'>; url: string; host: string; look: OldLook; robots: string | null; pages: Array<Pick<OldPage, 'url' | 'title' | 'state' | 'kind' | 'data'>> }

const EMPTY: OldLook = { name: '', pages: 0, posts: 0, madeWith: null, fitsPhone: true, year: null, frame: false }

/** The front page and the list of the others, while the person waits. */
export async function lookAt(typed: string, deps: OldDeps = {}): Promise<LookedAt> {
  const now = deps.now ?? Date.now
  let start: string
  try {
    start = normalizeStartUrl(typed)
  } catch (err) {
    return { ok: false, error: err instanceof StartUrlError && err.code === 'NOT_PUBLIC' ? 'That website isn’t on the public internet.' : 'That isn’t a website address. Type it like yourshop.com.' }
  }
  let got: Got = await getPage(start, deps)
  // Many small old websites have no https.
  if (!got.ok && got.why === 'down' && start.startsWith('https:') && !/^https?:/i.test(typed.trim())) {
    const plain = await getPage(start.replace(/^https:/, 'http:'), deps)
    if (plain.ok || plain.why !== 'down') got = plain
  }
  const host = new URL(got.ok ? got.url : start).hostname
  const none = (state: 'blocked' | 'down'): LookedAt => ({ ok: true, state, url: start, host, look: { ...EMPTY, name: host.replace(/^www\./, '') }, robots: null, pages: [] })
  if (!got.ok) return got.why === 'gone' ? { ok: false, error: 'There’s no website at that address.' } : none(got.why === 'blocked' ? 'blocked' : 'down')
  const { origin } = new URL(got.url)
  let found: { urls: string[]; robotsText: string | null }
  try {
    found = await discoverUrls(origin, OLD_LIMITS.pages, deps.fetch ?? crawlFetch, now() + LOOK_MS)
  } catch (err) {
    if (err instanceof AuditFailure) return none('down')
    throw err
  }
  const robots = found.robotsText && found.robotsText.length > ROBOTS_MAX ? dropPartialLastLine(found.robotsText.slice(0, ROBOTS_MAX)) : found.robotsText
  const may = createRobotsGate(parseRobotsTxt(origin, robots))
  if (!(await may(got.url))) return none('blocked')

  const page = parsePage(got.html, got.url)
  const name = (page.siteName ?? page.title.split(/\s+[|–—·•-]\s+/).pop() ?? '').trim().slice(0, 80) || host.replace(/^www\./, '')
  const pages: Array<Pick<OldPage, 'url' | 'title' | 'state' | 'kind' | 'data'>> = [{ url: got.url, title: 'Front page', state: isThin(page) ? 'thin' : 'read', kind: 'page', data: dataOf(page) }]
  const have = new Set([keyOf(got.url)])
  const add = async (url: string, title: string) => {
    const kind = isSameOrigin(url, origin) ? (/\.pdf$/i.test(new URL(url).pathname) ? 'file' : kindOfUrl(url)) : null
    if (!kind || url.length > URL_MAX || have.has(keyOf(url)) || pages.length >= KNOWN_MAX || !(await may(url))) return
    have.add(keyOf(url))
    const full = pages.filter((p) => p.state === 'waiting' || p.data).length >= OLD_LIMITS.pages
    pages.push({ url, title: title.slice(0, 80) || titleOf(url), state: kind === 'post' || full ? 'left' : 'waiting', kind, data: null })
  }
  // Its menu first, in its own order, then what the front page links to, then the rest of its sitemap.
  for (const l of page.menu) await add(l.href, l.text)
  for (const l of page.links) if (/^https?:/.test(l.href)) await add(l.href, '')
  for (const u of found.urls) await add(u, '')
  const thisYear = new Date(now()).getUTCFullYear()
  return {
    ok: true, state: 'looked', url: got.url, host, robots, pages,
    look: { name, pages: pages.filter((p) => p.kind !== 'post').length, posts: pages.filter((p) => p.kind === 'post').length, madeWith: madeWith(page, got.html), fitsPhone: page.viewport, year: page.year && page.year < thisYear - 1 ? page.year : null, frame: mayFrame({ ...got.res, url: got.url }) },
  }
}

const GAP_MS = 1_000
const REFUSED_MAX = 3
export type Chunk = { go: false } | { go: true; more: boolean; blocked: boolean }

/** Reads what waits until `until`. Asked again until nothing does; a run whose id is gone reads nothing more. */
export async function readSome(db: SupabaseClient, id: string, runId: string, until: number, deps: OldDeps = {}, kind: 'page' | 'post' = 'page'): Promise<Chunk> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const old = await getOld(db, id)
  if (!old || old.runId !== runId) return { go: false }
  const { origin } = new URL(old.url)
  const gate = createRobotsGate(parseRobotsTxt(origin, await robotsOf(db, id)))
  const may = async (url: string) => isSameOrigin(url, origin) && (await gate(url))
  const pages = await listPages(db, id)
  const have = new Set(pages.map((p) => keyOf(p.url)))
  const waiting = (kind === 'post' ? pages.filter((p) => p.kind === 'post' && (p.state === 'left' || p.state === 'failed')).sort((a, b) => Number(a.state === 'failed') - Number(b.state === 'failed')).slice(0, OLD_LIMITS.posts) : pages.filter((p) => p.state === 'waiting'))
  let refused = 0
  let readable = kind === 'post' ? Infinity : pages.filter((p) => p.state !== 'left').length
  for (const [i, page] of waiting.entries()) {
    if (now() >= until) return { go: true, more: true, blocked: false }
    // Stop is felt within a page or two.
    if (i > 0 && i % 2 === 0 && (await getOld(db, id))?.runId !== runId) return { go: false }
    if (page.kind === 'file') {
      const file = (await may(page.url)) ? await getFile(page.url, 10 * 1024 * 1024, deps, may) : null
      const text = file?.type === 'application/pdf' ? await (await import('@/lib/attachments/extract-text')).extractAttachmentText(Buffer.from(file.body), 'pdf').catch(() => null) : null
      const lines = (text ?? '').split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1)
      const data: OldPageData = { lines: clip(lines), images: [], links: [], forms: 0, signIn: false, shop: false, date: null }
      await savePage(db, id, page.n, file ? { state: isThin(data) ? 'thin' : 'read', data } : { state: 'failed', data: null })
    } else {
      let got = await getPage(page.url, deps, may)
      if (!got.ok && got.why === 'busy') {
        await sleep(got.wait ?? 10_000)
        got = await getPage(page.url, deps, may)
      }
      if (got.ok) {
        const parsed = parsePage(got.html, got.url)
        const data = dataOf(parsed)
        await savePage(db, id, page.n, { title: pageName(parsed.title, old.look.name) || page.title, state: isThin(data) ? 'thin' : 'read', data })
        refused = 0
        // Pages nothing listed: found on the way.
        const more: Array<Pick<OldPage, 'url' | 'title' | 'state' | 'kind' | 'data'>> = []
        for (const l of kind === 'post' ? [] : parsed.links) {
          if (l.href.length > URL_MAX || !/^https?:/.test(l.href) || !isSameOrigin(l.href, origin) || have.has(keyOf(l.href)) || have.size >= KNOWN_MAX) continue
          const what = /\.pdf$/i.test(new URL(l.href).pathname) ? 'file' : kindOfUrl(l.href)
          if (!what || !(await gate(l.href))) continue
          have.add(keyOf(l.href))
          more.push({ url: normalizeUrl(l.href) ?? l.href, title: titleOf(l.href), state: what === 'post' || ++readable > OLD_LIMITS.pages ? 'left' : 'waiting', kind: what, data: null })
        }
        if (more.length) await addPages(db, id, have.size - more.length + 1000, more)
      } else {
        await savePage(db, id, page.n, { state: 'failed', data: null })
        if (got.why === 'blocked' || got.why === 'busy') refused++
        if (refused >= REFUSED_MAX) return { go: true, more: false, blocked: true }
      }
    }
    await sleep(GAP_MS)
  }
  const left = kind === 'post' ? false : (await listPages(db, id)).some((p) => p.state === 'waiting')
  return { go: true, more: left, blocked: false }
}
function clip(lines: readonly string[]): string[] {
  let size = 0
  return lines.filter((l) => (size += l.length + 1) <= OLD_LIMITS.pageChars)
}

// ── Photos ───────────────────────────────────────────────────────────────────

const STOCK = /shutterstock|istock(?:photo)?|gettyimages|depositphotos|dreamstime|123rf|adobestock|stock\.adobe|alamy|bigstock|images\.unsplash\.com|unsplash|pexels|pixabay|freepik|wixstatic\.com\/media\/(?:11062b_|nsplsh_)/i
const LOGO = /logo|favicon|(?:^|[-_/])icons?(?:[-_/.]|$)|sprite|badge|placeholder|avatar|payment|visa|mastercard|spinner|pixel\.|\/emoji/i
const SMALL = 240
const ON_AT_FIRST = 24

export interface PhotoToTake {
  url: string
  page: number
  note: string | null
  why: OldPhoto['why']
}
/** The pictures worth asking for, in the order the pages have them. One on most pages is part of the frame, not a photo. Pure. */
export function photosToTake(pages: readonly OldPage[]): PhotoToTake[] {
  const read = pages.filter((p) => p.data)
  const seen = new Map<string, number>()
  for (const p of read) for (const src of new Set(p.data!.images.map((i) => i.src))) seen.set(src, (seen.get(src) ?? 0) + 1)
  const out = new Map<string, PhotoToTake>()
  for (const p of read)
    for (const i of p.data!.images) {
      if (out.has(i.src) || /\.(?:svg|gif|ico)(?:$|\?)/i.test(i.src)) continue
      const framed = read.length > 3 && seen.get(i.src)! > read.length / 2
      const note = (i.alt && !/\.(?:jpe?g|png|webp)$/i.test(i.alt) ? i.alt : i.near) || null
      out.set(i.src, { url: i.src, page: p.n, note, why: STOCK.test(`${i.src} ${i.alt}`) ? 'stock' : framed || LOGO.test(`${i.src} ${i.alt}`) ? 'logo' : null })
    }
  return [...out.values()].slice(0, OLD_LIMITS.photos)
}

/** Takes photos from `from` until the time is up: read, made small and written again, as the owner's own are. */
export async function takePhotos(db: SupabaseClient, id: string, runId: string, list: readonly PhotoToTake[], from: number, until: number, deps: OldDeps = {}): Promise<{ next: number; photos: OldPhoto[] } | null> {
  const now = deps.now ?? Date.now
  const old = await getOld(db, id)
  if (!old || old.runId !== runId) return null
  const { origin } = new URL(old.url)
  const gate = createRobotsGate(parseRobotsTxt(origin, await robotsOf(db, id)))
  // Its pictures may be kept elsewhere; what is on the website itself follows its robots.txt.
  const may = async (url: string) => !isSameOrigin(url, origin) || (await gate(url))
  const photos: OldPhoto[] = []
  let i = from
  for (; i < list.length && now() < until; i += 4) {
    const got = await Promise.all(
      list.slice(i, i + 4).map(async (p, k): Promise<OldPhoto | null> => {
        const file = await getFile(p.url, 12 * 1024 * 1024, deps, may)
        const clean = file && /^image\//.test(file.type) ? await cleanPhoto(file.body) : null
        if (!clean || Math.min(clean.width, clean.height) < SMALL) return null
        const n = i + k
        const path = oldPhotoPath(old.siteId, id, n)
        const up = await db.storage.from(SITES_BUCKET).upload(path, clean.body, { contentType: 'image/webp', upsert: true })
        return up.error ? null : { id: `f${n}`, url: p.url, path, width: clean.width, height: clean.height, color: clean.color, note: p.note?.slice(0, 160) ?? null, page: p.page, on: !p.why && n < ON_AT_FIRST, why: p.why }
      }),
    )
    photos.push(...got.filter((p): p is OldPhoto => !!p))
  }
  return { next: Math.min(i, list.length), photos }
}

// ── For the model ────────────────────────────────────────────────────────────

const BATCH_CHARS = 24_000
const ALL_CHARS = 170_000
/** The pages' words in parts a model can sort, without what every page repeats. Pure. */
export function batches(pages: readonly OldPage[]): string[] {
  const read = pages.filter((p) => p.data && (p.state === 'read' || p.state === 'thin') && p.kind !== 'post')
  const seen = new Map<string, number>()
  for (const p of read) for (const l of new Set(p.data!.lines)) seen.set(l, (seen.get(l) ?? 0) + 1)
  const said = new Set<string>()
  const out: string[] = []
  let all = 0
  for (const p of read) {
    const lines = p.data!.lines.filter((l) => (seen.get(l)! < 3 ? true : !said.has(l) && !!said.add(l)))
    if (!lines.length) continue
    const text = `PAGE ${p.n}: ${p.title}\n${lines.join('\n')}`
    if ((all += text.length) > ALL_CHARS) break
    if (out.length && out[out.length - 1].length + text.length <= BATCH_CHARS) out[out.length - 1] += `\n\n${text}`
    else out.push(text)
  }
  return out
}

/**
 * Bringing in the website a business already has: look, read, choose, make.
 * The Website page, the owner's link and the agent all come through here, so
 * each step is the same wherever it is pressed. The old website is only read.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { inngest } from '@/lib/inngest/client'
import type { GoogleBusinessProfile } from '@/lib/seo/local/view'
import { GBP_PROFILE_KIND } from '@/lib/seo/local/businesses'
import { getLiveSite } from '@/lib/website/store'
import { notifyOwner } from '@/lib/website/approval'
import { isFreeAccountError, lacksPaidSeat } from '@/lib/billing/free-account.server'
import { dropChange, raiseSiteCard } from '../approval'
import { hostingReady } from '../hosting'
import { siteLink } from '../links'
import { startWork, why, type SiteWork } from '../make'
import { needsProof } from '../publish'
import { addPhoto } from '../photos'
import { addTold, businessOf, countSiteEvents, ensureSite, getSite, getSiteById, isMaking, listPhotos, listVersions, recordSiteEvent, updateSite, withOwner } from '../store'
import { photosOf } from '../render'
import { SITE_LIMITS, SITE_NOTE_KIND, type CustomerSite } from '../types'
import { run, type WriteDeps } from '../write'
import type { OldDeps } from './fetch'
import { foundFrom, OldDraft, pickedWords, type GoogleListing } from './found'
import { proveQuietly, type ProofDeps } from './proof'
import { batches, lookAt, photosToTake, readSome, takePhotos, type PhotoToTake } from './read'
import { parsePage } from './page'
import { addPages, currentOld, dropOldPhotos, editFound, getOld, insertOld, listPages, oldIdOf, unproven, updateOld } from './store'
import { OLD_LIMITS, type OldFound, type OldPhoto, type OldSite } from './types'

export const OLD_WORK_EVENT = 'sites/old'
export interface OldWork {
  siteId: string
  oldId: string
  runId: string
  kind: 'read' | 'blog'
  userId: string
}
type Send = (event: { name: string; id: string; data: OldWork }) => Promise<unknown>
export type Did = { ok: true; old: OldSite | null } | { ok: false; error: string }
const no = (error: string): Did => ({ ok: false, error })
const MOVED = 'That changed just now. Load the page again.'
const HOUR_MS = 3_600_000
const retryAt = (now: number) => new Date(now + HOUR_MS).toISOString()

/** Looks at the address they typed. The one looked at before is put aside. */
export async function startLook(db: SupabaseClient, args: { workspaceId: string; userId: string; ownerUserId: string; url: string }, deps: OldDeps = {}): Promise<Did> {
  const { name } = await businessOf(db, args.workspaceId, [])
  const site = (await getSite(db, args.workspaceId)) ?? (await ensureSite(db, { workspaceId: args.workspaceId, ownerUserId: args.ownerUserId, name }))
  if (site.status === 'taken_down') return no('We took this website offline. Write to support to have it looked at again.')
  if (isMaking(site)) return no('Your website is being written right now. Try again when it’s ready.')
  const before = await currentOld(db, site.id)
  if (before?.state === 'reading' && !isDead(before)) return no('Your agent is reading a website right now. Stop it first.')
  const seen = await lookAt(args.url, deps)
  if (!seen.ok) return no(seen.error)
  if (before) await setAside(db, before)
  const old = await insertOld(db, { siteId: site.id, userId: args.userId, url: seen.url, host: seen.host, state: seen.state, look: seen.look, robots: seen.robots, retryAt: seen.state === 'down' ? retryAt((deps.now ?? Date.now)()) : null, pages: seen.pages })
  return { ok: true, old }
}

/** Takes out what an earlier press on Make brought over: what was picked from it, and its photos but those a page or a kept version shows. */
async function takeOut(db: SupabaseClient, siteId: string, old: Pick<OldSite, 'id'>, keep: ReadonlySet<string> = new Set()): Promise<CustomerSite | null> {
  const site = await getSiteById(db, siteId)
  if (!site) return null
  const brought = (await listPhotos(db, site.id)).filter((p) => oldIdOf(p.path) === old.id && !keep.has(p.path))
  if (brought.length) {
    const shown = new Set([site.draft, ...(await listVersions(db, site.id, 1000)).map((v) => v.content)].flatMap((c) => (c ? photosOf(c) : [])))
    const gone = brought.filter((p) => !shown.has(p.id)).map((p) => p.id)
    const { error } = gone.length ? await db.from('customer_site_photo').delete().eq('site_id', site.id).in('id', gone) : { error: null }
    if (error) throw new Error(`old photos not taken out: ${error.message}`)
  }
  return site.told.some((t) => t.from === old.id) ? updateSite(db, site.id, { told: site.told.filter((t) => t.from !== old.id) }) : site
}

export async function setAside(db: SupabaseClient, old: OldSite): Promise<Did> {
  const saved = await updateOld(db, old.id, { state: 'aside', run_id: null, retry_at: null })
  await takeOut(db, old.siteId, old)
  await dropOldPhotos(db, old).catch((err: unknown) => console.warn('[sites] old photos not dropped:', err instanceof Error ? err.message : err))
  return saved ? { ok: true, old: null } : no(MOVED)
}

/** A run this old died: the page offers to start again. */
const RUN_MAX_MS = 25 * 60_000
export const isDead = (old: Pick<OldSite, 'state' | 'startedAt'>, now = Date.now()): boolean => old.state === 'reading' && now - Date.parse(old.startedAt ?? '') > RUN_MAX_MS

export async function startReading(db: SupabaseClient, site: CustomerSite, old: OldSite, userId: string, send: Send = (e) => inngest.send(e)): Promise<Did> {
  if (old.state !== 'looked' && !isDead(old)) return no(MOVED)
  if ((await countSiteEvents(db, site.id, ['read'], new Date(Date.now() - 86_400_000).toISOString())) >= OLD_LIMITS.readsPerDay) return no('That’s a lot of websites for one day. Try again tomorrow.')
  const runId = randomUUID()
  const saved = await updateOld(db, old.id, { state: 'reading', run_id: runId, started_at: new Date().toISOString() }, { states: [old.state] })
  if (!saved) return no(MOVED)
  await recordSiteEvent(db, site, { kind: 'read', userId })
  try {
    await send({ name: OLD_WORK_EVENT, id: `old-${runId}`, data: { siteId: site.id, oldId: old.id, runId, kind: 'read', userId } })
  } catch (err) {
    console.error('[sites] reading not started:', err instanceof Error ? err.message : err)
    await updateOld(db, old.id, { state: 'looked', run_id: null }, { runId })
    return no('It didn’t start. Try again.')
  }
  return { ok: true, old: saved }
}
export async function stopReading(db: SupabaseClient, old: OldSite): Promise<Did> {
  const saved = await updateOld(db, old.id, { state: 'looked', run_id: null }, { states: ['reading'] })
  return saved ? { ok: true, old: saved } : no(MOVED)
}

/** An old website that didn't answer, asked again: by a press, or by the hourly pass. */
export async function lookAgain(db: SupabaseClient, old: OldSite, deps: OldDeps = {}): Promise<Did> {
  const now = (deps.now ?? Date.now)()
  const tries = old.tries + 1
  // Counted first, so an address that can't be looked at isn't asked for ever.
  if (old.state === 'down') await updateOld(db, old.id, { tries, retry_at: tries < OLD_LIMITS.tries ? retryAt(now) : null }, { states: ['down'] })
  const seen = await lookAt(old.url, deps)
  if (!seen.ok) return no(seen.error)
  if (seen.state === 'looked') await addPages(db, old.id, 0, seen.pages)
  const saved = await updateOld(db, old.id, { state: seen.state, ...(seen.state === 'looked' ? { url: seen.url, host: seen.host, look: seen.look, robots: seen.robots } : {}), tries, retry_at: seen.state === 'down' && tries < OLD_LIMITS.tries ? retryAt(now) : null }, { states: ['down', 'blocked'] })
  return saved ? { ok: true, old: saved } : no(MOVED)
}

// ── The background run ───────────────────────────────────────────────────────

const CHUNK_MS = 50_000
export interface RunDeps extends OldDeps, WriteDeps, ProofDeps {
  tell?: typeof notifyOwner
  step?: <T>(name: string, work: () => Promise<T>) => Promise<T>
  now?: () => number
}

async function tellOwner(db: SupabaseClient, site: CustomerSite, text: string, key: string, deps: RunDeps): Promise<void> {
  const owner = await withOwner(db, site)
  await (deps.tell ?? notifyOwner)(db, { kind: SITE_NOTE_KIND, userId: owner.ownerUserId, workspaceId: site.workspaceId, text, key })
}

/** The business's own Google listing, only when someone here looked it up before and it names this very website. Nothing is bought. */
async function listingOf(db: SupabaseClient, workspaceId: string, host: string): Promise<GoogleListing | null> {
  const { data, error } = await db.from('seo_lookup').select('result').eq('workspace_id', workspaceId).eq('kind', GBP_PROFILE_KIND).order('fetched_at', { ascending: false }).limit(20)
  if (error) return null
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, '')
  for (const row of (data ?? []) as Array<{ result: { profile?: GoogleBusinessProfile | null } }>) {
    const p = row.result?.profile
    if (p?.domain && bare(p.domain) === bare(host)) return { address: p.address, phone: p.phone, hours: p.hours }
  }
  return null
}

/**
 * One reading, start to end, in steps that each fit a request. The model gets
 * words only, has no tool, and what it gives back is kept only where the page
 * says the same (./found.ts).
 */
export async function doReading(db: SupabaseClient, work: OldWork, deps: RunDeps = {}): Promise<{ done: boolean; pages?: number; photos?: number }> {
  const step = deps.step ?? ((_: string, f: () => Promise<unknown>) => f() as never)
  const now = deps.now ?? Date.now
  const stop = { done: false }
  const failed = (state: 'blocked' | 'looked', text: string) =>
    step('ended', async () => {
      const kept = await updateOld(db, work.oldId, { state, run_id: null }, { runId: work.runId })
      const site = kept && (await getSiteById(db, work.siteId))
      if (site) await tellOwner(db, site, text, `old-${work.runId}`, deps)
      return stop
    })
  try {
    // Ten minutes of pages at most, in steps of under a minute.
    for (let i = 0; i < (OLD_LIMITS.minutes * 60_000) / CHUNK_MS; i++) {
      const chunk = await step(`read-${i}`, () => readSome(db, work.oldId, work.runId, now() + CHUNK_MS, deps))
      if (!chunk.go) return stop
      if (chunk.blocked) break
      if (!chunk.more) break
    }
    const plan = await step('sort', async () => {
      const old = await getOld(db, work.oldId)
      if (!old || old.runId !== work.runId) return null
      const pages = await listPages(db, old.id)
      return { host: old.host, parts: batches(pages), photos: photosToTake(pages), read: pages.filter((p) => p.state === 'read').length }
    })
    if (!plan) return stop
    if (!plan.read || !plan.parts.length) return await failed('blocked', `I couldn’t read ${plan.host}. The Website page has three other ways.`)

    const photos: OldPhoto[] = []
    for (let from = 0, i = 0; from < plan.photos.length && i < 6; i++) {
      const got = await step(`photos-${i}`, () => takePhotos(db, work.oldId, work.runId, plan.photos as PhotoToTake[], from, now() + CHUNK_MS, deps))
      if (!got) return stop
      photos.push(...got.photos)
      from = got.next
    }
    const drafts: OldDraft[] = []
    for (const [i, part] of plan.parts.entries()) {
      const draft = await step(`words-${i}`, async () => {
        const site = await getSiteById(db, work.siteId)
        if (!site || (await getOld(db, work.oldId))?.runId !== work.runId) return null
        const owner = await withOwner(db, site)
        try {
          return await run(db, 'site_read', { userId: owner.ownerUserId, workspaceId: site.workspaceId }, OldDraft, wrapUntrusted(part, 'WEB') ?? '', deps)
        } catch (err) {
          // No AI to read with: trying again doesn't help, so it is said and not thrown.
          if (isFreeAccountError(err) || err instanceof Response) return { cannot: why(err) }
          throw err
        }
      })
      if (!draft) return stop
      if ('cannot' in draft) return await failed('looked', draft.cannot)
      drafts.push(draft as OldDraft)
    }
    return await step('found', async () => {
      const [old, site] = await Promise.all([getOld(db, work.oldId), getSiteById(db, work.siteId)])
      if (!old || !site || old.runId !== work.runId) return stop
      const [pages, business, listing] = [await listPages(db, old.id), await businessOf(db, site.workspaceId, await ownTold(db, site)), await listingOf(db, site.workspaceId, old.host)]
      const found = foundFrom({ drafts, pages, known: business.known, listing, photos, now: now() })
      const saved = await updateOld(db, old.id, { state: 'found', found, run_id: null }, { runId: work.runId })
      if (!saved) return stop
      await proveQuietly(db, site, old.host, work.userId, deps)
      const link = await siteLink(db, site, work.userId).catch(() => null)
      const n = pages.filter((p) => p.data).length
      await tellOwner(db, site, `I read ${old.host}: ${n} ${n === 1 ? 'page' : 'pages'}. Take out what you don’t want, then I make your new website${link ? `: ${link}` : '.'}`, `old-${work.runId}`, deps)
      return { done: true, pages: n, photos: photos.length }
    })
  } catch (err) {
    console.error(`[sites] reading ${work.runId} failed:`, err instanceof Error ? err.message : err)
    return failed('looked', 'I didn’t get through your old website. Nothing on it changed. Press Make a new one to try again.')
  }
}

// ── Choosing ─────────────────────────────────────────────────────────────────

export async function tick(db: SupabaseClient, old: OldSite, args: { item?: string; photo?: string; on: boolean }): Promise<Did> {
  const flip = <T extends { id: string; on: boolean }>(all: T[], id?: string) => all.map((x) => (x.id === id ? { ...x, on: args.on } : x))
  const saved = await editFound(db, old.id, (f): OldFound => ({ ...f, items: flip(f.items, args.item), photos: flip(f.photos, args.photo) }))
  return saved ? { ok: true, old: saved } : no(MOVED)
}
export async function answer(db: SupabaseClient, old: OldSite, args: { question: string; pick: number }): Promise<Did> {
  const saved = await editFound(db, old.id, (f) => (f.questions.some((q) => q.id === args.question && q.options[args.pick]) ? { ...f, questions: f.questions.map((q) => (q.id === args.question ? { ...q, pick: args.pick } : q)) } : null))
  return saved ? { ok: true, old: saved } : no(MOVED)
}
export async function linkShop(db: SupabaseClient, old: OldSite): Promise<Did> {
  const saved = await editFound(db, old.id, (f) => ({ ...f, left: f.left.map((l) => (l.kind === 'shop' ? { ...l, done: !l.done } : l)) }))
  return saved ? { ok: true, old: saved } : no(MOVED)
}

/** "Make my new website": what has a tick becomes ours to write from, and who said so is kept. */
export async function makeFromOld(db: SupabaseClient, seen: CustomerSite, old: OldSite, by: { userId: string; ownerUserId: string; how: 'app' | 'link' | 'chat' }, send?: (event: { name: string; id: string; data: SiteWork }) => Promise<unknown>): Promise<Did> {
  if (old.state !== 'found' || !old.found) return no(MOVED)
  if (isMaking(seen)) return no('Your website is being written right now. Try again when it’s ready.')
  const { found } = old
  if (!found.items.some((i) => i.on)) return no('Nothing has a tick. Tick what should come over first.')
  // Made before, and stopped or failed: what they picked then makes room for what they picked now.
  const ticked = found.photos.filter((p) => p.on)
  let site = (await takeOut(db, seen.id, old, new Set(ticked.map((p) => p.path)))) ?? seen
  for (const words of pickedWords(found)) site = await addTold(db, site, words, old.id)
  const have = await listPhotos(db, site.id)
  const room = SITE_LIMITS.photos - have.length
  const take = ticked.filter((p) => !have.some((h) => h.path === p.path)).slice(0, Math.max(0, room))
  if (take.length) {
    const { error } = await db.from('customer_site_photo').insert(take.map((p) => ({ id: randomUUID(), site_id: site.id, workspace_id: site.workspaceId, path: p.path, width: p.width, height: p.height, color: p.color, note: p.note })))
    if (error) throw new Error(`photos not brought over: ${error.message}`)
  }
  await updateOld(db, old.id, { chosen: { at: new Date().toISOString(), by: by.userId, how: by.how, items: found.items.filter((i) => i.on).map((i) => i.id), photos: take.map((p) => p.id), answers: Object.fromEntries(found.questions.map((q) => [q.id, q.options[q.pick]?.says ?? ''])) } })
  const out = await startWork(db, { workspaceId: site.workspaceId, userId: by.userId, ownerUserId: by.ownerUserId, again: true, oldId: old.id }, send)
  return out.ok ? { ok: true, old } : no(out.error)
}

/** They showed it is theirs: the question about going online, which waited for that. */
export async function afterProof(db: SupabaseClient, seen: CustomerSite, deps: { raise?: typeof raiseSiteCard; unpaid?: (userId: string) => Promise<boolean>; ready?: () => boolean } = {}): Promise<void> {
  const site = await getSite(db, seen.workspaceId)
  if (!site?.draft || site.approvalId || site.stop || isMaking(site)) return
  if (site.status === 'online' && !site.change) return
  if (!(deps.ready ?? hostingReady)() || (await needsProof(db, site.id, site.draft)) || (await (deps.unpaid ?? lacksPaidSeat)(site.ownerUserId))) return
  await (deps.raise ?? raiseSiteCard)(db, site)
}

/** What the owner told us themselves, without what they only picked from a website nobody showed is theirs. */
async function ownTold(db: SupabaseClient, site: CustomerSite): Promise<CustomerSite['told']> {
  const foreign = await unproven(db, site.id, site.told.map((t) => t.from))
  return site.told.filter((t) => !t.from || !foreign.has(t.from))
}

/** Whether they are signed in to this very website's builder. */
export async function isConnected(db: SupabaseClient, workspaceId: string, host: string): Promise<boolean> {
  const live = await getLiveSite(db, workspaceId).catch(() => null)
  const bare = (u: string | null | undefined) => {
    try {
      return u ? new URL(u).hostname.replace(/^www\./, '') : null
    } catch {
      return null
    }
  }
  return !!live?.provider && live.provider !== 'github' && bare(live.siteUrl) === host.replace(/^www\./, '')
}

// ── Somebody else's website ──────────────────────────────────────────────────

const SECTIONS: ReadonlyArray<[RegExp, string]> = [
  [/shop|store|product|menu|service|treatment|class|flower|catalog/i, 'what we sell'],
  [/price|rate|pricing|cost/i, 'our prices'],
  [/about|story|team|who we are/i, 'who we are'],
  [/faq|question|help/i, 'questions people ask'],
  [/contact|visit|location|find us|hours|directions/i, 'where we are and when we’re open'],
  [/review|testimonial|kind words/i, 'what customers say'],
  [/gallery|photos|our work|portfolio/i, 'photos of our work'],
]
/** "Use it as an example": the kinds of section it has, in our words, and nothing else of it. */
export async function asExample(db: SupabaseClient, site: CustomerSite, old: OldSite, by: { userId: string; ownerUserId: string }, send?: (event: { name: string; id: string; data: SiteWork }) => Promise<unknown>): Promise<Did> {
  const pages = await listPages(db, old.id)
  const text = pages.flatMap((p) => [p.title, ...(p.data?.lines.filter((l) => l.startsWith('# ')) ?? [])]).join('\n')
  const kinds = SECTIONS.filter(([re]) => re.test(text)).map(([, name]) => name)
  // Nothing written or picked from it before stays: the page starts from what they told us.
  if (site.draft?.from?.id === old.id) await (site.liveVersionId ? dropChange(db, site) : updateSite(db, site.id, { draft: null, origin: 'new' }, { draftHash: site.draftHash }))
  await setAside(db, old)
  const cleared = (await getSiteById(db, site.id)) ?? site
  if (kinds.length) await addTold(db, cleared, `I’d like my website to have, when you know enough for it: ${kinds.join(', ')}.`)
  const out = await startWork(db, { workspaceId: cleared.workspaceId, userId: by.userId, ownerUserId: by.ownerUserId, again: true }, send)
  return out.ok ? { ok: true, old: null } : no(out.error)
}

// ── Files instead of an address ──────────────────────────────────────────────

/** An export, a PDF or pictures of the pages: read as pages of the old website. Pictures become photos; words in a picture aren't read. */
export async function addFiles(db: SupabaseClient, site: CustomerSite, old: OldSite, files: ReadonlyArray<{ name: string; type: string; bytes: Uint8Array }>, userId: string, send?: Send): Promise<Did> {
  if (old.state === 'reading' || old.state === 'found') return no(MOVED)
  const pages = await listPages(db, old.id)
  const added: Array<Parameters<typeof addPages>[3][number]> = []
  let pictures = 0
  for (const f of files.slice(0, OLD_LIMITS.files)) {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    if (/^image\//.test(f.type)) {
      if ((await addPhoto(db, site, f.bytes, null)).ok) pictures++
      continue
    }
    const title = f.name.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').slice(0, 80) || 'A file'
    const url = `file:${pages.length + added.length}/${encodeURIComponent(f.name).slice(0, 300)}`
    if (ext === 'html' || ext === 'htm') {
      const p = parsePage(Buffer.from(f.bytes).toString('utf8'), old.url)
      if (p.lines.length) added.push({ url, title: p.title || title, state: 'read', kind: 'file', data: { lines: p.lines, images: [], links: p.links.slice(0, 200), forms: p.forms, signIn: p.signIn, shop: p.shop, date: p.date } })
    } else if (['pdf', 'txt', 'md', 'docx'].includes(ext)) {
      const text = await (await import('@/lib/attachments/extract-text')).extractAttachmentText(Buffer.from(f.bytes), ext).catch(() => null)
      let size = 0
      const lines = (text ?? '').split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1 && (size += l.length) < OLD_LIMITS.pageChars)
      if (lines.length) added.push({ url, title, state: 'read', kind: 'file', data: { lines, images: [], links: [], forms: 0, signIn: false, shop: false, date: null } })
    }
  }
  if (!added.length) return no(pictures ? 'The pictures are with your photos now. Your agent can’t read words in a picture: send a PDF or the text too, or start fresh.' : 'There are no words to read in that. A PDF, a web page file or a text file works.')
  await addPages(db, old.id, pages.length ? Math.max(...pages.map((p) => p.n)) + 1 : 0, added)
  const ready = await updateOld(db, old.id, { state: 'looked', retry_at: null }, { states: ['blocked', 'down', 'looked'] })
  return ready ? startReading(db, site, ready, userId, send) : no(MOVED)
}

// ── The blog ─────────────────────────────────────────────────────────────────

/** Saves a blog's words as a document in Drive, in the background. */
export async function startBlog(db: SupabaseClient, site: CustomerSite, old: OldSite, userId: string, send: Send = (e) => inngest.send(e)): Promise<Did> {
  const blog = old.found?.left.find((l) => l.kind === 'blog')
  if (old.state !== 'found' || !blog) return no(MOVED)
  if (blog.done) return { ok: true, old }
  const runId = randomUUID()
  await updateOld(db, old.id, { run_id: runId })
  const saved = await editFound(db, old.id, (f) => ({ ...f, left: f.left.map((l) => (l.kind === 'blog' ? { ...l, done: true, line: 'Your agent is saving the words in Drive.' } : l)) }))
  try {
    await send({ name: OLD_WORK_EVENT, id: `old-${runId}`, data: { siteId: site.id, oldId: old.id, runId, kind: 'blog', userId } })
  } catch (err) {
    console.error('[sites] blog not started:', err instanceof Error ? err.message : err)
    await blogLine(db, old.id, BLOG_AGAIN, false)
    return no('It didn’t start. Try again.')
  }
  return saved ? { ok: true, old: saved } : no(MOVED)
}

const BLOG_AGAIN = 'The posts didn’t open. Try again.'
const blogLine = (db: SupabaseClient, id: string, text: string, done: boolean) => editFound(db, id, (f) => ({ ...f, left: f.left.map((l) => (l.kind === 'blog' ? { ...l, line: text, done } : l)) }))

export async function doBlog(db: SupabaseClient, work: OldWork, deps: RunDeps = {}): Promise<{ done: boolean; posts?: number }> {
  const step = deps.step ?? ((_: string, f: () => Promise<unknown>) => f() as never)
  const now = deps.now ?? Date.now
  for (let i = 0; i < 6; i++) {
    const chunk = await step(`posts-${i}`, () => readSome(db, work.oldId, work.runId, now() + CHUNK_MS, deps, 'post'))
    // The website may be made meanwhile: the words are still saved.
    if (!chunk.go || !chunk.more) break
  }
  return step('save', async () => {
    const [old, site] = await Promise.all([getOld(db, work.oldId), getSiteById(db, work.siteId)])
    if (!old || !site) return { done: false }
    const posts = (await listPages(db, old.id)).filter((p) => p.kind === 'post' && p.data?.lines.length)
    const { data: member } = await db.from('member').select('id').eq('workspace_id', site.workspaceId).eq('user_id', work.userId).maybeSingle<{ id: string }>()
    if (!posts.length || !member) {
      await blogLine(db, old.id, BLOG_AGAIN, false)
      return { done: false }
    }
    const content = posts.map((p) => [`## ${p.title}`, p.data!.date ?? '', ...p.data!.lines.filter((l) => l !== `# ${p.title}`).map((l) => (l.startsWith('# ') ? `### ${l.slice(2)}` : l)), p.url].filter(Boolean).join('\n\n')).join('\n\n')
    const { error } = await db.from('document').insert({ workspace_id: site.workspaceId, title: `The blog of ${old.host}`, content, created_by: member.id, last_edited_by: member.id, status: 'active', published_status: 'published', visibility: 'workspace' })
    if (error) {
      console.error('[sites] blog not saved:', error.message)
      await blogLine(db, old.id, 'The posts didn’t get saved. Try again.', false)
      return { done: false }
    }
    await blogLine(db, old.id, `${posts.length} ${posts.length === 1 ? 'post is' : 'posts are'} in Drive, in “The blog of ${old.host}”.`, true)
    return { done: true, posts: posts.length }
  })
}

/** The cron's pass: old websites that didn't answer are looked at again, an hour apart, and the owner hears it when one is back. */
export async function oldPass(db: SupabaseClient, deps: RunDeps = {}): Promise<number> {
  const { oldToRetry } = await import('./store')
  let back = 0
  for (const old of await oldToRetry(db, new Date((deps.now ?? Date.now)()).toISOString())) {
    try {
      const out = await lookAgain(db, old, deps)
      const site = out.ok && out.old?.state === 'looked' ? await getSiteById(db, old.siteId) : null
      if (!site) continue
      back++
      await tellOwner(db, site, `${old.host} answers again. Open the Website page to go on.`, `old-back-${old.id}`, deps)
    } catch (err) {
      console.error('[sites] old website not looked at again:', err instanceof Error ? err.message : err)
    }
  }
  return back
}

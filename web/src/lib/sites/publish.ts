/**
 * Putting a customer's website online, and everything that changes what
 * visitors get. One order, always: read the draft again, check it, upload
 * every file of the version into a folder of its own, see that they are all
 * there, then change the one line that says which version is online. A failed
 * upload changes nothing for visitors. Going back changes the same line.
 *
 * A yes belongs to one exact version: `contentHash` is what the person was
 * shown, and a draft that changed since is refused (STALE).
 *
 * Closing always wins over going online, whichever came last at the host: see
 * `claim` and `closeLine`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { closeSiteCard } from './card'
import { safetyStop } from './check-safety'
import { fontFile } from './fonts'
import { hostingReady, siteHosting, sitesDomain, siteUrl } from './hosting'
import type { SiteHosting } from './hosting/types'
import { getOld, listProofs, oldIdOf, proofOf } from './old/store'
import { syncOwn } from './own/address'
import { removeAllPhotos } from './photos'
import { photosOf, renderFiles, SITE_BASE, type SiteFile } from './render'
import { addressRefused, businessOf, contentHash, countSiteEvents, getSiteByAddress, getSiteById, getVersion, isMaking, listPhotos, recordSiteEvent, SITES_BUCKET, todayIn, updateSite, versionOf, withOwner } from './store'
import { BOOK_SLUG, SITE_LIMITS, type CustomerSite, type SaidYes, type SiteContent, type SiteVersion } from './types'

export interface PublishDeps {
  hosting?: () => SiteHosting
  ready?: () => boolean
  unpaid?: (userId: string) => Promise<boolean>
  photo?: (path: string) => Promise<Uint8Array>
  font?: (name: 'serif' | 'sans') => Promise<Uint8Array>
  now?: () => number
}
export type PublishCode = 'STALE' | 'STOPPED' | 'NEEDS_PROOF' | 'NEEDS_PLAN' | 'TAKEN_DOWN' | 'TOO_OFTEN' | 'BUSY' | 'NOT_READY' | 'HOST_FAILED' | 'CLOSED' | 'NOTHING'
export type PublishResult = { ok: true; site: CustomerSite; version: SiteVersion; url: string; tookMs: number } | { ok: false; code: PublishCode; error: string }

const SAYS: Readonly<Record<PublishCode, string>> = {
  STALE: 'The website changed since you looked at it, so nothing went online. Look at it again, then say yes.',
  STOPPED: 'This can’t go online as it is.',
  NEEDS_PROOF: 'Before this goes online, show that the website it was made from is yours. The Website page has three ways.',
  NEEDS_PLAN: 'A plan puts your website online. Until then only you can see it.',
  TAKEN_DOWN: 'We took this website offline. Write to support to have it looked at again.',
  TOO_OFTEN: `A website can go online ${SITE_LIMITS.onlinePerDay} times a day. Try again tomorrow.`,
  BUSY: 'Something is going online right now. Try again in a moment.',
  NOT_READY: 'Websites aren’t set up on this server yet.',
  HOST_FAILED: 'Your change isn’t online yet. The website people see hasn’t changed. Your agent tries again in a few minutes.',
  CLOSED: 'Your website was closed while this was going online, so it stays closed.',
  NOTHING: 'There’s nothing to put online.',
}
const refuse = (code: PublishCode, error = SAYS[code]): PublishResult => ({ ok: false, code, error })

const DAY_MS = 86_400_000
/** A yes held this long by a run that died no longer keeps others out. */
const CLAIM_MS = 3 * 60_000
const RETRIES_MAX = 12

const photoFile = (db: SupabaseClient) => async (at: string) => {
  const { data, error } = await db.storage.from(SITES_BUCKET).download(at)
  if (error || !data) throw new Error(`photo not read: ${error?.message ?? 'empty'}`)
  return new Uint8Array(await data.arrayBuffer())
}

export const reportUrl = (siteId: string) => `${appUrl()}/report-a-website?site=${siteId}`

/** Every file of one version: its pages, its photos, its fonts, its map for search engines. */
export async function versionFiles(db: SupabaseClient, site: Pick<CustomerSite, 'id'>, content: SiteContent, deps: PublishDeps = {}): Promise<SiteFile[]> {
  const files = renderFiles(content, reportUrl(site.id))
  const used = new Set(photosOf(content))
  for (const photo of (await listPhotos(db, site.id)).filter((p) => used.delete(p.id))) files.push({ path: `/p/${photo.id}.webp`, type: 'image/webp', body: await (deps.photo ?? photoFile(db))(photo.path) })
  if (used.size) throw new Error('A photo on the page is gone')
  for (const name of ['serif', 'sans'] as const) files.push({ path: `/f/${name}.woff2`, type: 'font/woff2', body: new Uint8Array(await (deps.font ?? fontFile)(name)) })
  // The host fills in the address it is asked on (./hosting/serve.ts), so a site keeps its files when its address changes.
  files.push({ path: '/sitemap.xml', type: 'application/xml; charset=utf-8', body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...content.pages.map((p) => p.slug), ...(content.booking ? [BOOK_SLUG] : [])].map((slug) => `<url><loc>${SITE_BASE}/${slug}</loc></url>`).join('')}</urlset>\n` })
  return files
}

/** The old website whose words or photos this content has while nobody showed it is theirs, or null. */
export async function needsProof(db: SupabaseClient, siteId: string, content: SiteContent): Promise<string | null> {
  const used = new Set(photosOf(content))
  const from = new Set((await listPhotos(db, siteId)).flatMap((p) => (used.has(p.id) ? (oldIdOf(p.path) ?? []) : [])))
  const hosts = new Set(content.from ? [content.from.host] : [])
  for (const id of from) {
    const old = await getOld(db, id)
    // Its row is gone: whose photo it was can't be told any more.
    hosts.add(old?.host ?? 'the old website')
  }
  if (!hosts.size) return null
  const proofs = await listProofs(db, siteId)
  return [...hosts].find((h) => !proofOf(proofs, h)) ?? null
}

interface OnlineArgs {
  userId: string | null
  saidYes: SaidYes
  title: string
  kind: 'online' | 'put_back'
  /** What the site's draft becomes, when it isn't the version itself (a line taken down while a change waits). */
  keepDraft?: boolean
  tries?: number
}

/**
 * Takes the site's turn at the host's line: free, or held by a run that died.
 * What comes back is the turn itself: closing the site, by its owner or by us,
 * takes it away (`publishing_at` null), and a run without its turn saves
 * nothing. Two plain updates, because PostgREST refuses an `or` over a column
 * an update doesn't return.
 */
export async function claim(db: SupabaseClient, siteId: string, at: number): Promise<string | null> {
  const turn = new Date(at).toISOString()
  const take = () => db.from('customer_site').update({ publishing_at: turn }).eq('id', siteId).neq('status', 'taken_down')
  for (const query of [take().is('publishing_at', null), take().lt('publishing_at', new Date(at - CLAIM_MS).toISOString())]) {
    const { data, error } = await query.select('id')
    if (error) throw new Error(`website not claimed: ${error.message}`)
    if ((data as unknown[] | null)?.length) return turn
  }
  return null
}

export type Line = { address: string; siteId: string }
/** Written before the host's line may change: if that run dies, or the site is closed or deleted meanwhile, the pass closes the line. */
export async function willCheck(db: SupabaseClient, line: Line, at: number): Promise<void> {
  const { error } = await db.from('customer_site_closing').upsert({ address: line.address, site_id: line.siteId, created_at: new Date(at).toISOString() }, { onConflict: 'address,site_id' })
  if (error) throw new Error(`line not noted: ${error.message}`)
}
export async function checked(db: SupabaseClient, line: Line): Promise<void> {
  const { error } = await db.from('customer_site_closing').delete().eq('address', line.address).eq('site_id', line.siteId)
  if (error) console.warn('[sites] line still noted:', error.message)
}

/** Closes a line at the host unless the site is online there. Asked again until the host confirms it, and once more after any upload on its way has landed. */
async function closeLine(db: SupabaseClient, line: Line, notedAt: number, deps: PublishDeps): Promise<boolean> {
  const now = (deps.now ?? Date.now)()
  let site = await getSiteById(db, line.siteId)
  let turn: string | null = null
  if (site && site.status !== 'taken_down') {
    turn = await claim(db, site.id, now)
    // Going online right now: that run, or the next pass, settles it.
    if (!turn) return false
    site = await getSiteById(db, line.siteId)
  }
  try {
    // Without its settings the app can't reach the host the site is on: the line stays noted until they are back.
    if (!(deps.ready ?? hostingReady)()) throw new Error('hosting is not set up')
    if (site?.status === 'online' && site.address === line.address) {
      await checked(db, line)
      return true
    }
    await (deps.hosting ?? siteHosting)().takeOffline(line)
    if (now - notedAt >= CLAIM_MS) {
      // The site itself was deleted: its photos go too.
      if (!site) await removeAllPhotos(db, line.siteId)
      await checked(db, line)
    }
    return true
  } catch (err) {
    console.error(`[sites] ${line.siteId} not closed at the host yet:`, err instanceof Error ? err.message : err)
    return false
  } finally {
    if (turn) await updateSite(db, line.siteId, { publishing_at: null }, { publishingAt: turn })
  }
}
export async function closeNow(db: SupabaseClient, line: Line, deps: PublishDeps): Promise<boolean> {
  const now = (deps.now ?? Date.now)()
  await willCheck(db, line, now)
  return closeLine(db, line, now, deps)
}

/** The one path to visitors. `content` was checked to be what the person said yes to. */
async function goOnline(db: SupabaseClient, seen: CustomerSite, content: SiteContent, args: OnlineArgs, deps: PublishDeps): Promise<PublishResult> {
  const now = deps.now ?? Date.now
  const started = now()
  if (!(deps.ready ?? hostingReady)()) return refuse('NOT_READY')
  if (seen.status === 'taken_down') return refuse('TAKEN_DOWN')
  const auto = args.saidYes === 'auto'
  // Somebody else's words or photos never go online under a customer's name.
  if (await needsProof(db, seen.id, content)) return refuse('NEEDS_PROOF')
  if (!auto && (await (deps.unpaid ?? lacksPaidSeat)((await withOwner(db, seen)).ownerUserId))) return refuse('NEEDS_PLAN')
  // Read again every time: the rules may have grown since this version was written.
  const stop = safetyStop(content, seen.address)
  if (stop) {
    await updateSite(db, seen.id, { stop, retry: null })
    return refuse('STOPPED', stop.text)
  }
  if (!auto && (await countSiteEvents(db, seen.id, ['online', 'put_back'], new Date(started - DAY_MS).toISOString())) >= SITE_LIMITS.onlinePerDay) return refuse('TOO_OFTEN')
  // One at a time, so two yeses never race for the line.
  const turn = await claim(db, seen.id, started)
  if (!turn) return refuse('BUSY')
  const mine = { publishingAt: turn }
  const hash = contentHash(content)
  // Read again now that nobody else can move the line: its address, its draft, whether it is still open.
  const site = await getSiteById(db, seen.id)
  const moved: PublishCode | null = !site ? 'NOTHING' : auto && (site.status !== 'online' || site.liveVersionId !== seen.liveVersionId || isMaking(site)) ? 'NOTHING' : args.kind === 'online' && (site.draftHash !== hash || isMaking(site)) ? 'STALE' : null
  if (!site || moved) {
    await updateSite(db, seen.id, { publishing_at: null }, mine)
    return refuse(moved ?? 'NOTHING')
  }
  const line = { address: site.address, siteId: site.id }
  /** Closed, taken off or deleted while it was going up: that wins. */
  const lost = async (): Promise<PublishResult> => {
    const current = await getSiteById(db, site.id)
    // Somebody else's turn began after ours ran out: the line is theirs.
    if (current && current.status !== 'taken_down' && current.status !== 'offline') return refuse('BUSY')
    await closeNow(db, line, deps)
    return refuse(current?.status === 'offline' ? 'CLOSED' : 'TAKEN_DOWN')
  }
  let version: SiteVersion | null = null
  try {
    version = await versionOf(db, site, content, { title: args.title, saidYes: args.saidYes })
    const hosting = (deps.hosting ?? siteHosting)()
    const files = await versionFiles(db, site, content, deps)
    await hosting.putVersion({ siteId: site.id, versionId: version.id, files })
    await willCheck(db, line, now())
    await hosting.setOnline({ address: site.address, siteId: site.id, versionId: version.id })
  } catch (err) {
    console.error(`[sites] ${site.id} did not go online:`, err instanceof Error ? err.message : err)
    const tries = (args.tries ?? 0) + 1
    const kept = await updateSite(
      db,
      site.id,
      {
        publishing_at: null,
        // Only a yes is tried again; a line due to come down is found again by the pass itself.
        retry: tries < RETRIES_MAX && args.userId && !auto ? { contentHash: hash, versionId: args.kind === 'put_back' ? (version?.id ?? null) : null, userId: args.userId, saidYes: args.saidYes, tries, at: new Date(now()).toISOString() } : null,
      },
      mine,
    )
    return kept ? refuse('HOST_FAILED') : lost()
  }
  const tookMs = now() - started
  const at = new Date(now()).toISOString()
  const draftIsThis = !args.keepDraft
  const online = { status: 'online' as const, live_version_id: version.id, live_notice_until: content.notice?.until ?? null, publishing_at: null, retry: null }
  const whole = await updateSite(db, site.id, { ...online, ...(draftIsThis ? { stop: null, draft: content, change: null, approval_id: null } : {}) }, { ...mine, ...(draftIsThis ? { draftHash: site.draftHash } : {}) })
  // Another change was written meanwhile: this one is online, that one still waits for its own yes.
  const saved = whole ?? (await updateSite(db, site.id, online, mine))
  if (!saved) return lost()
  await checked(db, line)
  await db.from('customer_site_version').update({ online_at: at, said_yes: args.saidYes }).eq('id', version.id)
  // A run that ended with a question is answered by this; one still writing goes on.
  if (saved.making && !isMaking(saved)) await updateSite(db, site.id, { making: null }, { makingId: saved.making.id })
  await recordSiteEvent(db, site, { kind: args.kind, versionId: version.id, userId: args.userId, saidYes: args.saidYes, tookMs })
  if (draftIsThis && whole && site.approvalId) await closeSiteCard(db, site.approvalId, args.kind === 'online' ? 'online' : 'expired')
  // Its pages may be others now: where the old links lead follows.
  await syncOwn(db, site.id, { hosting: deps.hosting })
  return { ok: true, site: (await getSiteById(db, site.id)) ?? site, version: { ...version, onlineAt: at, saidYes: args.saidYes }, url: siteUrl(site.address), tookMs }
}

/** Puts the draft online: exactly the version with this hash. */
export async function putDraftOnline(db: SupabaseClient, site: CustomerSite, args: { contentHash: string; userId: string; saidYes: SaidYes; tries?: number }, deps: PublishDeps = {}): Promise<PublishResult> {
  if (!site.draft || !site.draftHash) return refuse('NOTHING')
  if (site.draftHash !== args.contentHash || isMaking(site)) return refuse('STALE')
  return goOnline(db, site, site.draft, { userId: args.userId, saidYes: args.saidYes, tries: args.tries, title: site.change?.title ?? 'The first version', kind: 'online' }, deps)
}

/** The same site without a line whose last day has passed. Pure. */
export function withoutOldNotice(content: SiteContent, today: string): SiteContent {
  return content.notice?.until && content.notice.until < today ? { ...content, notice: null } : content
}

/** Goes back to a version that was online. A holiday line it carried, long past, does not come back with it. */
export async function goBack(db: SupabaseClient, site: CustomerSite, args: { versionId: string; userId: string; saidYes: SaidYes }, deps: PublishDeps = {}): Promise<PublishResult> {
  const version = await getVersion(db, site.id, args.versionId)
  if (!version) return refuse('NOTHING')
  if (isMaking(site)) return refuse('BUSY')
  const { timeZone } = await businessOf(db, site.workspaceId, [])
  const content = withoutOldNotice(version.content, todayIn(timeZone, new Date((deps.now ?? Date.now)())))
  return goOnline(db, site, content, { userId: args.userId, saidYes: args.saidYes, title: version.title, kind: 'put_back' }, deps)
}

/** The owner closes their website: visitors read "This website is closed for now", and everything is kept. `closed` false: the host didn't answer, and the pass asks it again. */
export async function takeOffline(db: SupabaseClient, site: CustomerSite, userId: string, deps: PublishDeps = {}): Promise<{ site: CustomerSite; closed: boolean }> {
  // Ours first, which takes the turn away from anything still going up.
  const saved = await updateSite(db, site.id, { status: 'offline', retry: null, publishing_at: null }, { status: ['online'] })
  if (!saved) return { site: (await getSiteById(db, site.id)) ?? site, closed: true }
  const closed = await closeNow(db, { address: saved.address, siteId: saved.id }, deps)
  await recordSiteEvent(db, saved, { kind: 'offline', versionId: saved.liveVersionId, userId })
  return { site: saved, closed }
}

const freeHost = (address: string) => `${address}.${sitesDomain().replace(/:.*$/, '')}`

/** Another free address. The new one is taken here first, so no two sites ever share a line at the host; the old one stops working. */
export async function changeAddress(db: SupabaseClient, seen: CustomerSite, address: string, deps: PublishDeps = {}): Promise<{ ok: true; site: CustomerSite } | { ok: false; error: string }> {
  const wanted = address.trim().toLowerCase()
  if (wanted === seen.address) return { ok: true, site: seen }
  const refused = addressRefused(wanted)
  if (refused) return { ok: false, error: refused }
  if (seen.status === 'taken_down') return { ok: false, error: SAYS.TAKEN_DOWN }
  if (seen.status === 'online' && !(deps.ready ?? hostingReady)()) return { ok: false, error: SAYS.NOT_READY }
  if (await getSiteByAddress(db, wanted)) return { ok: false, error: 'That address is taken.' }
  const now = deps.now ?? Date.now
  const turn = await claim(db, seen.id, now())
  if (!turn) return { ok: false, error: SAYS.BUSY }
  const mine = { publishingAt: turn }
  const site = await getSiteById(db, seen.id)
  if (!site) return { ok: false, error: SAYS.NOTHING }
  const live = site.status === 'online' && site.liveVersionId
  const [before, after] = [site.address, wanted].map((a) => ({ address: a, siteId: site.id }))
  let saved: CustomerSite | null
  try {
    saved = await updateSite(db, site.id, { address: wanted, ...(live ? {} : { publishing_at: null }) }, mine)
  } catch {
    await updateSite(db, site.id, { publishing_at: null }, mine)
    return { ok: false, error: 'That address is taken.' }
  }
  if (!saved) return { ok: false, error: 'The website changed just now. Try again.' }
  if (!live) return { ok: true, site: saved }
  try {
    await willCheck(db, before, now())
    await willCheck(db, after, now())
    // From an earlier time at this address: a line that sends people to a name they had then.
    await (deps.hosting ?? siteHosting)().dropName({ host: freeHost(wanted), siteId: site.id })
    await (deps.hosting ?? siteHosting)().setOnline({ ...after, versionId: site.liveVersionId! })
  } catch (err) {
    console.error('[sites] address not changed:', err instanceof Error ? err.message : err)
    // The pass closes the new one, should the host have taken it after all.
    await updateSite(db, site.id, { address: site.address, publishing_at: null }, mine)
    return { ok: false, error: 'The address didn’t change. Your website is still where it was. Try again.' }
  }
  const done = await updateSite(db, site.id, { publishing_at: null }, mine)
  // Closed while it moved: neither address stays open.
  if (!done) await closeNow(db, after, deps)
  else await checked(db, after)
  await closeNow(db, before, deps)
  await (deps.hosting ?? siteHosting)().dropName({ host: freeHost(before.address), siteId: site.id }).catch((err: unknown) => console.warn('[sites] old name still at the host:', err instanceof Error ? err.message : err))
  if (done) await syncOwn(db, done.id, { hosting: deps.hosting })
  return done ? { ok: true, site: done } : { ok: false, error: 'The website changed just now. Try again.' }
}

/**
 * Our switch: a site comes off, whoever's it is, and its owner can't put it
 * back. The database says so first, which ends whatever is being written or
 * going up; the host is told at once, whatever the site's state here was.
 * False: the host didn't answer, and the pass asks it again until it does.
 */
export async function takeDown(db: SupabaseClient, seen: CustomerSite, args: { userId: string; reason: string }, deps: PublishDeps = {}): Promise<boolean> {
  const site = (await updateSite(db, seen.id, { status: 'taken_down', making: null, retry: null, publishing_at: null, taken_down_at: new Date().toISOString(), taken_down_reason: args.reason.slice(0, 500) || null })) ?? seen
  const closed = await closeNow(db, { address: site.address, siteId: site.id }, deps)
  if (site.approvalId) await closeSiteCard(db, site.approvalId)
  await recordSiteEvent(db, site, { kind: 'taken_down', versionId: site.liveVersionId, userId: args.userId })
  return closed
}
/** The switch the other way: the site stays closed, and its owner can put it online again. */
export async function allowAgain(db: SupabaseClient, site: CustomerSite): Promise<void> {
  await updateSite(db, site.id, { status: site.draft ? 'offline' : 'new', taken_down_at: null, taken_down_reason: null }, { status: ['taken_down'] })
}

/** The cron's pass: yeses whose upload failed go up again, lines whose last day passed come down, and addresses that should be closed are closed. */
export async function sitesPass(db: SupabaseClient, deps: PublishDeps = {}): Promise<{ retried: number; noticesDown: number; closed: number; failed: number }> {
  const out = { retried: 0, noticesDown: 0, closed: 0, failed: 0 }
  const each = async (ids: string[], work: (site: CustomerSite) => Promise<void>) => {
    for (const id of ids) {
      try {
        const site = await getSiteById(db, id)
        if (site) await work(site)
      } catch (err) {
        out.failed++
        console.error('[sites] pass failed for a site:', err instanceof Error ? err.message : err)
      }
    }
  }
  const { data: waiting, error } = await db.from('customer_site').select('id').not('retry', 'is', null).order('updated_at').limit(50)
  if (error) throw new Error(error.message)
  await each(((waiting ?? []) as Array<{ id: string }>).map((r) => r.id), async (site) => {
    const retry = site.retry!
    const by = { userId: retry.userId, saidYes: retry.saidYes, tries: retry.tries }
    let done: PublishResult
    if (retry.versionId) {
      const version = await getVersion(db, site.id, retry.versionId)
      done = version ? await goOnline(db, site, version.content, { ...by, title: version.title, kind: 'put_back' }, deps) : refuse('NOTHING')
    } else done = await putDraftOnline(db, site, { ...by, contentHash: retry.contentHash }, deps)
    if (done.ok) out.retried++
    else if (done.code !== 'HOST_FAILED' && done.code !== 'BUSY') await updateSite(db, site.id, { retry: null })
  })
  const soon = new Date((deps.now ?? Date.now)() + DAY_MS).toISOString().slice(0, 10)
  const { data: live, error: liveError } = await db.from('customer_site').select('id').eq('status', 'online').lt('live_notice_until', soon).limit(500)
  if (liveError) throw new Error(liveError.message)
  await each(((live ?? []) as Array<{ id: string }>).map((r) => r.id), async (site) => {
    const version = site.liveVersionId ? await getVersion(db, site.id, site.liveVersionId) : null
    if (!version) return
    const { timeZone } = await businessOf(db, site.workspaceId, [])
    const today = todayIn(timeZone, new Date((deps.now ?? Date.now)()))
    const content = withoutOldNotice(version.content, today)
    if (content === version.content) return
    const done = await goOnline(db, site, content, { userId: site.ownerUserId, saidYes: 'auto', title: 'The line on top came down', kind: 'put_back', keepDraft: site.draftHash !== version.contentHash }, deps)
    // A change still waiting keeps waiting for its own yes.
    if (done.ok) out.noticesDown++
  })
  const { data: lines, error: linesError } = await db.from('customer_site_closing').select('address, site_id, created_at').order('created_at').limit(200)
  if (linesError) throw new Error(linesError.message)
  for (const l of (lines ?? []) as Array<{ address: string; site_id: string; created_at: string }>) {
    try {
      if (await closeLine(db, { address: l.address, siteId: l.site_id }, Date.parse(l.created_at), deps)) out.closed++
      else out.failed++
    } catch (err) {
      out.failed++
      console.error('[sites] line not settled:', err instanceof Error ? err.message : err)
    }
  }
  return out
}

/**
 * Making a website, and changing one: a background run
 * (src/lib/inngest/site-functions.ts), so the owner can leave the page. Each
 * run has an id (`making.id`); Stop, or a newer run, takes the id away, and a
 * run whose id is gone writes nothing.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isFreeAccountError, lacksPaidSeat } from '@/lib/billing/free-account.server'
import { inngest } from '@/lib/inngest/client'
import { notifyOwner } from '@/lib/website/approval'
import { raiseSiteCard } from './approval'
import { bookingForNew, withBooking } from './booking/draft'
import { closeSiteCard } from './card'
import type { Known } from './check-facts'
import { safetyStop } from './check-safety'
import { hostingReady } from './hosting'
import { siteLink } from './links'
import { oldFor, oldUsed } from './old/make'
import { oldIdOf, unproven } from './old/store'
import { changeAddress, needsProof, withoutOldNotice } from './publish'
import { addressFrom, businessOf, contentHash, countSiteEvents, ensureSite, getSite, getSiteById, isMaking, listPhotos, listVersions, recordSiteEvent, todayIn, updateSite, withOwner } from './store'
import { SITE_LIMITS, SITE_NOTE_KIND, type CustomerSite, type Fact, type MakingStep, type SiteContent } from './types'
import { writeChange, writeSite, type WriteArgs, type WriteDeps } from './write'

export const SITE_WORK_EVENT = 'sites/work'
export interface SiteWork {
  siteId: string
  makingId: string
  kind: 'make' | 'change'
  request: string
  userId: string
  /** The old website the first version is made from (./old). */
  oldId?: string
}

/** Runs of the model for one site in a day: past it the page can still be read and put online. */
export const RUNS_PER_DAY = 60

export type StartResult = { ok: true; site: CustomerSite } | { ok: false; error: string }

/** Starts a run: the first version when there is no draft yet (or `again`), a change otherwise. */
export async function startWork(
  db: SupabaseClient,
  args: { workspaceId: string; userId: string; ownerUserId: string; request?: string; again?: boolean; oldId?: string },
  send: (event: { name: string; id: string; data: SiteWork }) => Promise<unknown> = (e) => inngest.send(e),
): Promise<StartResult> {
  let site = await getSite(db, args.workspaceId)
  if (!site) {
    const { name } = await businessOf(db, args.workspaceId, [])
    site = await ensureSite(db, { workspaceId: args.workspaceId, ownerUserId: args.ownerUserId, name })
  }
  if (site.status === 'taken_down') return { ok: false, error: 'We took this website offline. Write to support to have it looked at again.' }
  if (isMaking(site)) return { ok: false, error: 'Your website is being written right now. Try again when it’s ready.' }
  if ((await countSiteEvents(db, site.id, ['made', 'changed', 'failed'], new Date(Date.now() - 86_400_000).toISOString())) >= RUNS_PER_DAY) return { ok: false, error: 'That’s a lot of changes for one day. Try again tomorrow.' }
  const request = args.request?.trim() ?? ''
  const kind: SiteWork['kind'] = site.draft && !args.again ? 'change' : 'make'
  if (kind === 'change' && !request) return { ok: false, error: 'Say what should change.' }
  const making = { id: randomUUID(), step: 'words' as const, startedAt: new Date().toISOString() }
  const saved = await updateSite(db, site.id, { making, ...(kind === 'make' && !site.liveVersionId ? { status: 'making' } : {}) }, { status: OPEN })
  if (!saved) return { ok: false, error: 'The website changed just now. Try again.' }
  try {
    await send({ name: SITE_WORK_EVENT, id: `site-${making.id}`, data: { siteId: site.id, makingId: making.id, kind, request: request.slice(0, SITE_LIMITS.toldChars), userId: args.userId, ...(args.oldId ? { oldId: args.oldId } : {}) } })
  } catch (err) {
    console.error('[sites] run not started:', err instanceof Error ? err.message : err)
    await stopWork(db, saved)
    return { ok: false, error: 'It didn’t start. Try again.' }
  }
  return { ok: true, site: saved }
}

/** Stop: the run's id goes, so what it was writing is thrown away. */
export async function stopWork(db: SupabaseClient, site: CustomerSite): Promise<CustomerSite> {
  if (!site.making) return site
  return (await updateSite(db, site.id, { making: null, ...(site.status === 'making' ? { status: site.draft ? 'draft' : 'new' } : {}) }, { makingId: site.making.id })) ?? site
}

/** What to say when a run failed, in plain words. */
export function why(err: unknown): string {
  if (isFreeAccountError(err)) return 'Your agent needs a plan, or your own ChatGPT, to write a website.'
  // The usage check answers with a Response (src/lib/ai/auth.ts).
  if (err instanceof Response) return err.status === 429 ? 'Your agent can’t write right now: its AI for this month is used up, or it needs a plan.' : 'We couldn’t check your plan just now. Try again in a minute.'
  return 'Your website didn’t get finished. Nothing was lost. Try again.'
}

/** The owner told us the shop's name after its address was made from the account's: before it is ever online, the address follows. */
async function addressForName(db: SupabaseClient, site: CustomerSite, before: string, name: string): Promise<string> {
  const made = addressFrom(before)
  if (site.address !== made && !site.address.startsWith(`${made}-`) && !site.address.startsWith('site-')) return site.address
  const wanted = addressFrom(name)
  for (const address of [wanted, `${wanted.slice(0, 34)}-${randomUUID().slice(0, 4)}`]) if ((await changeAddress(db, site, address)).ok) return address
  return site.address
}

/** A site we took down is nobody's to write. */
const OPEN = ['new', 'making', 'draft', 'online', 'offline'] as const

/** What we know, with the owner's own words behind what the page says already: those stay true after `told` has let the oldest go. */
function withKept(known: Known, draft: SiteContent | null): Known {
  const quotes = new Set<string>()
  const add = (f: Fact | null) => f?.source.from === 'owner' && !known.owner.includes(f.source.quote) && quotes.add(f.source.quote)
  add(draft?.phone ?? null)
  for (const b of draft?.pages.flatMap((p) => p.blocks) ?? []) {
    if (b.type === 'products') b.items.forEach((i) => add(i.price))
    if (b.type === 'places') b.items.forEach((i) => [i.address, i.hours, i.phone].forEach(add))
  }
  return quotes.size ? { ...known, owner: [...quotes, known.owner].filter(Boolean).join('\n') } : known
}

export interface WorkDeps extends WriteDeps {
  raise?: typeof raiseSiteCard
  tell?: typeof notifyOwner
  unpaid?: (userId: string) => Promise<boolean>
  ready?: () => boolean
  booking?: typeof bookingForNew
}
export type WorkResult = { done: boolean; ask?: string; removed?: number; error?: string }

/** One run, start to end. Never throws for a run that can't be finished: the site says why. */
export async function doWork(db: SupabaseClient, work: SiteWork, deps: WorkDeps = {}): Promise<WorkResult> {
  const found = await getSiteById(db, work.siteId)
  if (!found || found.making?.id !== work.makingId) return { done: false }
  const site = await withOwner(db, found)
  const mine = { makingId: work.makingId, status: OPEN }
  const at = async (step: MakingStep) => !!(await updateSite(db, site.id, { making: { ...site.making!, step } }, mine))
  const tell = deps.tell ?? notifyOwner
  const say = (text: string, key: string) => tell(db, { kind: SITE_NOTE_KIND, userId: site.ownerUserId, workspaceId: site.workspaceId, text, key: `site-${work.makingId}-${key}` })
  /** The run made nothing: the page says why, and so does a note. False when it was stopped meanwhile, which needs no words. */
  const end = async (error: string, note: string, key: string): Promise<boolean> => {
    const kept = await updateSite(db, site.id, { making: { ...site.making!, error }, ...(site.status === 'making' ? { status: site.draft ? 'draft' : 'new' } : {}) }, mine)
    if (!kept) return false
    await recordSiteEvent(db, site, { kind: 'failed', userId: work.userId })
    await say(note, key)
    return true
  }
  try {
    const oldId = work.kind === 'change' ? site.draft?.from?.id : work.oldId
    const [allPhotos, old] = await Promise.all([listPhotos(db, site.id), oldFor(db, oldId)])
    // What came from another old website, which nobody showed is theirs, stays out: its photos, and what was picked from it.
    const foreign = await unproven(db, site.id, [...allPhotos.map((p) => oldIdOf(p.path)), ...site.told.map((t) => t.from), site.draft?.from?.id], oldId)
    const isForeign = (id: string | null | undefined) => !!id && foreign.has(id)
    const photos = allPhotos.filter((p) => !isForeign(oldIdOf(p.path)))
    const business = await businessOf(db, site.workspaceId, site.told.filter((t) => !isForeign(t.from)))
    const args: WriteArgs = { userId: site.ownerUserId, workspaceId: site.workspaceId, name: business.name, nameKnown: business.nameKnown, known: { ...withKept(business.known, isForeign(site.draft?.from?.id) ? null : site.draft), ...(old ? { old: old.words } : {}) }, timeZone: business.timeZone, photos }
    let content: SiteContent
    let change: CustomerSite['change'] = null
    let removed: string[]
    let address = site.address
    if (work.kind === 'change' && site.draft) {
      const out = await writeChange(db, { ...args, current: site.draft, request: work.request }, deps)
      if (!out.ok) {
        // A question is an answer too: nothing changed, and the owner hears it where they asked.
        await end(out.ask, `About your website: ${out.ask}`, 'ask')
        return { done: false, ask: out.ask }
      }
      ;({ content, change, removed } = out)
      // Two changes in a row wait as one: the first one's words stay on the card.
      if (site.change) change = { ...change, title: `${site.change.title}, and ${change.title}`.slice(0, 110), pages: [...new Set([...site.change.pages, ...change.pages])] }
    } else {
      const out = await writeSite(db, args, deps)
      content = old ? { ...out.content, ...(old.links.length ? { links: old.links } : {}), from: old.from } : out.content
      removed = out.removed
      // Booking is a part of the first version when there is a calendar to keep it honest; without, the site starts with its form.
      const booking = await (deps.booking ?? bookingForNew)(db, site, content, work.userId).catch((err: unknown) => {
        console.warn('[sites] made without booking:', err instanceof Error ? err.message : err)
        return null
      })
      if (booking) content = withBooking(content, booking)
      if (!site.liveVersionId && content.name !== business.name) address = await addressForName(db, site, business.name, content.name)
      if (site.liveVersionId) change = { title: 'A new version', explain: old ? `Made from ${old.from.host}, with what you chose to keep.` : 'Your agent wrote the whole website again.', now: 'The website people see today', next: 'The one below', pages: content.pages.map((p) => p.slug) }
    }
    // Every price and time was checked against its source while the words came in.
    if (!(await at('facts')) || !(await at('photos')) || !(await at('phone'))) return { done: false }
    const stop = safetyStop(content, address)
    const saved = await updateSite(
      db,
      site.id,
      { draft: content, change: site.liveVersionId ? change : null, ...(work.kind === 'make' ? { origin: old ? 'copy' : 'new' } : {}), making: null, stop, retry: null, ...(site.liveVersionId ? {} : { status: 'draft' }) },
      { ...mine, draftHash: site.draftHash },
    )
    if (!saved) {
      // Stopped, or the draft moved under it (they said no to an earlier change, or went back): theirs stays, and they hear it.
      const moved = 'Your website changed while I was writing this, so I left it as it is. Ask me again.'
      return (await end(moved, moved, 'moved')) ? { done: false, error: moved } : { done: false }
    }
    if (work.kind === 'make' && old) await oldUsed(db, old.from.id)
    await recordSiteEvent(db, saved, { kind: work.kind === 'make' ? 'made' : 'changed', userId: work.userId })
    // Before the question about going online: a plain "yes" by text answers the last thing they were asked.
    if (removed.length) await say(`I left ${removed.length === 1 ? 'one thing' : `${removed.length} things`} off your website because you haven’t told me: ${removed.slice(0, 3).join('; ').slice(0, 300)}`, 'removed')
    if (stop) {
      if (saved.approvalId) await closeSiteCard(db, saved.approvalId)
      await say(`Your website can’t go online as it is. ${stop.text} Tell me what to change.`, 'stop')
    } else if (await needsProof(db, site.id, content)) {
      const link = await siteLink(db, saved, saved.ownerUserId).catch(() => null)
      await say(`Your new website’s ready to look at${link ? `: ${link}` : '.'} Only you can see it. Before it goes online, show that ${content.from?.host ?? 'the old website'} is yours, on the Website page.`, 'proof')
    } else if ((deps.ready ?? hostingReady)() && !(await (deps.unpaid ?? lacksPaidSeat)(site.ownerUserId))) {
      await (deps.raise ?? raiseSiteCard)(db, saved)
    } else {
      const link = await siteLink(db, saved, saved.ownerUserId).catch(() => null)
      await say(`Your website’s ready to look at${link ? `: ${link}` : '.'} Only you can see it. ${(deps.ready ?? hostingReady)() ? 'A plan puts it online.' : 'Websites can’t go online here yet.'}`, 'ready')
    }
    return { done: true, removed: removed.length }
  } catch (err) {
    console.error(`[sites] run ${work.makingId} failed:`, err instanceof Error ? err.message : err)
    const error = why(err)
    await end(error, error, 'failed').catch(() => false)
    return { done: false, error }
  }
}

/** Another look, without a model: the same words in the next colors and type. */
export async function changeLook(db: SupabaseClient, site: CustomerSite, look: SiteContent['look'], deps: Pick<WorkDeps, 'raise' | 'unpaid' | 'ready'> = {}): Promise<CustomerSite | null> {
  if (!site.draft || isMaking(site)) return null
  const change = site.liveVersionId ? (site.change ?? { title: 'Another look', explain: 'The same words in other colors and type.', now: 'The look people see today', next: 'The one below', pages: site.draft.pages.map((p) => p.slug) }) : null
  const saved = await updateSite(db, site.id, { draft: { ...site.draft, look }, change, retry: null }, { draftHash: site.draftHash })
  if (!saved) return null
  // The card out there was for the look before: it closes, and the new one is asked for once they stop trying looks (the page has its own button).
  if (saved.approvalId) {
    await closeSiteCard(db, saved.approvalId)
    return (await updateSite(db, site.id, { approval_id: null })) ?? saved
  }
  return saved
}

/** An earlier version as the change waiting for a yes: all of it, or its front page in today's site. */
export async function restoreAsDraft(db: SupabaseClient, workspaceId: string, args: { number: number; frontOnly: boolean }, deps: Pick<WorkDeps, 'raise'> = {}): Promise<StartResult> {
  const site = await getSite(db, workspaceId)
  if (!site?.draft || !site.liveVersionId) return { ok: false, error: 'There’s no earlier version yet.' }
  if (isMaking(site)) return { ok: false, error: 'Your website is being written right now. Try again when it’s ready.' }
  const versions = await listVersions(db, site.id, 200)
  const version = versions.find((v) => v.number === args.number)
  const live = versions.find((v) => v.id === site.liveVersionId)
  if (!version || !live) return { ok: false, error: 'There’s no version with that number.' }
  const { timeZone } = await businessOf(db, workspaceId, [])
  const old = withoutOldNotice(version.content, todayIn(timeZone))
  const content: SiteContent = args.frontOnly ? { ...live.content, pages: [old.pages[0], ...live.content.pages.slice(1)] } : old
  if (contentHash(content) === live.contentHash) return { ok: false, error: 'That’s how it looks now.' }
  const change = {
    title: args.frontOnly ? `The front page from “${version.title}”`.slice(0, 110) : `Back to “${version.title}”`.slice(0, 110),
    explain: args.frontOnly ? 'The front page as it was then. Every other page stays.' : 'The whole website as it was then.',
    now: 'The website people see today',
    next: 'The one below',
    pages: args.frontOnly ? [''] : content.pages.map((p) => p.slug),
  }
  const saved = await updateSite(db, site.id, { draft: content, change, stop: safetyStop(content, site.address), retry: null }, { draftHash: site.draftHash })
  if (!saved) return { ok: false, error: 'The website changed just now. Try again.' }
  if (!saved.stop) await (deps.raise ?? raiseSiteCard)(db, saved)
  return { ok: true, site: saved }
}

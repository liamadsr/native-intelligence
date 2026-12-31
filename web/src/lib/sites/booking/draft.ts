/**
 * Booking as part of the website: on, off, and what people can book. Each is
 * a change of the draft, which waits for one yes like every other
 * (../approval.ts), with one exception: the owner pressing "Turn it off" and
 * confirming it is that yes, when nothing else is waiting. No model writes
 * any of it. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { canonicalJson } from '@/lib/safety/approvals'
import { dropChange, raiseSiteCard } from '../approval'
import { closeSiteCard } from '../card'
import { safetyStop, wordsStop } from '../check-safety'
import { hostingReady } from '../hosting'
import { needsProof, putDraftOnline, type PublishDeps } from '../publish'
import { contentHash, getVersion, isMaking, updateSite, withOwner } from '../store'
import { BOOKING_ON_TITLE, BOOK_BUTTON, BOOK_SLUG, SITE_LIMITS, type CustomerSite, type SiteBooking, type SiteContent } from '../types'
import { makeFirstLink, ownerCalendar, possibleLinks, thingOf } from './offer'

/** The same website with this booking, or without any. The button isn't put beside a link to another place to book. Pure. */
export function withBooking(content: SiteContent, booking: SiteBooking | null): SiteContent {
  const { booking: _, ...rest } = content
  if (!booking) return rest
  // A page of theirs made before the Book page existed keeps its words, at another address.
  const pages = rest.pages.some((p) => p.slug === BOOK_SLUG) ? rest.pages.map((p) => (p.slug === BOOK_SLUG ? { ...p, slug: 'book-page' } : p)) : rest.pages
  return { ...rest, pages, booking }
}

export interface BookingChange {
  /** The things, in order. Null turns booking off; undefined keeps them (or starts with what there is). */
  links?: readonly string[] | null
  button?: string
}
export interface DraftDeps extends PublishDeps {
  raise?: typeof raiseSiteCard
  makeLink?: typeof makeFirstLink
}
export type BookingChanged = { ok: true; site: CustomerSite; /** It is online already. */ online: boolean } | { ok: false; error: string }
const no = (error: string): BookingChanged => ({ ok: false, error })

const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** What the card says about it, against the website people see now. Pure. */
export function changeWords(before: SiteBooking | undefined, after: SiteBooking | undefined, titles: ReadonlyMap<string, string>): { title: string; explain: string; now: string; next: string } {
  const names = (b: SiteBooking | undefined) => listed((b?.links ?? []).flatMap((id) => titles.get(id) ?? []))
  if (!before && after)
    return { title: BOOKING_ON_TITLE, explain: `It adds this page and a “${after.button}” button at the top of every page. People get the time right away, and you can turn it off whenever you like.`, now: 'Nobody can book on your website', next: `People book ${names(after) || 'a time'} on it` }
  if (before && !after) return { title: 'No booking on your website', explain: 'The Book page and the button go away. The bookings you have stay.', now: `People book ${names(before) || 'a time'} on it`, next: 'Nobody can book on your website' }
  if (before && after && canonicalJson(before.links) !== canonicalJson(after.links)) return { title: 'What people can book', explain: 'It changes what your Book page offers.', now: names(before) || 'A time', next: names(after) || 'A time' }
  return { title: 'The button for booking', explain: 'The same button, in other words.', now: before?.button ?? '', next: after?.button ?? '' }
}

/** Turns it on or off, or changes what people can book: the draft changes, and its yes is asked for. */
export async function changeBooking(db: SupabaseClient, seen: CustomerSite, change: BookingChange, who: { userId: string; /** Pressed and confirmed on the page: turning it off needs no second yes. */ pressed?: boolean }, deps: DraftDeps = {}): Promise<BookingChanged> {
  if (!seen.draft) return no('There’s no website yet.')
  if (seen.status === 'taken_down') return no('We took this website offline. Write to support to have it looked at again.')
  if (isMaking(seen)) return no('Your website is being written right now. Try again when it’s ready.')
  const site = { ...(await withOwner(db, seen)), draft: seen.draft, draftHash: seen.draftHash }
  const live = site.liveVersionId ? ((await getVersion(db, site.id, site.liveVersionId))?.content ?? null) : null
  let all = await possibleLinks(db, site)
  let booking: SiteBooking | null = null
  if (change.links !== null) {
    // Turned off and on again: what they had picked comes back.
    const had = site.draft.booking ?? live?.booking
    const fits = (l: (typeof all)[number]) => !!thingOf(l)
    const button = (change.button ?? had?.button ?? BOOK_BUTTON).replace(/\s+/g, ' ').trim().slice(0, 30) || BOOK_BUTTON
    if (wordsStop([button])) return no('The button can’t say that.')
    let ids = change.links ? [...new Set(change.links)] : (had?.links ?? []).filter((id) => all.some((l) => l.id === id && fits(l)))
    if (!ids.length && !change.links) ids = all.filter((l) => l.active && fits(l)).slice(0, SITE_LIMITS.bookable).map((l) => l.id)
    if (!ids.length) {
      // Theirs to make: it opens their calendar.
      if (who.userId !== site.ownerUserId) return no('There’s nothing to book yet. The website’s owner makes the first one, because it uses their calendar.')
      const made = await (deps.makeLink ?? makeFirstLink)(db, site)
      if (!made.ok) return no(made.message)
      all = [...all, made.link]
      ids = [made.link.id]
    }
    if (ids.length > SITE_LIMITS.bookable) return no(`People can pick from ${SITE_LIMITS.bookable} things at most. Take one off first.`)
    for (const id of ids) {
      const link = all.find((l) => l.id === id)
      if (!link) return no('That can’t be on your website: it has to be a booking link of the website’s owner, with nobody else on it and no form in front.')
      if (!thingOf(link)) return no(`“${link.title.slice(0, 60)}” can’t be on your website as it is worded.`)
    }
    booking = { links: ids, button }
  }
  const content = withBooking(site.draft, booking)
  const hash = contentHash(content)
  if (hash === site.draftHash) return { ok: true, site, online: false }
  // Back to what is online already: nothing is left to say yes to.
  if (live && hash === contentHash(live)) return { ok: true, site: await dropChange(db, site), online: false }

  const titles = new Map(all.map((l) => [l.id, l.title]))
  const words = changeWords(live?.booking, booking ?? undefined, titles)
  const pages = [BOOK_SLUG, ...content.pages.map((p) => p.slug)]
  // Something else waits too: both go online with one yes, and both are named.
  const other = !!live && canonicalJson(withBooking(content, null)) !== canonicalJson(withBooking(live, null))
  const waits = other ? site.change : null
  const next: CustomerSite['change'] = !live ? null : waits ? { ...waits, title: waits.title.includes(words.title) ? waits.title : `${waits.title}, and ${words.title.toLowerCase()}`.slice(0, 110), pages: [...new Set([...waits.pages, ...pages])] } : { ...words, pages }
  const saved = await updateSite(db, site.id, { draft: content, change: next, stop: safetyStop(content, site.address), retry: null }, { draftHash: site.draftHash })
  if (!saved) return no('Your website changed just now. Try again.')
  if (!booking && who.pressed && live && !other && !saved.stop && saved.draftHash) {
    const done = await putDraftOnline(db, saved, { contentHash: saved.draftHash, userId: who.userId, saidYes: 'app' }, deps)
    if (done.ok) return { ok: true, site: done.site, online: true }
    // Tried again by the pass, or said on the page: the draft without booking waits there.
    if (done.code === 'HOST_FAILED') return { ok: true, site: saved, online: false }
  }
  await askForYes(db, saved, deps)
  return { ok: true, site: saved, online: false }
}

/** The one question about going online, when a yes would work. The card before was for other words, so it closes either way. */
async function askForYes(db: SupabaseClient, site: CustomerSite, deps: DraftDeps): Promise<void> {
  try {
    if (!site.stop && site.draft && !(await needsProof(db, site.id, site.draft)) && (deps.ready ?? hostingReady)() && !(await (deps.unpaid ?? lacksPaidSeat)(site.ownerUserId))) await (deps.raise ?? raiseSiteCard)(db, site)
    else if (site.approvalId) await closeSiteCard(db, site.approvalId)
  } catch (err) {
    console.warn('[sites] booking change not asked about:', err instanceof Error ? err.message : err)
  }
}

/** What the first version of a website gets: booking when a calendar is there to keep it honest, else the form only. A place to book from their old website is left as it was. */
export async function bookingForNew(db: SupabaseClient, site: CustomerSite, content: SiteContent, userId: string, deps: Pick<DraftDeps, 'makeLink'> = {}): Promise<SiteBooking | null> {
  if (site.draft) return site.draft.booking ?? null
  if (content.links?.some((l) => l.kind === 'booking')) return null
  if (!(await ownerCalendar(db, site))) return null
  const have = (await possibleLinks(db, site)).filter((l) => l.active && thingOf(l)).slice(0, SITE_LIMITS.bookable)
  if (have.length) return { links: have.map((l) => l.id), button: BOOK_BUTTON }
  if (userId !== site.ownerUserId) return null
  const made = await (deps.makeLink ?? makeFirstLink)(db, site)
  return made.ok && thingOf(made.link) ? { links: [made.link.id], button: BOOK_BUTTON } : null
}


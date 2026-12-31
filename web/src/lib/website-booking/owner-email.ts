/**
 * The emails a business's owner gets about their website's bookings: one for
 * each booking, move and cancel their customer made, one for two people at one
 * time, one when the website stops answering and one when it is back. Each is
 * a row (website_owner_email) claimed before it is sent, so a retry never
 * sends a second. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import { bookingSetup } from '@/lib/customers/slots'
import { prettyPhone } from '@/lib/customer-calls/types'
import { sendEmail } from '@/lib/email'
import type { Connection, OwnerEmailKind, SiteBooking } from './store'
import { ALONE_HOURS, clockWords, firstName, money, whenWords, windowWords, type BookingDetail } from './types'

/** Asked for again this often, a send that keeps failing is let go. */
const TRIES = 10
const CLAIM_MS = 10 * 60_000
/** A booking made through a door waits this long for a check that says the website has our answer, and sent no email of its own. */
const SETTLE_MS = 10 * 60_000

export interface OwnerEmail {
  subject: string
  title: string
  paragraphs: string[]
  facts?: Array<[string, string]>
  lines?: Array<{ what: string; price: string; strong?: boolean }>
  button: { label: string; url: string }
  also?: { label: string; url: string }
  foot: string[]
  footLink?: { label: string; url: string }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const upper = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`
const article = (kind: string) => (/^[aeiou]/i.test(kind) ? 'an' : 'a')
/** "pickup" of "rug pickup". */
export const shortKind = (kind: string): string => kind.trim().split(/\s+/).at(-1) || kind

export const websitePageUrl = (): string => `${appUrl()}/account/settings/availability/website`
export const bookingUrl = (row: Pick<SiteBooking, 'id' | 'contact_id'>, more = ''): string => (row.contact_id ? `${appUrl()}/account/contacts/${row.contact_id}?website=${row.id}${more}` : `${websitePageUrl()}?booking=${row.id}${more}`)

const CHANGE = () => ({ label: 'Change what you’re emailed about', url: `${websitePageUrl()}#emails` })

interface About {
  kind: string
  timeZone: string
  host: string
  row: Pick<SiteBooking, 'id' | 'contact_id' | 'came_by'>
  detail: BookingDetail
}

/** The first email's subject: a move and a cancel repeat it, so mail apps keep them together. Pure. */
export const bookedSubject = (a: Pick<About, 'kind' | 'timeZone' | 'detail'>, start: string): string => `${a.detail.name} booked ${article(a.kind)} ${a.kind}, ${whenWords(start, a.timeZone)}`

function orderLines(d: BookingDetail): NonNullable<OwnerEmail['lines']> {
  const price = (c: number | null) => (c === null ? 'No price yet' : money(c))
  const lines = d.lines.map((l) => ({ what: `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.what}`, price: price(l.cents) }))
  if (d.tax_cents) lines.push({ what: 'Tax', price: money(d.tax_cents) })
  return d.total_cents === null ? lines : [...lines, { what: 'Total', price: money(d.total_cents), strong: true }]
}

/** One booking, move or cancel. Pure. */
export function bookingEmail(a: About, what: { kind: 'booked' | 'moved' | 'cancelled'; first: string; start: string; end: string; from?: string; ask?: boolean }): OwnerEmail {
  const d = a.detail
  const name = firstName(d.name)
  const thing = shortKind(a.kind)
  const phone = d.phone ? prettyPhone(d.phone) : null
  const unchecked = phone && !d.phone_checked ? `${name}’s phone number wasn’t checked. ` : ''
  const by = a.row.came_by === 'assistant' ? `by asking ${a.host}’s assistant` : `on ${a.host}`
  const subject = bookedSubject(a, what.first)
  const foot = d.email ? [`If you reply to this email, it goes to ${name}.`] : []
  const open = { label: `Open the ${thing}`, url: bookingUrl(a.row) }
  if (what.kind === 'cancelled') {
    return { subject: `Re: ${subject}`, title: `${d.name} cancelled ${whenWords(what.start, a.timeZone)}`, paragraphs: [`${upper(whenWords(what.start, a.timeZone, true))} is open again, here and on ${a.host}. It’s off your calendar.`], button: open, foot, footLink: CHANGE() }
  }
  if (what.kind === 'moved') {
    return {
      subject: `Re: ${subject}`,
      title: `${name} moved to ${windowWords(what.start, what.end, a.timeZone)}`,
      paragraphs: [`It was ${whenWords(what.from ?? what.first, a.timeZone, true)}. Your calendar has the new time.`],
      button: open,
      also: { label: 'Move it', url: bookingUrl(a.row, '&do=move') },
      foot,
      footLink: CHANGE(),
    }
  }
  const facts: Array<[string, string]> = []
  if (d.address) facts.push(['Where', d.address])
  if (phone) facts.push(['Phone', d.phone_checked ? `${phone}, checked by text` : `${phone}, not checked`])
  if (d.note) facts.push(['Note', d.note])
  return {
    subject,
    title: windowWords(what.start, what.end, a.timeZone),
    paragraphs: [what.ask ? `${unchecked}${d.name} asked for this ${by}. It waits for your yes, and is held for a day.` : `${unchecked}${d.name} booked this ${by}. It’s on your calendar.`],
    facts,
    lines: orderLines(d),
    button: what.ask ? { label: 'Read it and answer', url: bookingUrl(a.row) } : open,
    ...(what.ask ? {} : { also: { label: 'Move it', url: bookingUrl(a.row, '&do=move') } }),
    foot,
    footLink: CHANGE(),
  }
}

/** Two people for one hour. Pure. */
export function clashEmail(a: About, clash: { start: string; at: string; with: { name: string; by: 'phone' | 'website' | 'other'; booked_at: string | null } | null; offer: string | null; offer_end: string | null }): OwnerEmail {
  const them = firstName(a.detail.name)
  const thing = shortKind(a.kind)
  const at = clockWords(clash.at, a.timeZone).replace(/ [AP]M$/, '')
  const other = clash.with
  const first = other
    ? `${other.name} booked ${other.by === 'phone' ? 'by phone' : other.by === 'website' ? 'on your website' : 'it'}${other.booked_at ? ` at ${clockWords(other.booked_at, a.timeZone).replace(/ [AP]M$/, '')}` : ''}.`
    : 'Something else is on your calendar then.'
  return {
    subject: other ? `Two ${thing}s at one time, ${whenWords(clash.start, a.timeZone)}` : `${a.detail.name}’s ${thing} doesn’t fit, ${whenWords(clash.start, a.timeZone)}`,
    title: other ? `${firstName(other.name)} and ${them} both have ${whenWords(clash.start, a.timeZone).replace(/ [AP]M$/, '')}` : `${them} has ${whenWords(clash.start, a.timeZone)}, and you’re busy`,
    paragraphs: [
      `${first} ${a.detail.name} booked on your website at ${at}, while it couldn’t reach your calendar.`,
      `${them} knows the time isn’t confirmed yet.${clash.offer && clash.offer_end ? ` ${windowWords(clash.offer, clash.offer_end, a.timeZone)} is open, and an email offering it to ${them} is written.` : ''}`,
    ],
    button: { label: 'Read it and choose', url: bookingUrl(a.row) },
    foot: [`${them} hears nothing more until you choose.`],
  }
}

/** The website stopped answering. Pure. */
export function downEmail(a: { host: string; timeZone: string; thing: string }, since: string): OwnerEmail {
  const until = new Date(Date.parse(since) + ALONE_HOURS * 3_600_000).toISOString()
  return {
    subject: 'Your website can’t reach your calendar',
    title: `No answer since ${clockWords(since, a.timeZone)}`,
    paragraphs: [
      `${a.host} can still take ${a.thing}s until ${clockWords(until, a.timeZone)}, from the open times it read last. Customers are told they’ll hear once the time is confirmed.`,
      'If it’s still out of reach after that, it asks people to call you.',
    ],
    button: { label: 'See what’s waiting', url: websitePageUrl() },
    foot: ['I keep trying, and you’ll get one more email when it’s back.'],
  }
}

/** The website is back. Pure. */
export function backEmail(a: { timeZone: string }, d: { at: string; booked: number; clashes: number; told: string[] }): OwnerEmail {
  const told = d.told.length ? `${d.told.slice(0, 3).join(', ')}${d.told.length > 3 ? ` and ${d.told.length - 3} more` : ''}: the emails that were waiting have gone out. ` : ''
  const booked = d.booked ? `${d.booked === 1 ? 'One booking' : `${d.booked} bookings`} made meanwhile ${d.booked === 1 ? 'is' : 'are'} on your calendar.` : 'Nobody booked while the website was out of reach.'
  return {
    subject: 'Your website is back',
    title: `It answered at ${clockWords(d.at, a.timeZone)}`,
    paragraphs: [`${told}${booked}`, d.clashes ? `${d.clashes === 1 ? 'One doesn’t' : `${d.clashes} don’t`} fit, and ${d.clashes === 1 ? 'waits' : 'wait'} for you to choose.` : 'Nothing for you to do.'],
    button: { label: 'See your website', url: websitePageUrl() },
    foot: [],
    footLink: CHANGE(),
  }
}

/** The email as HTML, every word of a customer's escaped. Pure. */
export function emailHtml(e: OwnerEmail): string {
  const cell = 'padding: 9px 0; border-top: 1px solid #e7e7ea;'
  const left = 'padding: 9px 16px 9px 0; border-top: 1px solid #e7e7ea; vertical-align: top;'
  const table = (rows: string) => `<table role="presentation" style="width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 14px; line-height: 21px">${rows}</table>`
  const facts = e.facts?.length ? table(e.facts.map(([k, v]) => `<tr><td style="${left} color: #6b6b70; white-space: nowrap">${esc(k)}</td><td style="${cell}">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')) : ''
  const lines = e.lines?.length ? table(e.lines.map((l) => `<tr><td style="${left}${l.strong ? ' font-weight: 600' : ''}">${esc(l.what)}</td><td style="${cell} text-align: right; white-space: nowrap${l.strong ? '; font-weight: 600' : ''}">${esc(l.price)}</td></tr>`).join('')) : ''
  const also = e.also ? `<a href="${esc(e.also.url)}" style="color: #111; font-weight: 500; margin-left: 20px">${esc(e.also.label)}</a>` : ''
  const foot = [...e.foot.map(esc), ...(e.footLink ? [`<a href="${esc(e.footLink.url)}" style="color: inherit">${esc(e.footLink.label)}</a>`] : [])].join('<br>')
  return `<!doctype html><html lang="en"><body style="margin: 0; background: #f4f4f6; color: #111; font-family: Inter, -apple-system, 'Segoe UI', sans-serif; font-size: 15px; line-height: 23px"><div style="padding: 28px 12px 32px"><div style="max-width: 476px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 30px 32px 26px"><h1 style="font-size: 22px; line-height: 29px; font-weight: 600; margin: 0">${esc(e.title)}</h1>${e.paragraphs.map((p) => `<p style="margin: 12px 0 0">${esc(p)}</p>`).join('')}${facts}${lines}<div style="margin-top: 24px"><a href="${esc(e.button.url)}" style="display: inline-block; padding: 12px 24px; background: #000; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 500">${esc(e.button.label)}</a>${also}</div></div>${foot ? `<p style="max-width: 476px; margin: 18px auto 0; padding: 0 32px; font-size: 13px; line-height: 19px; color: #6b6b70">${foot}</p>` : ''}</div></body></html>`
}

/** The email as plain text. Pure. */
export function emailText(e: OwnerEmail): string {
  return [
    e.title,
    ...e.paragraphs,
    ...(e.facts?.length ? [e.facts.map(([k, v]) => `${k}: ${v}`).join('\n')] : []),
    ...(e.lines?.length ? [e.lines.map((l) => `${l.what}: ${l.price}`).join('\n')] : []),
    `${e.button.label}: ${e.button.url}`,
    ...(e.also ? [`${e.also.label}: ${e.also.url}`] : []),
    ...(e.foot.length ? [e.foot.join('\n')] : []),
    ...(e.footLink ? [`${e.footLink.label}: ${e.footLink.url}`] : []),
  ].join('\n\n')
}

/** Every owner email about one booking shares this, from either side. Pure. */
export const threadId = (reference: string, host: string): string => `<booking.${reference}@${host.replace(/^www\./, '')}>`

/** Where the owner is emailed: the address they chose, else the one they sign in with. */
export async function ownerAddress(db: SupabaseClient, c: Pick<Connection, 'owner_email' | 'owner_user_id'>): Promise<string | null> {
  if (c.owner_email) return c.owner_email
  const { data, error } = await db.auth.admin.getUserById(c.owner_user_id)
  if (error) throw new Error(`the owner's address could not be read: ${error.message}`)
  return data.user?.email ?? null
}

interface Owed {
  id: string
  website_booking_id: string | null
  kind: OwnerEmailKind
  once_key: string
  detail: Record<string, unknown>
  attempts: number
  created_at: string
  claimed_at: string | null
}

export interface OwnerEmailDeps {
  now?: () => number
  send?: typeof sendEmail
  addressOf?: (c: Connection) => Promise<string | null>
}

/** The bookings of a reference list whose email the website sends itself. */
export interface Settled {
  /** References the website still waits on: it took them for unanswered, and emailed the owner about them. */
  waiting: ReadonlySet<string>
}

/**
 * Send what the owner is owed. `settled`: what a check just said; without one
 * (the website isn't answering) a booking's email waits its ten minutes.
 */
export async function sendOwnerEmails(db: SupabaseClient, c: Connection, settled: Settled | null, deps: OwnerEmailDeps = {}): Promise<number> {
  const now = (deps.now ?? Date.now)()
  const { data, error } = await db.from('website_owner_email').select('id, website_booking_id, kind, once_key, detail, attempts, created_at, claimed_at').eq('connection_id', c.id).is('sent_at', null).lt('attempts', TRIES).order('created_at').limit(50)
  if (error) throw new Error(`website_owner_email read failed: ${error.message}`)
  let sent = 0
  let to: string | null | undefined
  for (const owed of (data as Owed[] | null) ?? []) {
    const about = owed.kind === 'booked' || owed.kind === 'moved' || owed.kind === 'cancelled'
    const row = owed.website_booking_id ? await rowOf(db, owed.website_booking_id) : null
    // Off, or the website thought itself unheard and emailed the owner already. A request still needs its answer.
    if (about && (!c.email_owner || (settled?.waiting.has(row?.reference ?? '') && owed.detail.ask !== true))) {
      await db.from('website_owner_email').delete().eq('id', owed.id).is('sent_at', null)
      continue
    }
    if (about && !settled && now - Date.parse(owed.created_at) < SETTLE_MS) continue
    if (owed.claimed_at && now - Date.parse(owed.claimed_at) < CLAIM_MS) continue

    let claim = db.from('website_owner_email').update({ claimed_at: new Date(now).toISOString(), attempts: owed.attempts + 1 }).eq('id', owed.id).is('sent_at', null)
    claim = owed.claimed_at ? claim.eq('claimed_at', owed.claimed_at) : claim.is('claimed_at', null)
    const claimed = await claim.select('id')
    if (claimed.error) throw new Error(`website_owner_email claim failed: ${claimed.error.message}`)
    if (!((claimed.data as unknown[] | null) ?? []).length) continue
    try {
      to = to === undefined ? await (deps.addressOf ?? ((x) => ownerAddress(db, x)))(c) : to
      if (!to) throw new Error('the owner has no address')
      const email = await compose(db, c, owed, row)
      if (!email) {
        await db.from('website_owner_email').delete().eq('id', owed.id)
        continue
      }
      const detail = row?.detail as BookingDetail | undefined
      const thread = row ? threadId(row.reference, c.host) : null
      const out = await (deps.send ?? sendEmail)(
        {
          to,
          subject: email.subject,
          html: emailHtml(email),
          text: emailText(email),
          ...(about && detail?.email ? { replyTo: detail.email } : {}),
          ...(thread ? { headers: { References: thread, 'In-Reply-To': thread } } : {}),
        },
        { idempotencyKey: owed.once_key },
      )
      if (out.error) throw new Error(out.error.message)
      await db.from('website_owner_email').update({ sent_at: new Date(now).toISOString() }).eq('id', owed.id)
      sent++
    } catch (err) {
      console.error(`[website-booking] an email to the owner didn't go: ${err instanceof Error ? err.message : String(err)}`)
      await db.from('website_owner_email').update({ claimed_at: null }).eq('id', owed.id).is('sent_at', null)
    }
  }
  return sent
}

async function rowOf(db: SupabaseClient, id: string): Promise<SiteBooking | null> {
  const { data, error } = await db.from('website_booking').select('id, reference, contact_id, came_by, detail').eq('id', id).maybeSingle<SiteBooking>()
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  return data
}

async function compose(db: SupabaseClient, c: Connection, owed: Owed, row: SiteBooking | null): Promise<OwnerEmail | null> {
  const setup = await bookingSetup(db, { workspaceId: c.workspace_id, ownerUserId: c.owner_user_id })
  const host = c.host.replace(/^www\./, '')
  const d = owed.detail as Record<string, never>
  if (owed.kind === 'down') return downEmail({ host, timeZone: setup.timeZone, thing: shortKind(setup.rules.bookingKind) }, d.since)
  if (owed.kind === 'back') return backEmail(setup, d as unknown as Parameters<typeof backEmail>[1])
  if (!row) return null
  const about: About = { kind: setup.rules.bookingKind, timeZone: setup.timeZone, host, row, detail: row.detail as BookingDetail }
  if (owed.kind === 'clash') return clashEmail(about, d as unknown as Parameters<typeof clashEmail>[1])
  const { data } = await db.from('website_owner_email').select('detail').eq('website_booking_id', row.id).eq('kind', 'booked').order('created_at').limit(1).maybeSingle<{ detail: { start?: string } }>()
  return bookingEmail(about, { kind: owed.kind, first: data?.detail.start ?? d.from ?? d.start, start: d.start, end: d.end, from: d.from, ask: owed.detail.ask === true })
}

/**
 * A visitor's form post, handed over by the site's host (POST /api/sites/form)
 * with the host's key. However often one post is handed over it is one quote
 * request, one lead and one text to the owner: the post's id is claimed in
 * customer_site_request, the quote is stored once per id, and the text is
 * claimed before it goes. What the visitor wrote is an outsider's words: the
 * text to the owner is stripped of links, and any agent reads it fenced.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { textPerson } from '@/lib/chat/text-turn-server'
import { parseQuoteForm } from '@/lib/customers/intake'
import { receiveQuote, supabaseReceiveQuoteDeps } from '@/lib/customers/receive'
import type { CustomerQuote } from '@/lib/customers/types'
import { getLink } from '@/lib/booking-links/store'
import { slotLabel } from '@/lib/time-offers/words'
import { inngest } from '@/lib/inngest/client'
import { LEAD_REPLY_EVENT } from '@/lib/inngest/lead-functions'
import { tellDueLeads, withinLeadHours } from '@/lib/leads/notify'
import { readLeadSettings, recordLeadContact } from '@/lib/leads/store'
import { z } from 'zod'
import { getSiteById, withOwner } from './store'
import type { CustomerSite } from './types'

export const FormPostSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  siteId: z.string().uuid(),
  sentAt: z.string().datetime(),
  tries: z.number().int().min(0).max(100_000),
  fields: z.object({ name: z.string().min(1).max(120), contact: z.string().min(3).max(200), message: z.string().min(1).max(2000), date: z.string().max(60).optional() }),
  ask: z.object({ what: z.string().uuid().nullable(), at: z.string().datetime().nullable() }).optional(),
})
export type FormPostIn = z.infer<typeof FormPostSchema>

/** Posts one site takes in an hour; the host keeps the rest and hands them over later. */
export const SITE_FORM_HOURLY_CAP = 30
/** A text about a post older than this helps nobody: the lead is on the page. */
const TEXT_MAX_AGE_MS = 7 * 86_400_000

export interface FormDeps {
  text?: typeof textPerson
  quoteDeps?: typeof supabaseReceiveQuoteDeps
  tell?: typeof tellDueLeads
  reply?: (leadId: string) => Promise<unknown>
  timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>
  now?: () => Date
}

/** "555-0142 or jon@example.com" → its phone and its email. Pure. */
export function splitContact(contact: string): { phone?: string; email?: string } {
  const email = contact.match(/[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[a-z]{2,}/i)?.[0]
  const phone = contact.replace(email ?? '', '').match(/\+?\(?\d[\d\s().-]{5,}\d/)?.[0]
  return { ...(phone ? { phone } : {}), ...(email ? { email } : {}) }
}

/** A request for a time, as the owner reads it: "Wants to book: Wedding talk, Wed, Jan 6, 11:00 AM. Any morning works". */
async function askedWords(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>, ask: { what: string | null; at: string | null }, words: string): Promise<string> {
  const link = ask.what ? await getLink(db, ask.what, site.workspaceId) : null
  // Only the owner's own thing: an id from elsewhere names nothing.
  const title = link?.ownerUserId === site.ownerUserId ? link.title : null
  const zone = ask.at ? (link?.timeZone ?? (await readMemberTimeZone(db, { workspaceId: site.workspaceId, userId: site.ownerUserId })).timeZone) : null
  const what = [title, ask.at && zone ? slotLabel(ask.at, zone) : null].filter(Boolean).join(', ')
  return `${what ? `Wants to book: ${what}. ` : 'Wants to book a time. '}${words}`.trim().slice(0, 2000)
}

export type FormOutcome = 'new' | 'again' | 'refused' | 'busy'

export async function receiveSiteForm(db: SupabaseClient, post: FormPostIn, deps: FormDeps = {}): Promise<FormOutcome> {
  const now = deps.now?.() ?? new Date()
  const found = await getSiteById(db, post.siteId)
  // A site that is gone or that we took down takes nothing more.
  if (!found || found.status === 'taken_down') return 'refused'
  const site = await withOwner(db, found)
  const contact = splitContact(post.fields.contact)
  const message = post.ask ? await askedWords(db, site, post.ask, post.fields.message) : post.fields.message
  const parsed = parseQuoteForm({ name: post.fields.name, ...contact, message, ...(post.fields.date ? { date: post.fields.date } : {}), submission_id: `site-${post.id}` })
  // Neither a number we can dial nor an email: nobody could answer. The host asks for one before it sends (./hosting/serve.ts), so its visitor reads "try again".
  if (!parsed.ok) return 'refused'
  const { data: have, error: readError } = await db.from('customer_site_request').select('id, quote_id').eq('site_id', site.id).eq('post_id', post.id).maybeSingle<{ id: string; quote_id: string | null }>()
  if (readError) throw new Error(`form post read failed: ${readError.message}`)
  if (have?.quote_id) return 'again'
  if (!have) {
    const { count, error } = await db.from('customer_site_request').select('id', { count: 'exact', head: true }).eq('site_id', site.id).gte('received_at', new Date(now.getTime() - 3_600_000).toISOString())
    if (error) throw new Error(`form posts count failed: ${error.message}`)
    if ((count ?? 0) >= SITE_FORM_HOURLY_CAP) return 'busy'
  }
  // A host's clock ahead of ours never makes a lead from the future.
  const at = new Date(Math.min(Date.parse(post.sentAt), now.getTime())).toISOString()
  let rowId = have?.id
  if (!rowId) {
    const { data, error } = await db.from('customer_site_request').insert({ site_id: site.id, workspace_id: site.workspaceId, post_id: post.id, sent_at: at, late: post.tries > 0 }).select('id').single<{ id: string }>()
    if (error?.code === '23505') return 'busy' // The same post, being taken right now: the host asks again.
    if (error || !data) throw new Error(`form post not saved: ${error?.message ?? 'no row'}`)
    rowId = data.id
  }
  let leadId: string | null = null
  const makeLead = async (quote: CustomerQuote): Promise<boolean> => {
    // Their contact wasn't saved: no lead yet. The host asks again below, and nothing says "it's in Leads" before it is.
    if (!quote.contactId) return true
    const { lead, outcome } = await recordLeadContact(db, { workspaceId: site.workspaceId, contactId: quote.contactId, userId: site.ownerUserId, source: 'form', request: requestLine(quote), at, messageId: `site-${post.id}`, offMail: true })
    leadId = lead.id
    if (outcome === 'new' || outcome === 'reopened') await (deps.tell ?? tellDueLeads)(db, [lead])
    return true
  }
  const base = (deps.quoteDeps ?? supabaseReceiveQuoteDeps)(db)
  // This page's owner is told by the one text below, never also by the inbox event.
  const received = await receiveQuote({ workspaceId: site.workspaceId, ownerUserId: site.ownerUserId }, parsed.quote, { ...base, takeLead: ({ quote }) => makeLead(quote) })
  if (!received.ok) throw new Error(received.error)
  const contactId = received.quote.contactId ?? received.contactId
  if (!contactId) throw new Error('the contact was not saved')
  if (!received.quote.contactId) {
    // The earlier try kept the request without its contact.
    const { error } = await db.from('customer_quote').update({ contact_id: contactId }).eq('id', received.quote.id).eq('workspace_id', site.workspaceId)
    if (error) throw new Error(`request not linked: ${error.message}`)
  }
  // Stored on an earlier try that stopped before the lead: made now.
  if (!leadId) await makeLead({ ...received.quote, contactId })
  const { error: linkError } = await db.from('customer_site_request').update({ quote_id: received.quote.id, contact_id: contactId }).eq('id', rowId)
  if (linkError) throw new Error(`form post not linked: ${linkError.message}`)
  if (leadId) await (deps.reply ?? ((id: string) => inngest.send({ name: LEAD_REPLY_EVENT, data: { leadIds: [id] } })))(leadId).catch((err: unknown) => console.warn('[sites] reply not asked for:', err instanceof Error ? err.message : err))
  await textAbout(db, site, { id: rowId, sent_at: at }, received.quote, deps)
  return 'new'
}

const requestLine = (quote: Pick<CustomerQuote, 'notes' | 'requestedDates'>) => [quote.notes?.replace(/\s+/g, ' ').trim(), quote.requestedDates[0] ? `For ${quote.requestedDates[0]}` : null].filter(Boolean).join('. ') || null

const LINKISH = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?/gi
/** The one text about a request: who, and what they wrote, short and without links. Pure. */
export function requestText(quote: Pick<CustomerQuote, 'customerName' | 'customerPhone' | 'customerEmail' | 'notes' | 'requestedDates'>): string {
  const clean = (s: string, n: number) => {
    const t = s.replace(LINKISH, '[link]').replace(/\s+/g, ' ').trim()
    return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
  }
  const who = clean(quote.customerName ?? 'Someone', 60)
  const reach = quote.customerPhone ? `, ${quote.customerPhone}` : ''
  const line = requestLine(quote)
  return `New request from your website: ${who}${reach}.${line ? ` “${clean(line, 160)}”` : ''} It’s in Leads. Reply STOP to opt out.`
}

/** Texts the owner once about one request, inside the hours they set for leads. True when it went (or was somebody else's to send). */
async function textAbout(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>, request: { id: string; sent_at: string }, quote: CustomerQuote, deps: FormDeps): Promise<boolean> {
  try {
    const now = deps.now?.() ?? new Date()
    const person = { workspaceId: site.workspaceId, userId: site.ownerUserId }
    const settings = await readLeadSettings(db, site.workspaceId)
    const zone = await (deps.timeZone ?? (async (d, p) => (await readMemberTimeZone(d, p)).timeZone))(db, person)
    // At night it waits for the morning (the cron's pass below).
    if (settings.notify_new && !withinLeadHours(settings, zone, now)) return false
    const { data: claimed, error } = await db.from('customer_site_request').update({ text_claimed_at: now.toISOString() }).eq('id', request.id).is('text_claimed_at', null).select('id')
    if (error) throw new Error(error.message)
    if (!(claimed as unknown[] | null)?.length || !settings.notify_new || now.getTime() - Date.parse(request.sent_at) > TEXT_MAX_AGE_MS) return true
    const sent = await (deps.text ?? textPerson)(db, { userId: site.ownerUserId, workspaceId: site.workspaceId, body: requestText(quote), kind: 'needs_you' })
    if (!sent.sent) console.info('[sites] request not texted:', (sent as { reason?: string }).reason)
    return true
  } catch (err) {
    console.error('[sites] text about a request failed:', err instanceof Error ? err.message : err)
    return false
  }
}

/** The cron's pass: requests that came in outside the owner's hours are texted when those start. */
export async function tellWaitingRequests(db: SupabaseClient, deps: FormDeps = {}): Promise<number> {
  const { getQuote } = await import('@/lib/customers/store')
  const { data, error } = await db
    .from('customer_site_request')
    .select('id, sent_at, site_id, workspace_id, quote_id')
    .is('text_claimed_at', null)
    .not('quote_id', 'is', null)
    .order('received_at')
    .limit(100)
  if (error) throw new Error(error.message)
  let told = 0
  for (const row of (data ?? []) as unknown as Array<{ id: string; sent_at: string; site_id: string; workspace_id: string; quote_id: string }>) {
    const [quote, site] = await Promise.all([getQuote(db, row.workspace_id, row.quote_id), getSiteById(db, row.site_id)])
    const owned = site && (await withOwner(db, site).catch(() => null))
    if (quote && owned && (await textAbout(db, owned, row, quote, deps))) told++
  }
  return told
}

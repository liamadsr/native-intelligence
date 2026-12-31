/**
 * What the Leads page and a lead's own page show, read as the person: their
 * client decides which contacts, and so which leads and deals, they see.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { listPipelines } from '@/lib/crm/deals'
import { dealsOfLeads, leadGroupOf, toLeadDeal } from './deal'
import { getQuote } from '@/lib/customers/store'
import { quoteSummary } from '@/lib/customers/types'
import { leadChannel } from './channel'
import { sameEvidence } from './same'
import { beingWritten, replyOf } from './reply'
import { readLeadSettings } from './store'
import { bookingIsNew, LEAD_COLUMNS, type LeadDetail, type LeadListItem, type LeadRow } from './types'

/** The most leads the page shows, the last to get in touch first. */
export const LEADS_MAX = 500

type ContactBits = { id: string; full_name: string; avatar_url: string | null; next_followup_at: string | null }

export async function listLeads(personDb: SupabaseClient, workspaceId: string): Promise<LeadListItem[]> {
  const { data, error } = await personDb
    .from('lead')
    .select('contact_id, source, later_sources, request, turn, waiting_since, opened_at, last_contact_at, booked_for, booked_what, booked_at, contact:contact_id!inner(id, full_name, avatar_url, next_followup_at)')
    .eq('workspace_id', workspaceId)
    .order('last_contact_at', { ascending: false })
    .limit(LEADS_MAX)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as Array<Pick<LeadRow, 'contact_id' | 'source' | 'request' | 'later_sources' | 'turn' | 'waiting_since' | 'opened_at' | 'last_contact_at' | 'booked_for' | 'booked_what' | 'booked_at'> & { contact: ContactBits }>
  const { deals } = await dealsOfLeads(personDb, workspaceId, rows)
  return rows.map((r) => {
    const deal = deals.get(r.contact_id) ?? null
    const group = leadGroupOf(r.turn, deal, r.booked_for)
    return {
      id: r.contact_id,
      full_name: r.contact.full_name,
      avatar_url: r.contact.avatar_url,
      source: r.source,
      later_sources: r.later_sources ?? [],
      request: group === 'booked' ? r.booked_what ?? r.request : r.request,
      group,
      waiting_since: r.waiting_since,
      next_followup_at: r.contact.next_followup_at,
      last_contact_at: r.last_contact_at,
      stage: deal?.stage ?? null,
      booked_for: r.booked_for,
      booked_at: r.booked_at,
    }
  })
}

/** How many people wait for an answer: the number beside Leads in the sidebar. */
export async function countWaiting(personDb: SupabaseClient, workspaceId: string): Promise<number> {
  const { data, error } = await personDb.from('lead').select('contact_id, opened_at, booked_for').eq('workspace_id', workspaceId).eq('turn', 'yours').limit(LEADS_MAX)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as Array<{ contact_id: string; opened_at: string; booked_for: string | null }>
  if (!rows.length) return 0
  const { deals } = await dealsOfLeads(personDb, workspaceId, rows)
  return rows.filter((r) => leadGroupOf('yours', deals.get(r.contact_id) ?? null, r.booked_for) === 'yours').length
}

/** A contact's lead, or null when they never got in touch. */
export async function readLead(personDb: SupabaseClient, workspaceId: string, contactId: string, userId: string): Promise<LeadDetail | null> {
  const { data, error } = await personDb.from('lead').select(LEAD_COLUMNS).eq('workspace_id', workspaceId).eq('contact_id', contactId).maybeSingle()
  if (error) throw new Error(error.message)
  const lead = data as unknown as LeadRow | null
  if (!lead) return null
  const [{ deals, pipelines }, { data: contact }, settings] = await Promise.all([
    dealsOfLeads(personDb, workspaceId, [lead]),
    personDb.from('contact').select('full_name, email, phone').eq('id', contactId).maybeSingle(),
    readLeadSettings(personDb, workspaceId),
  ])
  const deal = deals.get(contactId) ?? null
  const group = leadGroupOf(lead.turn, deal, lead.booked_for)
  const me = contact as { full_name: string; email: string | null; phone: string | null } | null
  const [quote, other] = await Promise.all([
    lead.quote_id ? getQuote(personDb, workspaceId, lead.quote_id).catch(() => null) : null,
    lead.maybe_same_as ? personDb.from('contact').select('id, full_name, email, phone').eq('id', lead.maybe_same_as).is('merged_into_contact_id', null).maybeSingle().then((r) => r.data as (NonNullable<typeof me> & { id: string }) | null) : null,
  ])
  const reply = group === 'yours' ? await replyOf(personDb, lead, userId, { phone: me?.phone ?? null }) : null
  const pipeline = pipelines.find((p) => p.id === deal?.pipeline_id) ?? pipelines.find((p) => p.is_default) ?? pipelines[0] ?? (await listPipelines(personDb, workspaceId))[0]
  return {
    source: lead.source,
    later_sources: lead.later_sources ?? [],
    request: lead.request,
    group,
    waiting_since: lead.waiting_since,
    last_contact_at: lead.last_contact_at,
    last_source: lead.last_source ?? lead.later_sources?.at(-1) ?? lead.source,
    answered_at: lead.answered_at,
    phone: lead.reach_phone ?? me?.phone ?? null,
    writing: group === 'yours' && !reply && beingWritten(lead),
    failed: reply ? lead.reply_failed : null,
    can_text: lead.can_text,
    can_text_note: lead.can_text_note,
    mine: lead.user_id === userId,
    reply,
    can_email: lead.user_id === userId && leadChannel(lead) !== 'call',
    booking: lead.booked_for && (group === 'booked' || group === 'yours') ? { at: lead.booked_for, what: lead.booked_what, new: bookingIsNew(lead.booked_at) } : null,
    quote: quote ? quoteSummary(quote) : null,
    maybe_same_as: other && me ? { id: other.id, name: other.full_name, evidence: sameEvidence(me, other) } : null,
    deal: deal ? toLeadDeal(deal) : null,
    stages: (pipeline?.stages ?? []).map((s) => ({ name: s.name, kind: s.kind })),
    nudge_minutes: settings.nudge_minutes,
  }
}

/**
 * The one front door: someone got in touch, whichever way they did. Every way
 * in that names a person (a website's form or booking, read from the mail the
 * site sends; a form or quote sent here; a text; a booking link) ends here:
 *
 *   • who they are: the contact with that address or number, or a new one,
 *     which only `userId` sees until they share it. Someone new with a name
 *     that is already in the contacts stays apart, and the lead's page asks
 *     whether it is the same person;
 *   • their one lead: made, or the open one it belongs to. A request is your
 *     turn; a finished booking has nothing to answer and its deal is Won.
 *
 * What a stranger typed (an address, a number) is kept on the lead for the
 * reply and never written onto a contact that was already there.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createDeal, listPipelines, updateDeal } from '@/lib/crm/deals'
import { inngest } from '@/lib/inngest/client'
import { contactByEmail, contactByPhone } from './people'
import { dealsOfLeads, leadGroupOf } from './deal'
import { formatLeadPhone } from './phone'
import { clearLeadBooking, leadOfContact, readLeadSettings, recordLeadBooking, recordLeadContact, type LeadContact } from './store'
import type { LeadRow, LeadSource } from './types'

/** Sent once a lead is made or its turn comes back, outside a mail pass (src/lib/inngest/lead-functions.ts). */
export const LEAD_ARRIVED_EVENT = 'leads/arrived'

export interface Arrival {
  workspaceId: string
  /** Whose lead it is: the mailbox's person, the form's maker, the number's owner. */
  userId: string
  source: LeadSource
  at: string
  /** `made`: the caller made this contact for this arrival. */
  person: { contactId?: string | null; made?: boolean; name: string | null; email: string | null; phone: string | null }
  request?: string | null
  messageId?: string | null
  reach?: LeadContact['reach']
  guestId?: string | null
  quoteId?: string | null
  /** A finished booking. `noDeal`: a test, which leaves the pipeline alone. */
  booked?: { for: string; what: string | null; value?: number | null; noDeal?: boolean } | null
  /** The person already knows of it: no notice, no text. */
  told?: boolean
  /** Nothing is made for someone who has no open lead (a text from a customer you already serve). */
  onlyIfOpen?: boolean
}

export interface TakenLead {
  lead: LeadRow
  outcome: 'new' | 'reopened' | 'again' | 'seen'
}

export interface DoorDeps {
  dealsOf?: typeof dealsOfLeads
  win?: typeof winDeal
}

const letters = (name: string) => name.normalize('NFKD').replace(/[^\p{L}\s]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** A live contact with exactly this full name that `userId` may see: the one to ask about. A first name alone is nobody. */
async function sameName(db: SupabaseClient, workspaceId: string, name: string, userId: string, not: string): Promise<string | null> {
  const wanted = letters(name)
  if (!wanted.includes(' ')) return null
  const { data, error } = await db
    .from('contact')
    .select('id, full_name')
    .eq('workspace_id', workspaceId)
    .is('merged_into_contact_id', null)
    .ilike('full_name', name.trim().replace(/[%_\\]/g, ''))
    .neq('id', not)
    .limit(5)
  if (error) throw new Error(error.message)
  for (const c of (data ?? []) as Array<{ id: string; full_name: string }>) {
    if (letters(c.full_name) !== wanted) continue
    const { data: visible } = await db.rpc('contact_visible_to', { p_contact_id: c.id, p_user_id: userId })
    if (visible === true) return c.id
  }
  return null
}

/** The person: found by address or number, or made. */
async function personOf(db: SupabaseClient, a: Arrival): Promise<{ id: string; made: boolean } | null> {
  const { name, email, phone } = a.person
  if (a.person.contactId) {
    // One another member keeps private is not this person's to have on their list.
    const { data: visible, error } = await db.rpc('contact_visible_to', { p_contact_id: a.person.contactId, p_user_id: a.userId })
    if (error) throw new Error(error.message)
    if (visible === true) return { id: a.person.contactId, made: a.person.made === true }
  }
  const have = (email ? await contactByEmail(db, a.workspaceId, email, a.userId) : null) ?? (phone ? await contactByPhone(db, a.workspaceId, phone, a.userId) : null)
  if (have) return { id: have.id, made: false }
  if (email) {
    // The address they typed before is on their lead, when the contact can't carry it (below).
    const { data: typed, error } = await db.from('lead').select('contact_id').eq('workspace_id', a.workspaceId).eq('user_id', a.userId).eq('reach_email', email).order('last_contact_at', { ascending: false }).limit(1)
    if (error) throw new Error(error.message)
    const known = (typed as Array<{ contact_id: string }> | null)?.[0]
    if (known) return { id: known.contact_id, made: false }
  }
  if (a.onlyIfOpen || (!email && !phone)) return null
  const { data: member } = await db.from('member').select('id').eq('workspace_id', a.workspaceId).eq('user_id', a.userId).maybeSingle()
  const parts = name?.split(' ') ?? []
  const make = (address: string | null) => db
    .from('contact')
    .insert({
      workspace_id: a.workspaceId,
      created_by_member_id: (member as { id: string } | null)?.id ?? null,
      visibility: 'private',
      full_name: name ?? (phone ? formatLeadPhone(phone) : email!),
      first_name: parts[0] ?? null,
      last_name: parts.slice(1).join(' ') || null,
      email: address,
      phone,
      relationship_type: 'lead',
      source: 'manual',
      metadata: { from: `lead_${a.source}` },
    })
    .select('id')
    .single()
  const { data, error } = await make(email)
  if (!error) return { id: (data as { id: string }).id, made: true }
  // Made a moment ago by the same person's other message.
  const again = (email ? await contactByEmail(db, a.workspaceId, email, a.userId) : null) ?? (phone ? await contactByPhone(db, a.workspaceId, phone, a.userId) : null)
  if (again) return { id: again.id, made: false }
  if (error.code === '23505' && email) {
    // A contact this person can't see has the address: theirs goes without it, and the lead keeps it for the reply.
    const { data: bare, error: failed } = await make(null)
    if (failed) throw new Error(failed.message)
    return { id: (bare as { id: string }).id, made: true }
  }
  throw new Error(error.message)
}

/** A booking's deal is Won: the open one moves there, or a new one is made. Best effort: the booking stands without it. */
export async function winDeal(db: SupabaseClient, lead: Pick<LeadRow, 'workspace_id' | 'contact_id' | 'user_id' | 'opened_at'>, booked: { what: string | null; value?: number | null }, reason: string): Promise<void> {
  const { deals, pipelines: read } = await dealsOfLeads(db, lead.workspace_id, [lead], { viewer: lead.user_id })
  const deal = deals.get(lead.contact_id)
  if (deal?.status === 'won') return
  const pipelines = read.length ? read : await listPipelines(db, lead.workspace_id, { viewer: lead.user_id })
  const pipeline = pipelines.find((p) => p.id === deal?.pipeline_id) ?? pipelines.find((p) => p.is_default) ?? pipelines[0]
  const won = pipeline?.stages.find((s) => s.kind === 'won')
  if (!won) return
  const actor = { userId: lead.user_id, source: 'agent' as const, reason }
  const value = booked.value != null ? { value: booked.value } : {}
  if (deal?.status === 'open') {
    const moved = await updateDeal(db, lead.workspace_id, deal.id, { stage: won.name, ...(deal.value ? {} : value) }, actor, { viewer: lead.user_id, pipelines })
    if (!moved.ok) console.error('[leads] the booked deal was not moved:', moved.error)
    return
  }
  const { data: contact } = await db.from('contact').select('full_name').eq('id', lead.contact_id).maybeSingle()
  const made = await createDeal(
    db,
    lead.workspace_id,
    { name: (contact as { full_name: string } | null)?.full_name ?? 'Booking', pipeline: pipeline.id, stage: won.name, contact_ids: [lead.contact_id], ...value },
    actor,
    { viewer: lead.user_id, pipelines },
  )
  if (!made.ok) console.error('[leads] the booked deal was not made:', made.error)
}

/** A finished booking's line on the person's timeline, in our words. */
async function logWayIn(db: SupabaseClient, a: Arrival, contactId: string): Promise<void> {
  const title = a.booked ? (a.source === 'phone' ? 'Booked on a call' : 'Booked on your website') : a.quoteId ? 'Quote from your website form' : a.source === 'form' ? 'Website form' : a.source === 'text' ? 'Text to your business number' : null
  if (!title) return
  const { error } = await db.from('contact_interaction').insert({ workspace_id: a.workspaceId, contact_id: contactId, interaction_type: 'note_added', title, occurred_at: a.at, metadata: { kind: `lead_${a.source}` } })
  if (error) return console.error('[leads] a way in was not logged:', error.message)
  await db.rpc('update_contact_interaction_stats', { p_contact_id: contactId, p_occurred_at: a.at })
}

/** Takes one arrival (see the header). Null when there is nobody to put on the list. */
export async function takeArrival(db: SupabaseClient, a: Arrival, deps: DoorDeps = {}): Promise<TakenLead | null> {
  const person = await personOf(db, a)
  if (!person) return null
  const before = person.made ? null : await leadOfContact(db, person.id)
  const deal = before ? (await (deps.dealsOf ?? dealsOfLeads)(db, a.workspaceId, [before], { viewer: a.userId })).deals.get(person.id) ?? null : null
  const closed = !!before && leadGroupOf(before.turn, deal, before.booked_for) === 'closed'
  if (a.onlyIfOpen && (!before || closed)) return null
  const maybeSameAs = person.made && a.person.name ? await sameName(db, a.workspaceId, a.person.name, a.userId, person.id) : null
  // What they typed goes on the lead: it is where the reply goes, whatever the contact has.
  const reach = { ...a.reach, email: a.reach?.email ?? a.person.email, phone: a.reach?.phone ?? a.person.phone }
  const base = { workspaceId: a.workspaceId, contactId: person.id, userId: a.userId, source: a.source, at: a.at, messageId: a.messageId, reach, maybeSameAs, reopen: closed }
  await db.from('contact').update({ relationship_type: 'lead' }).eq('id', person.id).eq('relationship_type', 'contact')

  if (a.booked) {
    const taken = await recordLeadBooking(db, { ...base, bookedFor: a.booked.for, what: a.booked.what, told: a.told })
    if (taken.outcome !== 'seen') {
      await logWayIn(db, a, person.id)
      if (!a.booked.noDeal) await (deps.win ?? winDeal)(db, taken.lead, a.booked, a.source === 'phone' ? 'They booked on a call' : 'They booked on your website').catch((err) => console.error('[leads] the booked deal:', err instanceof Error ? err.message : err))
    }
    return taken
  }
  const taken = await recordLeadContact(db, { ...base, request: a.request, guestId: a.guestId, quoteId: a.quoteId, offMail: true })
  if (taken.outcome !== 'seen') await logWayIn(db, a, person.id)
  return taken
}

/**
 * A booking called off by the customer: it leaves Booked, and its deal, Won by
 * the booking, is Lost. Null when no such booking is on the list.
 */
export async function cancelLeadBooking(db: SupabaseClient, args: { workspaceId: string; userId: string; email: string | null; phone: string | null; contactId?: string | null; at: string; messageId?: string | null; /** Its time: another booking of theirs stays. */ bookedFor?: string | null; /** A meeting won no deal, so it loses none. */ noDeal?: boolean }): Promise<LeadRow | null> {
  const contact = args.contactId
    ? { id: args.contactId }
    : ((args.email ? await contactByEmail(db, args.workspaceId, args.email, args.userId) : null) ?? (args.phone ? await contactByPhone(db, args.workspaceId, args.phone, args.userId) : null))
  if (!contact) return null
  const lead = await clearLeadBooking(db, contact.id, args.at, args.messageId, args.bookedFor)
  if (!lead || args.noDeal) return lead
  const { deals, pipelines } = await dealsOfLeads(db, args.workspaceId, [lead], { viewer: lead.user_id })
  const deal = deals.get(contact.id)
  const lost = pipelines.find((p) => p.id === deal?.pipeline_id)?.stages.find((s) => s.kind === 'lost')
  if (deal && deal.status === 'won' && lost) {
    await updateDeal(db, args.workspaceId, deal.id, { stage: lost.name }, { userId: lead.user_id, source: 'agent', reason: 'They cancelled the booking' }, { viewer: lead.user_id, pipelines })
  }
  return lead
}

/** Tells the person and writes the reply, off the caller's path. */
export async function leadsArrived(leadIds: readonly string[]): Promise<void> {
  if (leadIds.length) await inngest.send({ name: LEAD_ARRIVED_EVENT, data: { leadIds: [...new Set(leadIds)] } })
}

/**
 * A text's arrival, told apart from a failure: `none` is nobody for the list
 * (its answer goes out as before), and `failed` still holds the answer, since
 * nobody can say it needs no yes.
 */
export async function doorAnswer(db: SupabaseClient, a: Arrival, deps: DoorDeps & { arrived?: typeof leadsArrived } = {}): Promise<'taken' | 'none' | 'failed'> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return (await takeAtDoor(db, a, deps)) ? 'taken' : 'none'
    } catch (err) {
      console.error('[leads] a text was not taken:', err instanceof Error ? err.message : err)
    }
  }
  return 'failed'
}

/**
 * One arrival from a public door (a form, a quote, a text, a booking link):
 * its switch in Settings › Leads is read, it is taken, and the person is told.
 * Never throws: what called it has already stored what matters.
 */
export async function arriveAtDoor(db: SupabaseClient, a: Arrival, deps: DoorDeps & { arrived?: typeof leadsArrived } = {}): Promise<TakenLead | null> {
  try {
    return await takeAtDoor(db, a, deps)
  } catch (err) {
    console.error('[leads] an arrival was not taken:', err instanceof Error ? err.message : err)
    return null
  }
}

async function takeAtDoor(db: SupabaseClient, a: Arrival, deps: DoorDeps & { arrived?: typeof leadsArrived }): Promise<TakenLead | null> {
  const settings = await readLeadSettings(db, a.workspaceId)
  // A call's booking is the calls' own to switch, in Settings › Calls.
  const on = a.booked ? a.source === 'phone' || settings.booking : a.source === 'text' ? settings.text : a.source === 'form' ? settings.form : true
  if (!on) return null
  const taken = await takeArrival(db, a, deps)
  if (taken && a.told) {
    const now = new Date().toISOString()
    await db.from('lead').update({ notified_at: now, texted_at: now }).eq('id', taken.lead.id)
    return taken
  }
  // Taken is taken: a notice that can't be queued is the nudge cron's to give.
  if (taken && taken.outcome !== 'seen') await (deps.arrived ?? leadsArrived)([taken.lead.id]).catch((err) => console.error('[leads] a notice was not queued:', err instanceof Error ? err.message : err))
  return taken
}

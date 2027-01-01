/**
 * Telling the person about their leads: one notice when a lead comes in, and
 * one when somebody has waited past the workspace's time (2 hours unless they
 * changed it). Nothing is told outside the hours they set, by their own clock;
 * what came in at night is told in the morning (/api/cron/lead-nudge).
 *
 * Each notice is claimed on the lead's row first (`notified_at`, `nudged_at`),
 * so two passes at once tell it once. A lead whose deal is Won or Lost is
 * never told. Someone who booked is told once, with no clock and no reminder.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { createNotification } from '@/lib/notifications'
import { dealsOfLeads, leadGroupOf } from './deal'
import { withinLeadHours } from './hours'
import { textDueLeads, type TextOwnerDeps } from './text-owner'
import { readLeadSettings } from './store'
import { bookedWhen, LEAD_COLUMNS, LEAD_SOURCE_LABELS, waitedFor, waitedTooLong, type LeadRow, type LeadSettings } from './types'

/** Leads read at a time, and the most pages one pass reads (longest waiting first). */
const NUDGE_PAGE = 500
const NUDGE_PAGES = 20

export { withinLeadHours }

export interface LeadNotifyDeps {
  notify?: typeof createNotification
  timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>
  dealsOf?: typeof dealsOfLeads
  now?: Date
}

const zoneOf = async (db: SupabaseClient, person: { workspaceId: string; userId: string }) => (await readMemberTimeZone(db, person)).timeZone

async function claim(db: SupabaseClient, leadId: string, column: 'notified_at' | 'nudged_at', also: Record<string, string>, now: Date): Promise<boolean> {
  const { data, error } = await db.from('lead').update({ [column]: now.toISOString(), ...also }).eq('id', leadId).is(column, null).select('id')
  if (error) throw new Error(error.message)
  return ((data as unknown[] | null) ?? []).length === 1
}

/**
 * Tells what is due on these leads (all waiting for an answer, or just booked).
 * Returns how many of each notice went out.
 */
export async function tellDueLeads(db: SupabaseClient, leads: readonly LeadRow[], deps: LeadNotifyDeps = {}): Promise<{ new: number; waiting: number }> {
  const now = deps.now ?? new Date()
  const notify = deps.notify ?? createNotification
  const sent = { new: 0, waiting: 0 }
  const byPerson = new Map<string, LeadRow[]>()
  for (const l of leads) {
    if (!l.booked_for && (l.turn !== 'yours' || !l.waiting_since)) continue
    const key = `${l.workspace_id}:${l.user_id}`
    byPerson.set(key, [...(byPerson.get(key) ?? []), l])
  }
  const settingsOf = new Map<string, Promise<LeadSettings>>()
  for (const list of byPerson.values()) {
    const { workspace_id: workspaceId, user_id: userId } = list[0]
    try {
      if (!settingsOf.has(workspaceId)) settingsOf.set(workspaceId, readLeadSettings(db, workspaceId))
      const settings = await settingsOf.get(workspaceId)!
      const due = list
        .map((l) => ({ lead: l, late: !l.nudged_at && waitedTooLong(l.waiting_since, now.getTime(), settings.nudge_minutes), fresh: !l.notified_at }))
        .filter((d) => d.late || d.fresh)
      if (!due.length) continue
      const timeZone = await (deps.timeZone ?? zoneOf)(db, { workspaceId, userId })
      if (!withinLeadHours(settings, timeZone, now)) continue
      const { data: member } = await db.from('member').select('id').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle()
      const recipientId = (member as { id: string } | null)?.id
      const { deals } = await (deps.dealsOf ?? dealsOfLeads)(db, workspaceId, due.map((d) => d.lead), { viewer: userId })
      const { data: contacts } = await db.from('contact').select('id, full_name').in('id', due.map((d) => d.lead.contact_id))
      const names = new Map(((contacts ?? []) as Array<{ id: string; full_name: string }>).map((c) => [c.id, c.full_name]))
      for (const { lead, late } of due) {
        const stamp = now.toISOString()
        // Late already, or closed, or their person has left: the "new lead" notice is spent with it.
        const group = leadGroupOf(lead.turn, deals.get(lead.contact_id) ?? null, lead.booked_for, now.getTime())
        const booked = group === 'booked'
        const closed = group === 'closed'
        const claimed = late ? await claim(db, lead.id, 'nudged_at', { notified_at: stamp }, now) : await claim(db, lead.id, 'notified_at', {}, now)
        if (!claimed || closed || !recipientId) continue
        if (!late && !settings.notify_new) continue
        const name = names.get(lead.contact_id) ?? 'Someone'
        const told = await notify({
          workspaceId,
          recipientId,
          type: late ? 'lead_waiting' : 'lead_new',
          title: late ? `${name} has waited ${waitedFor(lead.waiting_since!, now.getTime())}` : booked ? `${name} booked` : `New lead: ${name}`,
          body: booked ? [bookedWhen(lead.booked_for!, timeZone), lead.booked_what].filter(Boolean).join('. ') : (lead.request ?? LEAD_SOURCE_LABELS[lead.source]),
          targetType: 'contact',
          targetId: lead.contact_id,
          groupKey: `lead:${lead.contact_id}`,
        })
        if (!told) {
          // Not written: the claim goes back, and the next pass tells it.
          await db.from('lead').update(late ? { nudged_at: lead.nudged_at, notified_at: lead.notified_at } : { notified_at: null }).eq('id', lead.id).eq(late ? 'nudged_at' : 'notified_at', stamp)
          continue
        }
        sent[late ? 'waiting' : 'new']++
      }
    } catch (err) {
      // One workspace's failure never stops the others'; an unclaimed lead is told on the next pass.
      console.error('[leads] notices failed for a workspace:', err instanceof Error ? err.message : err)
    }
  }
  return sent
}

/** The cron's pass: every lead still waiting, or just booked, with a notice or a text left to go. */
export async function leadNudgePass(db: SupabaseClient, deps: LeadNotifyDeps & { texts?: TextOwnerDeps } = {}): Promise<{ looked: number; new: number; waiting: number; texted: number }> {
  // Read in pages before anything is claimed: a workspace that turned the reminder off never crowds out the rest.
  const leads: LeadRow[] = []
  for (let page = 0; page < NUDGE_PAGES; page++) {
    const { data, error } = await db
      .from('lead')
      .select(LEAD_COLUMNS)
      .eq('turn', 'yours')
      .or('nudged_at.is.null,notified_at.is.null,texted_at.is.null')
      .order('waiting_since', { ascending: true })
      .order('id', { ascending: true })
      .range(page * NUDGE_PAGE, (page + 1) * NUDGE_PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as unknown as LeadRow[]
    leads.push(...rows)
    if (rows.length < NUDGE_PAGE) break
  }
  const { data: booked, error: bookedError } = await db
    .from('lead')
    .select(LEAD_COLUMNS)
    .eq('turn', 'theirs')
    .gt('booked_for', (deps.now ?? new Date()).toISOString())
    .or('notified_at.is.null,texted_at.is.null')
    .order('last_contact_at', { ascending: true })
    .limit(NUDGE_PAGE)
  if (bookedError) throw new Error(bookedError.message)
  leads.push(...((booked ?? []) as unknown as LeadRow[]))
  const told = await tellDueLeads(db, leads, deps)
  return { looked: leads.length, ...told, texted: await textDueLeads(db, leads, { now: deps.now, timeZone: deps.timeZone, dealsOf: deps.dealsOf, ...deps.texts }) }
}

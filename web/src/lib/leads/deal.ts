/**
 * A lead's deal: the deal its contact is on. An open one wins; else one closed
 * since the lead opened, which is what closes the lead (Won or Lost). A deal
 * closed before the person got in touch again is an earlier job, not this one.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { dealsLinkedToContacts, type Deal, type DealPipeline, type PipelineReadOptions } from '@/lib/crm/deals'
import type { LeadDeal, LeadGroup, LeadTurn } from './types'

export function toLeadDeal(d: Deal): LeadDeal {
  return { id: d.id, pipeline_id: d.pipeline_id, name: d.name, stage: d.stage, status: d.status, value: d.value, currency: d.currency, closed_at: d.closed_at }
}

/** The one deal that stands for the lead, or null. Pure. */
export function pickLeadDeal<T extends Pick<Deal, 'status' | 'closed_at' | 'updated_at'>>(deals: readonly T[], openedAt: string): T | null {
  const newest = (list: T[]) => list.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null
  const open = newest(deals.filter((d) => d.status === 'open'))
  if (open) return open
  const since = Date.parse(openedAt)
  return newest(deals.filter((d) => d.status !== 'open' && (d.closed_at ? Date.parse(d.closed_at) >= since : false)))
}

/**
 * Where a lead sits in the list. Someone who booked sits under Booked until
 * their date has passed, and is your turn again when they write; the rest are
 * closed by their deal, Won or Lost. Pure.
 */
export function leadGroupOf(turn: LeadTurn, deal: Pick<LeadDeal, 'status'> | null, bookedFor: string | null = null, now: number = Date.now()): LeadGroup {
  if (deal?.status === 'lost') return 'closed'
  if (bookedFor) {
    if (turn === 'yours') return 'yours'
    if (Date.parse(bookedFor) > now) return 'booked'
    // The day has gone by: only a deal still open keeps it on the list.
    if (deal?.status !== 'open') return 'closed'
  }
  return deal && deal.status !== 'open' ? 'closed' : turn
}

/** The deal of each lead, by contact. `opts.viewer` fences a service client to one person. */
export async function dealsOfLeads(
  db: SupabaseClient,
  workspaceId: string,
  leads: ReadonlyArray<{ contact_id: string; opened_at: string }>,
  opts: PipelineReadOptions = {},
): Promise<{ deals: Map<string, Deal>; pipelines: DealPipeline[] }> {
  const { byContact, pipelines } = await dealsLinkedToContacts(db, workspaceId, leads.map((l) => l.contact_id), opts)
  const deals = new Map<string, Deal>()
  for (const l of leads) {
    const deal = pickLeadDeal([...(byContact.get(l.contact_id) ?? [])], l.opened_at)
    if (deal) deals.set(l.contact_id, deal)
  }
  return { deals, pipelines }
}

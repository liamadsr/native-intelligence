/**
 * What a yes to a held lead reply does: whether it may still go, and sending it.
 * Raising the ask is ./text-owner.ts.
 *
 * Apart from it on purpose: src/lib/safety/approvals.ts imports this file
 * dynamically, and text-owner.ts imports approvals.ts. With both in one file that
 * loop crashed `next build` (Next 16.1.1, Turbopack: "Dependency tracking is
 * disabled so invalidation is not allowed"). Never import approvals.ts or
 * text-owner.ts here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { replyOf } from './reply'
import { sendLeadReply, type SendLeadDeps } from './send'
import { firstName, LEAD_COLUMNS, type LeadRow } from './types'

export const SEND_LEAD_REPLY_TOOL = 'send_lead_reply'

const leadById = async (db: SupabaseClient, leadId: string): Promise<LeadRow | null> => {
  const { data, error } = await db.from('lead').select(LEAD_COLUMNS).eq('id', leadId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as LeadRow | null) ?? null
}

/** Whether the held reply is still this person's to send (approvals.ts approvalCeilingPermits). */
export async function leadReplyPermits(db: SupabaseClient, row: { workspace_id: string; user_id: string; tool: string; context?: { leadReply?: { leadId?: unknown } } | null }): Promise<boolean> {
  const leadId = row.context?.leadReply?.leadId
  if (row.tool !== SEND_LEAD_REPLY_TOOL || typeof leadId !== 'string') return false
  const lead = await leadById(db, leadId)
  return !!lead && lead.workspace_id === row.workspace_id && lead.user_id === row.user_id
}

/** The person said yes: the words they were shown go out, or nothing does. */
export async function sendApprovedLeadReply(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; leadId: string; lastContactAt: string; text: string; /** Where they were told it goes. */ to: string | null },
  deps: SendLeadDeps & { timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>; now?: Date } = {},
): Promise<Record<string, unknown>> {
  const no = (error: string) => ({ success: false, error, said: `${error} Nothing was sent.` })
  const lead = await leadById(db, args.leadId)
  if (!lead || lead.workspace_id !== args.workspaceId || lead.user_id !== args.userId) return no('That lead is gone.')
  const { data } = await db.from('contact').select('full_name, phone').eq('id', lead.contact_id).maybeSingle()
  const contact = data as { full_name: string; phone: string | null } | null
  const first = firstName(contact?.full_name ?? 'them')
  if (lead.turn !== 'yours') return no(`${first} already has an answer.`)
  if (Date.parse(lead.last_contact_at) !== Date.parse(args.lastContactAt)) return no(`${first} wrote again after I texted you. Open the lead to read it and answer.`)
  const reply = await replyOf(db, lead, args.userId, { phone: contact?.phone ?? null })
  if (!reply || reply.kind === 'copy' || reply.text.trim() !== args.text || reply.to !== args.to) return no('The reply has changed since I texted you. Open the lead to read it.')
  const sent = await sendLeadReply(db, lead, args.userId, { draftId: reply.draft_id, text: args.text }, deps)
  if (!sent.ok) return { success: false, error: sent.error, said: `${sent.error.replace(/\.$/, '')}. ${first} is still waiting on Leads.` }
  const zone = await (deps.timeZone ?? (async (d, who) => (await readMemberTimeZone(d, who)).timeZone))(db, { workspaceId: args.workspaceId, userId: args.userId })
  const at = (deps.now ?? new Date()).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
  return { success: true, said: `Sent to ${first} at ${at}. I’ll text you when they answer.` }
}

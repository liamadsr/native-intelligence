/** Made-up people and numbers for the Leads tests. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { memoryDb } from '@/test/memory-db'
import type { EmailMessageForAI, EmailThreadForAI } from '@/lib/email/email-read-service'
import type { LeadRow } from '../types'

export const WS = 'ws-1'
export const ANA = 'user-ana'
export const T0 = '2026-12-28T15:00:00.000Z'
export const later = (minutes: number, from = T0) => new Date(Date.parse(from) + minutes * 60_000).toISOString()

export type Tables = Record<string, Array<Record<string, unknown>>>

export function leadsDb(tables: Tables = {}): { db: SupabaseClient; tables: Tables } {
  const all: Tables = {
    workspace: [{ id: WS, settings: {} }],
    member: [{ id: 'member-ana', workspace_id: WS, user_id: ANA, display_name: 'Ana Ortiz' }],
    lead: [],
    contact: [],
    contact_interaction: [],
    email_thread_index: [],
    email_draft: [],
    lead_workspace: [],
    user_presence: [],
    agent_guest: [],
    ...tables,
  }
  const db = memoryDb(all, { lead: (a, b) => a.contact_id === b.contact_id })
  return { db: Object.assign(db, { rpc: async (name: string, args: { p_contact_id?: string }) => ({ data: name === 'contact_visible_to' ? all.contact.find((c) => c.id === args.p_contact_id)?.hidden !== true : null, error: null }) }) as unknown as SupabaseClient, tables: all }
}

export const contact = (over: Record<string, unknown> = {}) => ({
  id: 'c-dana', workspace_id: WS, full_name: 'Dana Whitlock', email: null, secondary_emails: null, phone: null, relationship_type: 'contact', merged_into_contact_id: null, next_followup_at: null, created_at: T0, ...over,
})

export const lead = (over: Partial<LeadRow> = {}): LeadRow & Record<string, unknown> => ({
  id: 'lead-1', workspace_id: WS, contact_id: 'c-dana', user_id: ANA, source: 'phone', request: 'Two wool rugs cleaned', turn: 'yours', waiting_since: T0, opened_at: T0, last_contact_at: T0,
  answered_at: null, can_text: null, can_text_note: null, notified_at: null, nudged_at: null, reply_text: null, provider: null, account_id: null, provider_thread_id: null, last_message_id: null, sending_at: null, send_ref: null, created_at: T0,
  later_sources: [], booked_for: null, booked_what: null, reach_email: null, reach_phone: null, reply_subject: null, guest_id: null, quote_id: null, approval_id: null, texted_at: null, maybe_same_as: null,
  writing_at: null, writing_stopped_at: null, reply_failed: null, sent_sid: null, sent_text: null, sent_waiting_since: null, by_phone: false, last_source: null, booked_at: null, ...over,
})

export const mailLead = (over: Partial<LeadRow> = {}) => lead({ source: 'email', provider: 'google', account_id: 'acc-1', provider_thread_id: 'th-1', ...over })

export const message = (over: Partial<EmailMessageForAI> = {}): EmailMessageForAI =>
  ({ id: 'm-1', messageId: '<m-1@example.com>', from: 'Marcus Lee <marcus@example.com>', to: 'ana@example.com', subject: 'Couch cleaning', bodyText: 'Hi, could you clean a couch and two chairs next week?', date: T0, dateISO: T0, isDraft: false, ...over }) as unknown as EmailMessageForAI

export const thread = (messages: EmailMessageForAI[]): EmailThreadForAI => ({ messages }) as unknown as EmailThreadForAI

export const deal = (over: Record<string, unknown> = {}) => ({ id: 'd-1', pipeline_id: 'p-1', name: 'Dana', stage: 'New', status: 'open', value: 0, currency: 'USD', closed_at: null, updated_at: T0, ...over })

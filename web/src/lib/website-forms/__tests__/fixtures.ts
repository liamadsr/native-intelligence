/** Made-up entries as each form tool sends them. Nobody here is real; `.localhost` is an address nobody can have. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { memoryDb } from '@/test/memory-db'

export const WS = 'ws-1'
export const ANA = 'user-ana'
export type Tables = Record<string, Array<Record<string, unknown>>>

export function formsDb(over: Tables = {}): { db: SupabaseClient; tables: Tables } {
  const tables: Tables = {
    workspace: [{ id: WS, settings: {} }],
    member: [{ id: 'member-ana', workspace_id: WS, user_id: ANA, display_name: 'Ana Ortiz' }],
    lead: [], contact: [], contact_interaction: [], website_keep: [], website_form: [], website_form_entry: [],
    ...over,
  }
  const db = memoryDb(tables, {
    lead: (a, b) => a.contact_id === b.contact_id,
    website_form_entry: (a, b) => a.form_id === b.form_id && a.entry_key === b.entry_key,
    website_form: (a, b) => a.link_hash === b.link_hash,
  })
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === 'contact_visible_to') return { data: true, error: null }
    if (name === 'website_form_took') {
      // As migration 763 has it (its own test runs the real one).
      const f = tables.website_form.find((x) => x.id === args.p_form_id)
      if (f && f.state !== 'stopped') Object.assign(f, { state: 'working', entries: Number(f.entries ?? 0) + (args.p_test ? 0 : 1), ...(args.p_test ? { last_test_at: args.p_at } : { last_entry_at: args.p_at }), gone_at: null, told_at: null })
    }
    return { data: null, error: null }
  }
  return { db: Object.assign(db, { rpc }) as unknown as SupabaseClient, tables }
}

export const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://app.test/in/x', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
export const postForm = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request('https://app.test/in/x', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() })

export const typeform = {
  event_id: '01FAKEEVENT', event_type: 'form_response',
  form_response: {
    form_id: 'aB12cD', token: 'tok_789', submitted_at: '2026-12-30T10:05:00Z', hidden: { utm_source: 'ads' },
    definition: {
      id: 'aB12cD', title: 'Wedding questions',
      fields: [
        { id: 'f1', title: 'What is your *name*?', type: 'short_text', ref: 'r1' },
        { id: 'f2', title: 'Best number to reach you, {{field:r1}}', type: 'phone_number', ref: 'r2' },
        { id: 'f3', title: 'Your email', type: 'email', ref: 'r3' },
        { id: 'f4', title: 'When is the wedding?', type: 'date', ref: 'r4' },
        { id: 'f5', title: 'Which flowers?', type: 'checkbox', ref: 'r5' },
        { id: 'f6', title: 'Anything else we should know?', type: 'long_text', ref: 'r6' },
        { id: 'f7', title: 'Your venue contract', type: 'file_upload', ref: 'r7' },
      ],
    },
    answers: [
      { type: 'text', text: 'Dana Reed', field: { id: 'f1', type: 'short_text' } },
      { type: 'phone_number', phone_number: '+12125550142', field: { id: 'f2', type: 'phone_number' } },
      { type: 'email', email: 'dana@fernhill.localhost', field: { id: 'f3', type: 'email' } },
      { type: 'date', date: '2027-06-12', field: { id: 'f4', type: 'date' } },
      { type: 'choices', choices: [{ id: 'c1', label: 'Peonies' }, { id: 'c2', label: 'Roses' }], field: { id: 'f5', type: 'checkbox' } },
      { type: 'text', text: 'Twelve tables and an arch by the lake.', field: { id: 'f6', type: 'long_text' } },
      { type: 'file_url', file_url: 'https://files.example.com/contract.pdf', field: { id: 'f7', type: 'file_upload' } },
    ],
  },
}

export const jotform = {
  formID: '260001112223334', submissionID: '6300000000000000001', formTitle: 'Contact', ip: '192.0.2.10',
  rawRequest: JSON.stringify({ slug: 'submit/260001112223334', q3_yourName: { first: 'Priya', last: 'Nair' }, q4_email: 'priya@fernhill.localhost', q5_phoneNumber: { full: '(212) 555-0163' }, q6_howCan: 'Flowers for a front desk, every Monday.', event_id: '1' }),
  pretty: 'Name:Priya Nair, E-mail:priya@fernhill.localhost, Phone:(212) 555-0163, How can we help?:Flowers for a front desk, every Monday.',
}

export const framer = { Name: 'Tom Vance', Email: 'tom@fernhill.localhost', Message: 'Do you deliver on Sundays?' }
export const framerHeaders = { 'Framer-Webhook-Submission-Id': '5f0c1d2e-0000-4000-8000-000000000001', 'Framer-Signature': 'sha256=0' }

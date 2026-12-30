/** An email snoozed in Mail is out of Incoming too, until it is back; with the new Mail off, nothing changes. */
import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ on: true }))
vi.mock('@/lib/email/mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('@/lib/bots/notice-reach', async (original) => ({ ...(await original<typeof import('@/lib/bots/notice-reach')>()), noticeTeammateReach: async () => ({ reachable: [], orphans: [] }) }))
vi.mock('@/lib/email/account-scope', () => ({ getWorkspaceEmailAccountIds: async () => ['box'] }))
vi.mock('@/lib/email/return-store', async (original) => ({ ...(await original<typeof import('@/lib/email/return-store')>()), snoozedNow: async () => new Set(['box:put-off']) }))
const { readInbox } = await import('../read')

const mail = (id: string) => ({ id, account_id: 'box', provider: 'google', provider_thread_id: id, provider_message_id: 'm', folder: 'inbox', last_message_at: new Date().toISOString(), is_unread: true, needs_reply: true, auto_classified: null, from_email: 'dana@larkspur.example', message_count: 1 })
const db = {
  from(table: string) {
    const data = table === 'email_thread_index' ? [mail('put-off'), mail('here')] : []
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done) }
    for (const m of ['select', 'eq', 'in', 'or', 'is', 'not', 'gte', 'order', 'limit']) q[m] = () => q
    return q
  },
} as unknown as SupabaseClient
const listed = async () => (await readInbox(db, { userId: 'u', workspaceId: 'w', memberId: 'm' })).mail.map((m) => m.provider_thread_id)

it('leaves out what is snoozed', async () => {
  expect(await listed()).toEqual(['here'])
  h.on = false
  expect(await listed()).toEqual(['put-off', 'here'])
})

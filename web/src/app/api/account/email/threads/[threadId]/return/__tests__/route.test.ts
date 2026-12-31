/** Put an email off, ask for it back, stop waiting, undo; and who an open email is with. Only the person's own mail. */
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const h = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, signedIn: true, on: true, asked: [] as unknown[] }))
vi.mock('@/lib/email/mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => memoryDb(h.tables) }))
vi.mock('@/lib/api-auth', () => ({
  requireWorkspace: async () => (h.signedIn ? { supabase: memoryDb(h.tables), user: { id: 'u' }, workspaceId: 'w' } : new Response('{}', { status: 401 })),
}))
vi.mock('@/lib/email/own-addresses', () => ({ ownMailAddresses: async () => new Set(['jordan@fernhill.example']) }))
vi.mock('@/lib/email/mail-person', () => ({ readMailPerson: async (_db: unknown, a: unknown) => (h.asked.push(a), { contact: null }) }))
const { POST } = await import('../route')
const { GET } = await import('../../person/route')

const at = (threadId = 't') => ({ params: Promise.resolve({ threadId }) })
const post = (body: unknown, threadId?: string) => POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), at(threadId))
const SEEN = '2026-12-20T10:00:00.000Z'
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
beforeEach(() => {
  h.signedIn = h.on = true
  h.asked = []
  h.tables = {
    mail_return: [],
    connected_account: [{ id: 'box', user_id: 'u', capability: 'email' }, { id: 'theirs', user_id: 'other', capability: 'email' }],
    email_thread_index: [
      { id: 'i', user_id: 'u', workspace_id: 'w', account_id: 'box', provider_thread_id: 't', provider_message_id: 'm', last_message_at: SEEN, from_email: 'Jordan@fernhill.example', participant_emails: ['jordan@fernhill.example', 'Dana@larkspur.example'] },
      { id: 'j', user_id: 'other', workspace_id: 'w', account_id: 'theirs', provider_thread_id: 'x', provider_message_id: 'm', from_email: 'a@b.example' },
    ],
  }
})

it('ask for a signed-in person, and aren’t there while the new Mail is off', async () => {
  const both = async () => [(await post({ clear: true })).status, (await GET(new NextRequest('http://localhost/x'), at())).status]
  h.signedIn = false
  expect(await both()).toEqual([401, 401])
  h.signedIn = true
  h.on = false
  expect(await both()).toEqual([404, 404])
})

it('puts it off, then as it was with an undo', async () => {
  const until = days(2)
  expect(await (await post({ kind: 'snooze', until, sooner: false, account: 'box' })).json()).toEqual({ before: null })
  expect(h.tables.mail_return).toMatchObject([{ user_id: 'u', account_id: 'box', provider_thread_id: 't', kind: 'snooze', until, sooner: false, message_id: 'm' }])
  const { before } = await (await post({ kind: 'follow_up', until: days(3) })).json()
  expect(before).toMatchObject({ kind: 'snooze', until, sooner: false, message_id: 'm', set_at: SEEN })
  await post({ undo: before })
  expect(h.tables.mail_return).toMatchObject([{ kind: 'snooze', until, set_at: SEEN }])
  await post({ undo: null })
  expect(h.tables.mail_return).toEqual([])
})

it('stops waiting, and gives back what it was, due or not', async () => {
  h.tables.mail_return = [{ user_id: 'u', account_id: 'box', provider_thread_id: 't', kind: 'follow_up', until: days(-1), set_at: days(-4), message_id: 'older', drafted_at: days(-1) }]
  const [was] = h.tables.mail_return
  const { before } = await (await post({ clear: true })).json()
  expect(h.tables.mail_return).toEqual([])
  expect((await post({ undo: before })).status).toBe(200)
  // All of it: the follow-up written once isn't written again.
  expect(h.tables.mail_return).toMatchObject([was])
})

it('refuses a time that has passed, words that aren’t a time, and someone else’s email', async () => {
  for (const bad of [{}, { kind: 'snooze', until: days(-1) }, { kind: 'snooze', until: 'soon' }, { undo: 'x' }, { undo: { kind: 'snooze', until: days(1) } }, { clear: true, account: 4 }]) expect((await post(bad)).status).toBe(400)
  expect((await post({ kind: 'snooze', until: days(1) }, 'x')).status).toBe(404)
  expect((await post({ kind: 'snooze', until: days(1), account: 'theirs' }, 'x')).status).toBe(404)
  expect(h.tables.mail_return).toEqual([])
})

it('reads who the email is with: the other person, never the reader', async () => {
  expect((await GET(new NextRequest('http://localhost/x?account=box'), at())).status).toBe(200)
  expect(h.asked).toEqual([{ workspaceId: 'w', email: 'dana@larkspur.example', indexId: 'i' }])
  expect((await GET(new NextRequest('http://localhost/x'), at('x'))).status).toBe(404)
})

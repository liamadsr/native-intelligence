/** The Unsubscribe button's route: held to its key and mailbox, closed to phishing, and reasons for answers. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

let fake: FakeSupabase
const unsubscribe = vi.hoisted(() => vi.fn())
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fake }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: async () => ({ user: { id: 'u1' }, workspaceId: 'ws-1' }) }))
vi.mock('@/lib/email/account-scope', () => ({ readableWorkspaceEmailAccounts: async () => [{ id: 'acct-1' }] }))
vi.mock('@/lib/email/unsubscribe', () => ({ unsubscribeFromThread: unsubscribe }))

import { POST } from '../route'

const KEY = 'a'.repeat(32)
async function tap(body: unknown) {
  const res = await POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }) as NextRequest, { params: Promise.resolve({ threadId: 'thr-1' }) })
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  fake = makeFakeSupabase()
  unsubscribe.mockReset().mockResolvedValue({ ok: true, method: 'one_click', target: 'deskhouse.example' })
})

describe('POST threads/[threadId]/unsubscribe', () => {
  it('unsubscribes, held to the key and the email\'s own mailbox', async () => {
    expect(await tap({ key: KEY, account: 'acct-1' })).toMatchObject({ status: 200, body: { ok: true, way: 'one_click' } })
    expect(unsubscribe).toHaveBeenCalledWith('u1', 'ws-1', 'thr-1', { pinnedOffer: KEY, accountId: 'acct-1' })
  })

  it('needs the key, and a mailbox this workspace may read', async () => {
    expect((await tap({ account: 'acct-1' })).status).toBe(400)
    expect((await tap({ key: KEY, account: 'acct-other' })).status).toBe(404)
    expect(unsubscribe).not.toHaveBeenCalled()
  })

  it('refuses mail marked suspicious in any workspace\'s copy; an injection mark goes through', async () => {
    fake.seed('email_thread_index', [{ id: '1', user_id: 'u1', workspace_id: 'ws-2', provider_thread_id: 'thr-1', trust: 'suspicious' }])
    expect((await tap({ key: KEY })).body).toEqual({ ok: false, reason: 'suspicious' })
    expect(unsubscribe).not.toHaveBeenCalled()
    fake = makeFakeSupabase()
    fake.seed('email_thread_index', [{ id: '1', user_id: 'u1', workspace_id: 'ws-1', provider_thread_id: 'thr-1', trust: 'injection' }])
    expect((await tap({ key: KEY })).body).toMatchObject({ ok: true })
  })

  it('answers a reason, never the provider\'s error', async () => {
    unsubscribe.mockResolvedValue({ ok: false, reason: 'refused', cause: 'permission', error: 'Outlook send error: 403', mailbox: { provider: 'microsoft', email: 'me@fernhill.example' } })
    expect((await tap({ key: KEY })).body).toEqual({ ok: false, reason: 'permission', provider: 'microsoft', mailbox: 'me@fernhill.example' })
    unsubscribe.mockResolvedValue({ ok: false, reason: 'no_header', error: 'x' })
    expect((await tap({ key: KEY })).body).toEqual({ ok: false, reason: 'nothing_offered' })
  })
})

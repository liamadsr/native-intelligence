/** "Why it's here" in the open email: one email or the kind from now on, Undo, and only the person's own. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

let fake: FakeSupabase
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fake }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: async () => ({ user: { id: 'u1' }, workspaceId: 'ws-1' }) }))

import { POST } from '../route'

const AT = '2026-12-28T10:00:00.000Z'
const MARK = { important_reason: 'security', important_message_id: 'm1', important_at: AT }
const NONE = { important_reason: null, important_message_id: null, important_at: null }
const RULE = { sender: 'Alerts@Harborline.example', kind: 'account_or_security' }
const copy = (over: Record<string, unknown> = {}) => ({ id: 'i1', user_id: 'u1', workspace_id: 'ws-1', account_id: 'acct', provider_thread_id: 'thr-1', provider_message_id: 'm1', folder: 'inbox', ...MARK, ...over })
const mail = (id = 'i1') => fake.rows('email_thread_index').find((r) => r.id === id)!
const rules = () => fake.rows('email_incoming_rule').map((r) => [r.user_id, r.sender, r.kind, r.show])

async function tap(body: unknown) {
  const res = await POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }) as NextRequest, { params: Promise.resolve({ threadId: 'thr-1' }) })
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  fake = makeFakeSupabase()
  fake.seed('email_thread_index', [copy(), copy({ id: 'i2', workspace_id: 'ws-2' }), copy({ id: 'i3', user_id: 'u2' })])
})

describe('POST threads/[threadId]/incoming', () => {
  it('takes this one out, in every workspace, archives nothing, and Undo puts the same reason back', async () => {
    const out = await tap({ action: 'take_out', account: 'acct' })
    expect(out.status).toBe(200)
    expect(mail()).toMatchObject({ ...NONE, folder: 'inbox' })
    expect(mail('i2')).toMatchObject(NONE)
    expect(mail('i3')).toMatchObject(MARK)
    expect(rules()).toEqual([])
    expect((await tap({ undo: out.body.before, account: 'acct' })).body).toEqual({ ok: true })
    expect(mail()).toMatchObject(MARK)
    expect(mail('i2')).toMatchObject(MARK)
  })

  it('never: this one goes and the kind stays out from now on; Undo drops the rule, or puts back the one before', async () => {
    const out = await tap({ action: 'never', account: 'acct', rule: RULE })
    expect(mail()).toMatchObject(NONE)
    expect(rules()).toEqual([['u1', 'alerts@harborline.example', 'account_or_security', 'never']])
    const turned = await tap({ action: 'always', account: 'acct', rule: RULE })
    expect(mail().important_reason).toBe('other')
    expect(rules()).toEqual([['u1', 'alerts@harborline.example', 'account_or_security', 'always']])
    await tap({ undo: turned.body.before, account: 'acct' })
    expect(rules()).toEqual([['u1', 'alerts@harborline.example', 'account_or_security', 'never']])
    await tap({ undo: out.body.before, account: 'acct' })
    expect(rules()).toEqual([])
    expect(mail()).toMatchObject(MARK)
  })

  it('shows one in Incoming; always keeps the reason it already has', async () => {
    await tap({ action: 'always', rule: RULE })
    expect(mail()).toMatchObject(MARK)
    Object.assign(mail(), NONE)
    await tap({ action: 'show' })
    expect(mail()).toMatchObject({ important_reason: 'other', important_message_id: 'm1' })
  })

  it('one that left after its seven days comes back as new, with its reason', async () => {
    mail().important_at = '2026-01-01T00:00:00.000Z'
    await tap({ action: 'show' })
    expect(mail().important_reason).toBe('security')
    expect(Date.now() - Date.parse(String(mail().important_at))).toBeLessThan(60_000)
  })

  it('Undo puts a rule back as old as it was: the last thing said still wins', async () => {
    const monday = '2026-12-21T09:00:00.000Z'
    fake.seed('email_incoming_rule', [{ user_id: 'u1', sender: 'alerts@harborline.example', kind: 'account_or_security', show: 'always', updated_at: monday }])
    const out = await tap({ action: 'never', rule: RULE })
    await tap({ undo: out.body.before })
    expect(fake.rows('email_incoming_rule')[0]).toMatchObject({ show: 'always', updated_at: monday })
  })

  it('Undo leaves an email with a newer message as it is', async () => {
    const out = await tap({ action: 'take_out' })
    for (const r of fake.rows('email_thread_index')) r.provider_message_id = 'm2'
    await tap({ undo: out.body.before })
    expect(mail()).toMatchObject(NONE)
  })

  it('refuses an unknown choice, a rule without a sender or kind, a made-up Undo, and an email that isn’t theirs', async () => {
    expect((await tap({ action: 'delete' })).status).toBe(400)
    expect((await tap({ action: 'never' })).status).toBe(400)
    expect((await tap({ action: 'never', rule: { sender: 'x', kind: 'any' } })).status).toBe(400)
    expect((await tap({ undo: { newest: 'm1', important: { reason: 'urgent', at: AT } } })).status).toBe(400)
    expect((await tap({ action: 'take_out', account: 'other' })).status).toBe(404)
    expect(mail()).toMatchObject(MARK)
  })
})

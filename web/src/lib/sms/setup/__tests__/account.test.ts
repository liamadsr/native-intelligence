import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTextAccount, welcomeTextAccount } from '../account'
import { ORIGIN, PHONE, setupDb } from './fake'

vi.mock('@/lib/chat/home-message-writer', () => ({ appendHomeMessage: vi.fn(async () => ({ ok: true })) }))
beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
const ARGS = { phone: PHONE, source: 'home' as const, consentVersion: 'v', ownerName: null, businessName: null, said: null, nowMs: Date.now() }
const account = { userId: 'new', workspaceId: 'ws', phone: PHONE }

describe('making the account', () => {
  it.each(['off', 'full', 'recent'])('makes none when the day says %s', async (reason) => {
    const h = setupDb('hello')
    h.answers.claim_text_signup = [{ id: null, reason }]
    const create = vi.fn()
    expect(await makeTextAccount(h.db, ARGS, { create })).toEqual({ ok: false, reason })
    expect(create).not.toHaveBeenCalled()
  })

  it('removes it and gives the place back when it can’t be a free one', async () => {
    const h = setupDb('hello', { user_id: null })
    h.answers.claim_text_signup = [{ id: 's1', reason: 'ok' }]
    const remove = vi.fn(async () => {})
    expect(await makeTextAccount(h.db, ARGS, { create: async () => ({ ok: true, account }), startFree: async () => false, remove })).toEqual({ ok: false, reason: 'failed' })
    expect(remove).toHaveBeenCalledWith(h.db, 'new')
    expect(h.rpc).toHaveBeenCalledWith('release_text_signup', { p_id: 's1' })
  })

  it('the first text from the home page has no link; after texting us first, it has one', async () => {
    const said: string[] = []
    const deps = { send: { send: async (_: string, t: string) => (said.push(t), { ok: true, sid: 'SM' })} as never, mint: (async () => ({ ok: true, url: `${ORIGIN}/l/x` })) as never, remind: (async () => {}) as never }
    const phone = [{ user_id: 'alex', phone_e164: PHONE, line: 'dial8', verified_at: new Date().toISOString(), created_at: new Date().toISOString(), workspace_id: 'ws', opted_out_at: null }]
    for (const step of ['hello', 'connect'] as const) {
      const h = setupDb(step)
      h.tables.user_phone.push(...phone)
      await welcomeTextAccount(h.db, { ...account, userId: 'alex' }, { origin: ORIGIN }, deps)
    }
    expect(said[0]).toContain('your AI agent at Native Intelligence')
    expect(said[0]).toContain('STOP')
    expect(said[0]).not.toContain('http')
    expect(said[1]).toContain(`${ORIGIN}/l/x`)
  })
})

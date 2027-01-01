import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import { SMS_CONSENT_VERSION, verificationText } from '../consent'
import { checkWebCode, oldHolder, emailKnown, signInKnown, startOver, startWebCode, type WebCodeDeps } from '../phone-web-code'

/** A code on a page for somebody who isn't signed in: what it opens, and what it never does. */
const PHONE = '+18455550142'
const ORIGIN = 'https://nativeintelligence.dev'
const T0 = Date.parse('2026-12-31T15:00:00Z')

function bench(over: { linked?: boolean; address?: { email: string; google: boolean } | null; open?: boolean } = {}) {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-key')
  const tables = {
    phone_web_code: [] as Record<string, unknown>[],
    user_phone: (over.linked ? [{ id: 'p', user_id: 'alex', workspace_id: 'ws', phone_e164: PHONE, line: 'dial8', verified_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z', opted_out_at: null }] : []) as Record<string, unknown>[],
    sms_message: [] as Record<string, unknown>[],
    text_signup_limits: [{ id: true, accounts_per_day: 50, day_cap_usd: 30, home_open: over.open ?? true }],
    text_signup_day: [],
    connected_account: [] as Record<string, unknown>[],
  }
  const spend = { ok: true, limit: '' }
  let now = T0
  const db = Object.assign(memoryDb(tables), { rpc: vi.fn(async (name: string, a: Record<string, unknown>) => {
      if (name !== 'take_phone_web_code') return { data: spend.ok, error: null }
      if (spend.limit) return { data: spend.limit, error: null }
      tables.phone_web_code.push({ id: `c${tables.phone_web_code.length}`, phone_e164: a.p_phone, intent: a.p_intent, challenge_hash: a.p_challenge_hash, code_hash: a.p_code_hash, consent_version: a.p_consent_version, ip_hash: a.p_ip_hash, attempts: 0, expires_at: new Date(now + 600_000).toISOString(), verified_at: null, consumed_at: null })
      return { data: tables.phone_web_code.length === 1 ? 'first' : 'ok', error: null }
    }) }) as never
  const send = vi.fn(async (_to: string, _text: string) => ({ ok: true as const, sid: 'SM' }))
  const session = vi.fn(async (_userId: string) => true)
  const make = vi.fn(async () => ({ ok: true as const, account: { userId: 'new', workspaceId: 'ws2', phone: PHONE } }))
  const welcome = vi.fn(async () => true)
  const link = vi.fn(async () => true)
  const deps: WebCodeDeps = { now: () => now, send: send as never, code: () => '482913', cannotText: async () => false, configured: () => true, session, make: make as never, welcome: welcome as never, address: (async () => over.address ?? null) as never, link: link as never }
  const start = async (intent: 'signup' | 'signin' = 'signup', more: Record<string, unknown> = {}) => {
    const r = await startWebCode(db, { phone: '(845) 555-0142', intent, consent: true, consentVersion: SMS_CONSENT_VERSION, ip: '192.0.2.1', ...more }, deps)
    return r
  }
  const challenge = async (intent: 'signup' | 'signin' = 'signup') => {
    const r = await start(intent)
    if (!r.ok) throw new Error(r.reason)
    return r.challenge
  }
  const check = (c: unknown, code = '482913') => checkWebCode(db, { challenge: c, code, origin: ORIGIN }, deps)
  return { db, tables, deps, start, challenge, check, send, session, make, welcome, link, spend, wait: (ms: number) => (now += ms) }
}

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})

describe('the code', () => {
  it('is the carrier-approved text, and is kept only as a hash', async () => {
    const b = bench()
    const c = await b.challenge()
    expect(b.send).toHaveBeenCalledExactlyOnceWith(PHONE, verificationText('482913'))
    const kept = JSON.stringify(b.tables.phone_web_code)
    for (const secret of ['482913', c, '192.0.2.1']) expect(kept).not.toContain(secret)
  })

  it.each([
    ['no tick', { consent: false }, 'consent'],
    ['old words', { consentVersion: 'old' }, 'consent'],
    ['a short number', { phone: '845 555' }, 'invalid'],
    ['a UK number', { phone: '+447700900123' }, 'country'],
  ])('isn’t sent for %s', async (_, more, reason) => {
    const b = bench()
    expect(await b.start('signup', more)).toEqual({ ok: false, reason })
    expect(b.send).not.toHaveBeenCalled()
  })

  it('isn’t sent while the home page is closed, the money is used up, to a landline, or after STOP', async () => {
    expect(await bench({ open: false }).start()).toEqual({ ok: false, reason: 'off' })
    const broke = bench()
    broke.spend.ok = false
    expect(await broke.start()).toEqual({ ok: false, reason: 'full' })
    const land = bench()
    land.deps.cannotText = async () => true
    expect(await land.start()).toEqual({ ok: false, reason: 'cannot_text' })
    const stopped = bench()
    stopped.tables.sms_message.push({ direction: 'in', kind: 'stop', phone_e164: PHONE, created_at: '2026-12-30T00:00:00Z' })
    expect(await stopped.start()).toEqual({ ok: false, reason: 'stopped' })
    for (const b of [broke, land, stopped]) expect(b.send).not.toHaveBeenCalled()
  })

  it('isn’t sent past a limit (the counting is the database’s: migration-764.pglite.test.ts)', async () => {
    const b = bench()
    b.spend.limit = 'number_full'
    expect(await b.start()).toEqual({ ok: false, reason: 'limited' })
    expect(b.send).not.toHaveBeenCalled()
  })

  it('a full day says the same to a number with an account', async () => {
    for (const linked of [true, false]) {
      const b = bench({ linked })
      b.tables.text_signup_limits[0].accounts_per_day = 0
      expect(await b.start()).toEqual({ ok: false, reason: 'full' })
    }
  })

  it('gives five tries and ten minutes, and works only in the browser that asked', async () => {
    const b = bench()
    const c = await b.challenge()
    expect(await b.check('A'.repeat(32))).toEqual({ next: 'expired' })
    for (const left of [4, 3, 2, 1]) expect(await b.check(c, '000000')).toEqual({ next: 'wrong', left })
    expect(await b.check(c, '000000')).toEqual({ next: 'tries' })
    expect(await b.check(c)).toEqual({ next: 'tries' })
    const late = bench()
    const old = await late.challenge()
    late.wait(10 * 60_000 + 1)
    expect(await late.check(old)).toEqual({ next: 'expired' })
    expect(late.make).not.toHaveBeenCalled()
  })
})

describe('what it opens', () => {
  it('a new number: one account, signed in, and the first text', async () => {
    const b = bench()
    const c = await b.challenge()
    expect(await b.check(c)).toEqual({ next: 'in', made: true })
    expect(b.session).toHaveBeenCalledWith('new')
    expect(b.welcome).toHaveBeenCalledTimes(1)
    expect(await b.check(c)).toEqual({ next: 'expired' })
    expect(b.make).toHaveBeenCalledTimes(1)
  })

  it('a number with an account: says so only after the code, and asks whose it is', async () => {
    const b = bench({ linked: true })
    const c = await b.challenge()
    expect(await b.check(c, '000000')).toEqual({ next: 'wrong', left: 4 })
    expect(await b.check(c)).toEqual({ next: 'known' })
    expect(b.session).not.toHaveBeenCalled()
    expect(await signInKnown(b.db, { challenge: c }, b.deps)).toEqual({ next: 'in', made: false })
    expect(b.session).toHaveBeenCalledWith('alex')
  })

  it('an account with an email is never opened by the code alone', async () => {
    const b = bench({ linked: true, address: { email: 'alex@example.com', google: true } })
    const c = await b.challenge('signin')
    expect(await b.check(c)).toEqual({ next: 'second', google: true })
    expect(await signInKnown(b.db, { challenge: c }, b.deps)).toEqual({ next: 'second', google: true })
    expect(b.session).not.toHaveBeenCalled()
    expect(await emailKnown(b.db, { challenge: c, origin: ORIGIN }, b.deps)).toBe(true)
    expect(b.link).toHaveBeenCalledWith(b.db, { userId: 'alex', next: '/account', origin: ORIGIN })
  })

  it('nothing at all before the code is typed', async () => {
    const b = bench({ linked: true })
    const c = await b.challenge()
    expect(await signInKnown(b.db, { challenge: c }, b.deps)).toEqual({ next: 'failed' })
    expect(await startOver(b.db, { challenge: c, origin: ORIGIN }, b.deps)).toEqual({ next: 'failed' })
    expect(await emailKnown(b.db, { challenge: c, origin: ORIGIN }, b.deps)).toBe(false)
  })

  it('“I just got this number” makes a new account, and only from a sign-up', async () => {
    const b = bench({ linked: true })
    const c = await b.challenge()
    await b.check(c)
    expect(await startOver(b.db, { challenge: c, origin: ORIGIN }, b.deps)).toEqual({ next: 'in', made: true })
    expect(b.session).toHaveBeenCalledExactlyOnceWith('new')
    const s = bench({ linked: true })
    const sc = await s.challenge('signin')
    await s.check(sc)
    expect(await startOver(s.db, { challenge: sc, origin: ORIGIN }, s.deps)).toEqual({ next: 'failed' })
  })

  it('signing in with a number nobody has makes nothing', async () => {
    const b = bench()
    expect(await b.check(await b.challenge('signin'))).toEqual({ next: 'none' })
    expect(b.make).not.toHaveBeenCalled()
  })

  it('an account that wasn’t made gives the code back, and the old link stays', async () => {
    const b = bench()
    b.deps.make = (async () => ({ ok: false, reason: 'full' })) as never
    const c = await b.challenge()
    expect(await b.check(c)).toEqual({ next: 'full' })
    expect(b.tables.phone_web_code[0].consumed_at).toBeNull()
  })

  it('somebody who said stop after the code was sent gets no account and no text', async () => {
    const b = bench()
    const c = await b.challenge()
    b.tables.sms_message.push({ direction: 'in', kind: 'stop', phone_e164: PHONE, created_at: '2026-12-31T15:01:00Z' })
    expect(await b.check(c)).toEqual({ next: 'stopped' })
    expect(b.make).not.toHaveBeenCalled()
  })

  it('when the new account isn’t made, the old one gets its number and connections back', async () => {
    const b = bench({ linked: true })
    b.tables.connected_account.push({ id: 'on', user_id: 'alex', is_enabled: true }, { id: 'off', user_id: 'alex', is_enabled: false })
    const updateUserById = vi.fn(async () => ({ error: null }))
    Object.assign(b.db, { auth: { admin: { getUserById: async () => ({ data: { user: { id: 'alex' } } }), updateUserById } } })
    const old = oldHolder(b.db, async () => {
      for (const c of b.tables.connected_account) c.is_enabled = false
      return { ok: false, error: 'down' }
    })
    await old.create(b.db, { phone: PHONE } as never)
    expect(b.tables.user_phone).toHaveLength(0)
    await old.putBack()
    expect(b.tables.user_phone).toMatchObject([{ user_id: 'alex', phone_e164: PHONE }])
    expect(updateUserById).toHaveBeenCalledWith('alex', { phone: PHONE, phone_confirm: true })
    expect(b.tables.connected_account.map((c) => c.is_enabled)).toEqual([true, false])
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import { SIGNUP_QUESTION_AGAIN_TEXT, SIGNUP_QUESTION_TEXT, SMS_TEXT_SIGNUP_CONSENT_VERSION, signupLinkText } from '../consent'
import {
  SIGNUP_MORE_WORDS_MS,
  SIGNUP_TEXTS_PER_DAY,
  SIGNUP_TEXTS_PER_HOUR,
  SIGNUP_TEXTS_PER_WINDOW,
  SIGNUP_TTL_MS,
  SIGNUP_WINDOW_MS,
  businessNameIn,
  finishSignup,
  handleSignupText,
  signupTokenHash,
  supabaseSignupDeps,
  viewSignupLink,
  type FinishSignupDeps,
} from '../signup'

/**
 * Signing up by text: a number nobody linked is asked what the business is
 * called, the answer gets a link, and the button on its page makes the
 * account, once. Sending is capped, and nothing says whether the number had
 * an account before.
 */
const PHONE = '+13125550142'
const ORIGIN = 'https://nativeintelligence.dev'
const T0 = Date.parse('2026-12-29T23:12:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

function harness(over: { capReached?: boolean; broke?: boolean } = {}) {
  const tables = { phone_signup_code: [] as Record<string, unknown>[], user_phone: [] as Record<string, unknown>[], sms_message: [] as Record<string, unknown>[], text_signup_limits: [{ id: true, accounts_per_day: 50, day_cap_usd: 30, home_open: false }] as Record<string, unknown>[], text_signup_day: [] as Record<string, unknown>[], text_signup: [] as Record<string, unknown>[] }
  // 457's partial unique index: one pending row per number.
  const db = Object.assign(memoryDb(tables, { unique: { phone_signup_code: (a: Record<string, unknown>, b: Record<string, unknown>) => a.phone_e164 === b.phone_e164 && !a.consumed_at && !b.consumed_at } } as never), { rpc: async () => ({ data: over.broke !== true, error: null }) }) as ReturnType<typeof memoryDb>
  let now = T0
  const text = (body: string, phone = PHONE) =>
    handleSignupText(
      { phone, text: body },
      supabaseSignupDeps(db, {
        origin: ORIGIN,
        now,
        autoReply: async (kind, reply) => {
          if (over.capReached) return null
          tables.sms_message.push({ direction: 'out', kind, phone_e164: phone, created_at: iso(now) })
          return reply
        },
      }),
    ).then((r) => {
      // The database stamps created_at; the clock here is the test's.
      for (const row of tables.phone_signup_code) if (!row.stamped) Object.assign(row, { created_at: iso(now), stamped: true })
      return r
    })
  return { db, tables, text, wait: (ms: number) => (now += ms), now: () => now }
}

const tokenIn = (reply: string | null) => /\/start\/([A-Za-z0-9_-]{32})/.exec(reply ?? '')![1]

async function linked(h = harness()) {
  await h.text('hi')
  h.wait(30_000)
  const token = tokenIn((await h.text("Fernhill Flowers.\nI've got two shops.")).reply)
  return { ...h, token }
}

function finishing(h: ReturnType<typeof harness>, over: Partial<FinishSignupDeps> = {}) {
  const makeAccount = vi.fn(async (_db: unknown, args: { phone: string }) => ({ ok: true as const, account: { userId: 'user-new', workspaceId: 'ws-new', phone: args.phone } }))
  const welcome = vi.fn(async () => true)
  const deps = { now: h.now, makeAccount, welcome, ...over } as FinishSignupDeps
  return { deps, makeAccount, welcome }
}

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})

describe('the name in their answer', () => {
  it.each([
    ["Fernhill Flowers.\nI've got two shops.", 'Fernhill Flowers'],
    ["Fernhill Flowers. I've got two shops.", 'Fernhill Flowers'],
    ["It's called Fernhill Flowers!", 'Fernhill Flowers'],
    ['Hi, we’re Fernhill Flowers', 'Fernhill Flowers'],
    ['Hey my business is called “Fernhill Flowers”.', 'Fernhill Flowers'],
    ['Name: Fernhill Flowers', 'Fernhill Flowers'],
    ['St. Mary Bakery', 'St. Mary Bakery'],
    ['Oak & Sons Inc.', 'Oak & Sons Inc.'],
    ['Sure Shot Plumbing', 'Sure Shot Plumbing'],
    ['Hello Flowers', 'Hello Flowers'],
    ['Café Ñandú', 'Café Ñandú'],
  ])('%j → %s', (said, name) => expect(businessNameIn(said)).toBe(name))

  it.each(['hi', 'Good morning', '123456', '123 456', 'No thanks', 'Wrong number', 'unsubscribe me', 'What is this?', 'I need a website', 'how much does it cost', '👍', '', 'x'.repeat(61)])('%j holds none', (said) => expect(businessNameIn(said)).toBeNull())

  it('asked twice, words that look like a sentence are a name', () => {
    expect(businessNameIn('Just Right Cleaning')).toBeNull()
    expect(businessNameIn('Just Right Cleaning', true)).toBe('Just Right Cleaning')
    expect(businessNameIn('what?', true)).toBeNull()
    expect(businessNameIn('482913', true)).toBeNull()
  })
})

describe('the texts', () => {
  it('asks what the business is called, then sends a link: only its hash is kept', async () => {
    const h = harness()
    expect(await h.text('hi')).toEqual({ outcome: 'signup_asked', reply: SIGNUP_QUESTION_TEXT })
    h.wait(30_000)
    const r = await h.text("Fernhill Flowers.\nI've got two shops.")
    const token = tokenIn(r.reply)
    expect(r).toEqual({ outcome: 'signup_link_sent', reply: signupLinkText(`${ORIGIN}/start/${token}`) })
    const row = h.tables.phone_signup_code.at(-1)!
    expect(row).toMatchObject({ code_hash: signupTokenHash(token), business_name: 'Fernhill Flowers', said: "Fernhill Flowers. I've got two shops.", expires_at: iso(h.now() + SIGNUP_TTL_MS) })
    expect(JSON.stringify(h.tables)).not.toContain(token)
  })

  it('every sign-up text is plain characters and says who it is or how to stop', () => {
    for (const t of [SIGNUP_QUESTION_TEXT, SIGNUP_QUESTION_AGAIN_TEXT, signupLinkText(`${ORIGIN}/start/x`)]) expect(t).toMatch(/^[\x20-\x7e\n]+$/)
    expect(SIGNUP_QUESTION_TEXT).toContain('Reply STOP to opt out, HELP for help.')
    expect(signupLinkText('x')).toContain('Reply STOP to opt out.')
  })

  it('an answer with no name is asked once more, and the next one is taken', async () => {
    const h = harness()
    await h.text('hi')
    expect(await h.text('how does it work')).toEqual({ outcome: 'signup_asked', reply: SIGNUP_QUESTION_AGAIN_TEXT })
    expect((await h.text('Just Right Cleaning')).outcome).toBe('signup_link_sent')
    expect(h.tables.phone_signup_code.at(-1)).toMatchObject({ business_name: 'Just Right Cleaning', said: 'how does it work Just Right Cleaning' })
  })

  it('more words right after the answer are kept without a second link; later, a fresh link for the same business and the old one stops', async () => {
    const h = await linked()
    expect(await h.text('We deliver too')).toEqual({ outcome: 'signup_noted', reply: null })
    expect(h.tables.phone_signup_code.at(-1)!.said).toBe("Fernhill Flowers. I've got two shops. We deliver too")
    h.wait(SIGNUP_MORE_WORDS_MS)
    const fresh = tokenIn((await h.text('the link?')).reply)
    expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'gone' })
    expect(await viewSignupLink(h.db, fresh, h.now())).toEqual({ state: 'ready', businessName: 'Fernhill Flowers' })
  })

  it('a corrected name gets its own link at once, and the wrong one stops', async () => {
    const h = await linked()
    const fresh = tokenIn((await h.text("Sorry, it's called Oak & Sons Inc.")).reply)
    expect(await viewSignupLink(h.db, fresh, h.now())).toEqual({ state: 'ready', businessName: 'Oak & Sons Inc.' })
    expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'gone' })
  })

  it('someone who says no hears nothing more', async () => {
    const h = harness()
    await h.text('hi')
    expect(await h.text('No thanks.')).toEqual({ outcome: 'signup_noted', reply: null })
  })

  it('the name and more words sent at the same moment: the link that was sent keeps working, with the words', async () => {
    const h = harness()
    await h.text('hi')
    const [a, b] = await Promise.all([h.text('Fernhill Flowers'), h.text('We have two shops')])
    const sent = [a, b].filter((r) => r.outcome === 'signup_link_sent')
    expect(sent.length).toBeGreaterThan(0)
    expect(await viewSignupLink(h.db, tokenIn(sent.at(-1)!.reply), h.now())).toMatchObject({ state: 'ready', businessName: 'Fernhill Flowers' })
    expect(h.tables.phone_signup_code.filter((r) => !r.consumed_at)).toHaveLength(1)
  })

  it('a day later the question starts over', async () => {
    const h = await linked()
    h.wait(SIGNUP_TTL_MS + 1)
    expect((await h.text('hello')).reply).toBe(SIGNUP_QUESTION_TEXT)
  })

  it('caps: a number, everyone in an hour, new accounts in a day, and the global one; past any, silence', async () => {
    const one = harness()
    for (let i = 0; i < SIGNUP_TEXTS_PER_WINDOW; i++) expect((await one.text('hi?')).reply).not.toBeNull()
    expect(await one.text('hi?')).toEqual({ outcome: 'signup_limited', reply: null })
    one.wait(SIGNUP_WINDOW_MS + 1)
    for (let i = SIGNUP_TEXTS_PER_WINDOW; i < SIGNUP_TEXTS_PER_DAY; i++) expect((await one.text('hi?')).reply).not.toBeNull()
    one.wait(SIGNUP_WINDOW_MS + 1)
    expect((await one.text('hi?')).reply).toBeNull()

    const hour = harness()
    hour.tables.sms_message.push(...Array.from({ length: SIGNUP_TEXTS_PER_HOUR }, () => ({ direction: 'out', kind: 'signup_code', created_at: iso(T0) })))
    expect((await hour.text('hi')).outcome).toBe('signup_limited')

    const day = harness()
    day.tables.text_signup_day.push({ day: iso(T0).slice(0, 10), accounts: 50, spent_usd: 0 })
    expect((await day.text('hi')).outcome).toBe('signup_limited')

    expect((await harness({ broke: true }).text('hi')).reply).toBeNull()

    const global = harness({ capReached: true })
    expect(await global.text('hi')).toEqual({ outcome: 'signup_limited', reply: null })
    expect(global.tables.phone_signup_code).toEqual([])
  })

  it('only a US or Canada number', async () => {
    expect(await harness().text('hi', '+447700900123')).toEqual({ outcome: 'signup_unsupported', reply: null })
  })
})

describe('the link', () => {
  it('looking uses nothing up; the tap makes one account with their name and words, then the page says done', async () => {
    const h = await linked()
    const f = finishing(h)
    for (let i = 0; i < 3; i++) expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'ready', businessName: 'Fernhill Flowers' })
    expect(f.makeAccount).not.toHaveBeenCalled()
    expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, f.deps)).toBe('signed_up')
    expect(f.makeAccount).toHaveBeenCalledWith(h.db, { phone: PHONE, source: 'text', consentVersion: SMS_TEXT_SIGNUP_CONSENT_VERSION, nowMs: h.now(), ownerName: null, businessName: 'Fernhill Flowers', said: "Fernhill Flowers. I've got two shops." })
    expect(f.welcome).toHaveBeenCalledTimes(1)
    expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'done', businessName: 'Fernhill Flowers' })
    // Their words now live with the account alone.
    expect(h.tables.phone_signup_code.at(-1)!.said).toBeNull()
    expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, f.deps)).toBe('not_usable')
    expect(f.makeAccount).toHaveBeenCalledTimes(1)
  })

  it('two taps at once make one account; the second one’s page waits', async () => {
    const h = await linked()
    let made!: () => void
    const gate = new Promise<void>((r) => (made = r))
    const f = finishing(h, { makeAccount: (async (_: unknown, a: { phone: string }) => (await gate, { ok: true, account: { userId: 'u', workspaceId: 'w', phone: a.phone } })) as never })
    const first = finishSignup(h.db, h.token, { origin: ORIGIN }, f.deps)
    expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, f.deps)).toBe('not_usable')
    expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'working', businessName: 'Fernhill Flowers' })
    made()
    expect(await first).toBe('signed_up')
  })

  it('a failure gives the link back; a welcome that fails after the account is made does not', async () => {
    const h = await linked()
    const bad = finishing(h, { makeAccount: (async () => ({ ok: false, reason: 'failed' })) as never })
    expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, bad.deps)).toBe('failed')
    expect((await viewSignupLink(h.db, h.token, h.now())).state).toBe('ready')
    const late = finishing(h, { welcome: async () => Promise.reject(new Error('no text')) })
    await finishSignup(h.db, h.token, { origin: ORIGIN }, late.deps)
    expect((await viewSignupLink(h.db, h.token, h.now())).state).toBe('done')
    expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, late.deps)).toBe('not_usable')
  })

  it('never for a number that got an account since, or said STOP', async () => {
    const taken = await linked()
    taken.tables.user_phone.push({ id: 'p', phone_e164: PHONE, line: 'dial8', verified_at: iso(T0), created_at: iso(T0) })
    const stopped = await linked()
    stopped.tables.sms_message.push({ direction: 'in', kind: 'stop', phone_e164: PHONE, created_at: iso(T0) })
    for (const h of [taken, stopped]) {
      const f = finishing(h)
      expect(await finishSignup(h.db, h.token, { origin: ORIGIN }, f.deps)).toBe('not_usable')
      expect(f.makeAccount).not.toHaveBeenCalled()
      expect(await viewSignupLink(h.db, h.token, h.now())).toEqual({ state: 'gone' })
    }
  })

  it('an expired, unknown or badly shaped link, and the question’s own row, open nothing', async () => {
    const h = await linked()
    h.wait(SIGNUP_TTL_MS + 1)
    const f = finishing(h)
    for (const token of [h.token, 'A'.repeat(32), '../account']) {
      expect(await viewSignupLink(h.db, token, h.now())).toEqual({ state: 'gone' })
      expect(await finishSignup(h.db, token, { origin: ORIGIN }, f.deps)).toBe('not_usable')
    }
    expect(f.makeAccount).not.toHaveBeenCalled()
  })
})

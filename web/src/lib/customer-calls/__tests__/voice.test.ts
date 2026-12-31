import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CALL_SETTINGS, type CallSettings } from '../types'
import { NOW, SETTINGS, callRow } from './fixtures'

const m = vi.hoisted(() => ({ number: null as unknown, person: null as unknown, settings: {} as unknown, load: { live: 0, fromCaller: 0 }, used: 0, noSeat: false, open: vi.fn(), patch: vi.fn(async () => true), write: vi.fn(async () => true), finish: vi.fn(async () => 'message') }))
vi.mock('@/lib/customers/numbers', () => ({ findBusinessNumber: async () => m.number }))
vi.mock('@/lib/customers/store', () => ({ businessName: async () => 'Rugs & Sons' }))
vi.mock('@/lib/customers/slots', () => ({ bookingSetup: async () => ({ timeZone: 'America/New_York', rules: {} }) }))
vi.mock('@/lib/sms/store', () => ({ findBusinessPerson: async () => m.person }))
vi.mock('@/lib/billing/free-account.server', () => ({ lacksPaidSeat: async () => m.noSeat, closedToFreeAccount: async () => false }))
vi.mock('../after', () => ({ finishCall: m.finish }))
vi.mock('../store', () => ({ readCallSettings: async () => { if (m.settings instanceof Error) throw m.settings; return m.settings }, writeCallSettings: m.write, openCall: m.open, patchCall: m.patch, callLoad: async () => m.load, minutesUsed: async () => m.used, monthStart: () => '' }))

import { afterDial, answerRing, callerNumber, claimsCustomerLeg, codeIn, connectTwiml, customerTokenOf, takeCode, takeWords, voiceRoute } from '../voice'

const TOKEN = 'a'.repeat(64)
const env = { GPT_LIVE_API_KEY: 'k', GPT_LIVE_WEBHOOK_SECRET: 's', GPT_LIVE_TRUNK_SECRET: 'b'.repeat(32), MEETING_AGENT_SIP_URI: 'sip:proj_example@sip.api.openai.com;transport=tls' }
const ring = (over: Partial<CallSettings> = {}, e: Record<string, string> = env) => {
  m.settings = { ...SETTINGS, ...over }
  return answerRing({} as never, { to: '+13325550119', from: '+12125550147', callSid: 'CA1' }, { now: () => NOW, env: e })
}

beforeEach(() => {
  Object.assign(m, { number: { workspaceId: 'w', ownerUserId: 'u', phone: '+13325550119' }, person: null, load: { live: 0, fromCaller: 0 }, used: 0, noSeat: false })
  m.open.mockReset().mockResolvedValue({ id: 'c0000000-0000-4000-8000-000000000001', token: TOKEN, again: false, state: 'ringing' })
  m.finish.mockClear()
  m.write.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the answering number rings', () => {
  it('hands a customer to the voice, encrypted, with a few seconds to pick up and no recording', async () => {
    const out = (await ring())!
    expect(out.outcome).toBe('connect')
    expect(out.twiml).toContain(';transport=tls;secure=true?X-NI-Trunk=')
    expect(out.twiml).toContain(`&amp;X-NI-Customer=${TOKEN}`)
    expect(out.twiml).toMatch(/timeout="6"/)
    expect(out.twiml).toMatch(/voice\/after\?call=/)
    expect(out.twiml).not.toMatch(/record/i)
    expect(m.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'customer' }))
  })

  it('is a test when it is one of the business’s own people, even before calls are on', async () => {
    m.person = { userId: 'u' }
    expect((await ring({ on: false }))!.outcome).toBe('connect:test')
    expect(m.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'test' }))
  })

  it.each([
    ['off', { on: false }, (): void => {}],
    ['no_minutes', {}, (): void => void (m.used = 300)],
    ['no_seat', {}, (): void => void (m.noSeat = true)],
    ['busy', {}, (): void => void (m.load = { live: 3, fromCaller: 0 })],
    ['caller_limit', {}, (): void => void (m.load = { live: 0, fromCaller: 8 })],
  ] as const)('plays the plain message: %s', async (why, settings, arrange) => {
    arrange()
    const out = (await ring(settings))!
    expect(out.outcome).toBe(`plain:${why}`)
    expect(out.twiml).toContain('Thanks for calling Rugs &amp; Sons. We can&apos;t get to the phone right now.')
    expect(out.twiml).toContain('input="speech"')
    expect(out.twiml).not.toContain('<Dial')
  })

  it('plays it too when nothing is set up here, and when something breaks', async () => {
    expect((await ring({}, {}))!.outcome).toBe('plain:not_set_up')
    m.settings = new Error('down')
    const out = await answerRing({} as never, { to: '+13325550119', from: 'anonymous', callSid: 'CA2' }, { now: () => NOW, env })
    expect(out!.outcome).toBe('plain:error')
    expect(out!.twiml).toContain('<Say>')
  })

  it('knows nothing of a number that is no business’s', async () => {
    m.number = null
    expect(await ring()).toBeNull()
  })

  it('listens for the phone company’s code while the owner is linking it', async () => {
    expect((await ring({ code_until: new Date(NOW + 60_000).toISOString() }))!.twiml).toContain('speech dtmf')
    expect((await ring({ code_until: new Date(NOW - 1).toISOString() }))!.outcome).toBe('connect')
  })
})

it('the plain message plays when the voice never picked up, and only then', async () => {
  expect(await afterDial({} as never, callRow({ state: 'ringing' }), 'no-answer')).toContain('<Say>')
  expect(m.patch).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { token_hash: null }, ['ringing'])
  // The voice accepted just as the caller's wait ran out.
  m.patch.mockResolvedValueOnce(false)
  expect(await afterDial({} as never, callRow({ state: 'live' }), 'no-answer')).toContain('<Say>')
  expect(m.patch).toHaveBeenCalledWith(expect.anything(), expect.anything(), { state: 'ringing', session_id: null }, ['live'])
  expect(await afterDial({} as never, callRow({ state: 'live' }), 'completed')).not.toContain('<Say>')
  expect(await afterDial({} as never, callRow({ state: 'ended' }), 'completed')).not.toContain('<Say>')
})

it('words left after it become a message, at no minutes', async () => {
  m.settings = DEFAULT_CALL_SETTINGS
  await takeWords({} as never, callRow({ state: 'ringing' }), 'This is Dana, call me about two rugs')
  expect(m.finish).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ outcome: 'message', seconds: 0, details: expect.objectContaining({ message: 'This is Dana, call me about two rugs' }) }))
  await takeWords({} as never, callRow({ state: 'ringing' }), ' ')
  expect(m.finish).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ outcome: 'silent' }))
})

it('keeps the words before anything that can fail', async () => {
  m.settings = new Error('down')
  m.patch.mockClear()
  expect(await takeWords({} as never, callRow({ state: 'ringing' }), 'Call me about two rugs')).toContain('Thanks')
  expect(m.patch).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ outcome: 'message', turns: [{ who: 'caller', text: 'Call me about two rugs', ms: 0 }] }), ['ringing', 'live'])
})

it('a customer who calls while it listens for the code gets the plain message', async () => {
  m.settings = SETTINGS
  expect(await takeCode({} as never, callRow({ kind: 'code' }), 'hi, do you clean rugs?')).toContain('<Say>')
  expect(m.patch).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ kind: 'customer', details: expect.objectContaining({ message: 'hi, do you clean rugs?' }) }), ['ringing', 'live'])
})

it('a size is no code, and what they said first goes with what they say after', async () => {
  m.settings = SETTINGS
  expect(await takeCode({} as never, callRow({ kind: 'code' }), 'I have an 8 by 10 rug')).toContain('<Say>')
  expect(await takeCode({} as never, callRow({ kind: 'code' }), ' 47')).not.toContain('<Say>')
  m.finish.mockClear()
  const before = { turns: [{ who: 'caller', text: 'I have an 8 by 10 rug', ms: 0 }], details: { message: 'I have an 8 by 10 rug' } }
  await takeWords({} as never, callRow({ state: 'ringing', ...before } as never), 'Dana, call me')
  expect(m.finish).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ outcome: 'message', details: expect.objectContaining({ message: 'I have an 8 by 10 rug Dana, call me' }) }))
  // A call that was put through and only failed to close keeps its words.
  expect(await afterDial({} as never, callRow({ state: 'ringing', ...before } as never), 'completed')).not.toContain('<Say>')
})

it('takes no hidden number, and none of the business’s own, for the caller’s', () => {
  expect(callerNumber('+12125550147', ['+13325550119', null])).toBe('+12125550147')
  for (const from of ['anonymous', '', '+266696687', '+7378742833', '+13325550119']) expect(callerNumber(from, ['+13325550119', null])).toBeNull()
})

it('hears a code said as digits or words', async () => {
  expect(codeIn('Your Google Voice code is 4 7. Again, your code is 47')).toBe('47')
  expect(codeIn('this is a call for you. four seven oh two')).toBe('4702')
  expect(codeIn('hello there')).toBeNull()
  m.settings = { ...SETTINGS, code_until: new Date(NOW + 1).toISOString() }
  await takeCode({} as never, callRow({ kind: 'code' }), 'code is 47')
  expect(m.write).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ code_until: null }))
  m.write.mockClear()
  await takeCode({} as never, callRow({ kind: 'customer' }), 'code is 47')
  expect(m.write).not.toHaveBeenCalled()
})

it('takes only a token of ours', () => {
  expect(customerTokenOf([{ name: 'x-ni-customer', value: TOKEN }])).toBe(TOKEN)
  expect(customerTokenOf([{ name: 'X-NI-Customer', value: 'nope' }])).toBeNull()
  expect(claimsCustomerLeg([{ name: 'x-ni-customer' }])).toBe(true)
  expect(() => connectTwiml(voiceRoute(env)!, 'x', 'c')).toThrow()
  expect(voiceRoute({ ...env, GPT_LIVE_TRUNK_SECRET: 'not hex' })).toBeNull()
})

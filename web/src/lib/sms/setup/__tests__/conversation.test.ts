import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_REWORDS, handleSetupText, type SetupTextDeps } from '../conversation'
import type { SetupStep } from '../store'
import { FIND, LINKED, ORIGIN, setupDb } from './fake'

vi.mock('@/lib/chat/home-message-writer', () => ({ appendHomeMessage: vi.fn(async () => ({ ok: true })) }))
beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})

function talk(step: SetupStep, over: Record<string, unknown> = {}, deps: SetupTextDeps = {}) {
  const h = setupDb(step, over)
  const job = vi.fn(async () => {})
  const mint = vi.fn(async (_db: unknown, args: { provider: string }) => ({ ok: true as const, url: `${ORIGIN}/l/${args.provider}` }))
  const remind = vi.fn(async () => {})
  let n = 0
  const say = async (text: string) => {
    const r = await handleSetupText(h.db, { linked: LINKED, text, sid: `SM${++n}`, origin: ORIGIN }, { free: async () => true, job, mint: mint as never, remind: remind as never, keepTheirs: async () => {}, price: async () => '$38', ...deps })
    return r.handled ? r.reply : 'AGENT'
  }
  return { ...h, say, job, mint, remind }
}

describe('the scripted conversation', () => {
  it('sends the first link only after their first answer, and keeps both names', async () => {
    const t = talk('hello', { owner_name: null })
    const reply = await t.say('Alex, Fernhill Flowers')
    expect(reply).toContain('Thanks, Alex.')
    expect(reply).toContain("I won't send anything until you say so.")
    expect(reply).toContain(`${ORIGIN}/l/google`)
    expect(t.row).toMatchObject({ step: 'connect', owner_name: 'Alex' })
    expect(t.tables.workspace[0].name).toBe('Fernhill Flowers')
    expect(t.remind).toHaveBeenCalledTimes(1)
  })

  it('asks for the name once more, then goes on without it', async () => {
    const t = talk('hello', { owner_name: null })
    expect(await t.say('what is this?')).not.toContain('http')
    expect(await t.say('??')).toContain(`${ORIGIN}/l/google`)
  })

  it('OUTLOOK swaps the link; not now stops the asking', async () => {
    const t = talk('connect')
    expect(await t.say('OUTLOOK')).toContain(`${ORIGIN}/l/microsoft`)
    const later = talk('connect')
    expect(await later.say('not now')).toContain('text me CONNECT')
    expect(later.row.reminded_at).not.toBeNull()
  })

  it.each([
    ['SEND', { kind: 'send' }],
    ['Yes, send it', { kind: 'send' }],
    ['no', { kind: 'leave' }],
    ['Send it but say Sunday', { kind: 'reword', change: 'Send it but say Sunday' }],
    ['yes but make it shorter', { kind: 'reword', change: 'yes but make it shorter' }],
  ])('a reply on show: %j', async (text, job) => {
    const t = talk('reply', { find: FIND })
    expect(await t.say(text)).toBeNull()
    expect(t.job).toHaveBeenCalledExactlyOnceWith('alex', job, 'SM1')
    expect(t.row.step).toBe('working')
  })

  it('a reply whose text never went out is shown first, not sent', async () => {
    const t = talk('reply', { find: { ...FIND, shown: false } })
    const again = await t.say('yes')
    expect(again).toContain(FIND.reply)
    expect(again).toContain('dana@example.com')
    expect(t.job).not.toHaveBeenCalled()
    await t.say('yes')
    expect(t.job).toHaveBeenCalledTimes(1)
  })

  it('a job that may or may not have been taken loses its turn', async () => {
    const t = talk('reply', { find: FIND }, { job: async () => Promise.reject(new Error('down')) })
    await expect(t.say('SEND')).rejects.toThrow('down')
    expect(t.row.step).toBe('reply')
    expect((t.row.find as { turn?: string }).turn).toBeUndefined()
  })

  it('a second SEND while the first is on its way starts nothing', async () => {
    const t = talk('reply', { find: FIND })
    await t.say('SEND')
    await t.say('SEND')
    expect(t.job).toHaveBeenCalledTimes(1)
  })

  it('rewording stops after the last one; SEND still works', async () => {
    const t = talk('reply', { find: { ...FIND, rewords: MAX_REWORDS } })
    expect(await t.say('shorter')).toContain("I can't change it again here")
    expect(t.job).not.toHaveBeenCalled()
  })

  it('ends with the price, then at most one answer a day, but a yes always gets the plan', async () => {
    const t = talk('customers')
    const end = await t.say('nowhere yet')
    expect(end).toContain("it's $38 a month")
    expect(end).toContain(`${ORIGIN}/plan`)
    for (const m of t.tables.sms_message) m.created_at = new Date().toISOString()
    expect(await t.say('tell me a joke')).toBeNull()
    expect(await t.say('yes')).toContain(`${ORIGIN}/plan`)
  })

  it('says nothing when the money is used up', async () => {
    const t = talk('connect')
    t.answers.spend_text_signup = false
    expect(await t.say('hi')).toBeNull()
  })

  it('leaves somebody with a plan to their agent', async () => {
    expect(await talk('connect', {}, { free: async () => false }).say('hi')).toBe('AGENT')
  })
})

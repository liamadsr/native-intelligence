import { describe, expect, it, vi } from 'vitest'
import { leadNudgePass, withinLeadHours } from '../notify'
import { contact, deal, lead, later, leadsDb, T0, WS } from './fixtures'

const setup = (row = lead(), settings: Record<string, unknown> = {}, status?: string) => {
  const { db, tables } = leadsDb({ contact: [contact()], lead: [row], workspace: [{ id: WS, settings: { leads: settings } }] })
  const notify = vi.fn(async () => true)
  const pass = (minutes: number, zone = 'America/Denver') =>
    leadNudgePass(db, {
      notify: notify as never,
      timeZone: async () => zone,
      dealsOf: (async () => ({ deals: new Map(status ? [['c-dana', deal({ status })]] : []), pipelines: [] })) as never,
      now: new Date(later(minutes)),
    })
  return { tables, notify, pass }
}
const types = (notify: ReturnType<typeof vi.fn>) => notify.mock.calls.map((c) => (c[0] as { type: string }).type)

// T0 is 08:00 in Denver.
describe('the nudge', () => {
  it('tells a new lead once, then once more after 2 hours with no answer', async () => {
    const { notify, pass } = setup()
    await pass(5)
    await pass(10)
    await pass(119)
    expect(types(notify)).toEqual(['lead_new'])
    await pass(120)
    await pass(125)
    expect(types(notify)).toEqual(['lead_new', 'lead_waiting'])
    expect(notify.mock.calls[1]).toMatchObject([{ title: 'Dana Whitlock has waited 2 h', body: 'Two wool rugs cleaned', targetType: 'contact', targetId: 'c-dana', recipientId: 'member-ana' }])
  })

  it('a notice that could not be written is told on the next pass', async () => {
    const { notify, pass, tables } = setup()
    notify.mockResolvedValueOnce(false)
    await pass(5)
    expect(tables.lead[0].notified_at).toBeNull()
    await pass(10)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(tables.lead[0].notified_at).toBeTruthy()
  })

  it('goes by the time the workspace set, and never when it is off', async () => {
    const quick = setup(lead({ notified_at: T0 }), { nudge_minutes: 30 })
    await quick.pass(30)
    expect(types(quick.notify)).toEqual(['lead_waiting'])
    const off = setup(lead({ notified_at: T0 }), { nudge_minutes: null })
    await off.pass(600)
    expect(off.notify).not.toHaveBeenCalled()
  })

  it('waits for the morning, and then says only that they waited', async () => {
    const { notify, pass, tables } = setup(lead({ waiting_since: later(-600) }))
    await pass(-60) // 07:00
    expect(notify).not.toHaveBeenCalled()
    expect(tables.lead[0].nudged_at).toBeNull()
    await pass(0)
    await pass(5)
    expect(types(notify)).toEqual(['lead_waiting'])
  })

  it('says nothing about an answered lead, or one whose deal is Won or Lost', async () => {
    const answered = setup(lead({ turn: 'theirs', waiting_since: null }))
    await answered.pass(300)
    const won = setup(lead(), {}, 'won')
    await won.pass(300)
    expect(answered.notify).not.toHaveBeenCalled()
    expect(won.notify).not.toHaveBeenCalled()
  })

  it('two passes at once tell it once', async () => {
    const { notify, pass } = setup(lead({ notified_at: T0 }))
    await Promise.all([pass(121), pass(121)])
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('the hours are the person’s own clock', () => {
    const hours = { hours_start: 8, hours_end: 21 }
    expect(withinLeadHours(hours, 'America/Denver', new Date(T0))).toBe(true)
    expect(withinLeadHours(hours, 'America/Los_Angeles', new Date(T0))).toBe(false)
    expect(withinLeadHours({ hours_start: 0, hours_end: 24 }, 'UTC', new Date('2026-12-28T00:10:00Z'))).toBe(true)
  })
})

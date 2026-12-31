import { describe, expect, it } from 'vitest'
import { leadGroupOf, pickLeadDeal } from '../deal'
import { bookingIsNew, DEFAULT_LEAD_SETTINGS, firstName, followUpLabel, lastInTouch, leadClock, leadSettingsFrom, parseLeadSettingsPatch, phoneKey, waitedFor } from '../types'
import { later, T0 } from './fixtures'

const at = (minutes: number) => Date.parse(later(minutes))

describe('the clock', () => {
  it('says how long in words', () => {
    expect([0, 39, 60, 128, 24 * 60, 3 * 24 * 60].map((m) => waitedFor(T0, at(m)))).toEqual(['less than a minute', '39 min', '1 h', '2 h 8 min', '1 day', '3 days'])
    // A clock a little behind the server's never counts backwards.
    expect(waitedFor(T0, at(-5))).toBe('less than a minute')
  })

  it('turns late at the workspace’s time, never when the reminder is off', () => {
    const yours = { group: 'yours' as const, waiting_since: T0 }
    expect(leadClock(yours, at(119), 120)).toEqual({ label: 'Waiting 1 h 59 min', tone: 'waiting' })
    expect(leadClock(yours, at(120), 120)?.tone).toBe('late')
    expect(leadClock(yours, at(5000), null)?.tone).toBe('waiting')
  })

  it('on their turn it is the follow-up date; closed says nothing', () => {
    const now = new Date(2026, 11, 28, 12).getTime()
    expect(followUpLabel(new Date(2026, 11, 29, 9).toISOString(), now)).toBe('Follow up tomorrow')
    expect(followUpLabel(new Date(2026, 11, 20).toISOString(), now)).toBe('Follow up today')
    expect(followUpLabel(new Date(2027, 0, 2).toISOString(), now)).toBe('Follow up Jan 2')
    expect(leadClock({ group: 'theirs', waiting_since: null, next_followup_at: new Date(2026, 11, 29, 9).toISOString() }, now, 120)?.tone).toBe('followup')
    expect(leadClock({ group: 'theirs', waiting_since: null, next_followup_at: null }, now, 120)).toBeNull()
    expect(leadClock({ group: 'closed', waiting_since: T0 }, now, 120)).toBeNull()
  })
})

describe('settings', () => {
  it('start on, with a nudge after 2 hours; a broken value is the default', () => {
    expect(leadSettingsFrom(null)).toEqual(DEFAULT_LEAD_SETTINGS)
    expect(DEFAULT_LEAD_SETTINGS).toMatchObject({ email: true, phone: true, nudge_minutes: 120 })
    expect(leadSettingsFrom({ leads: { nudge_minutes: 'soon', hours_start: 22, hours_end: 9, email: false } })).toEqual({ ...DEFAULT_LEAD_SETTINGS, email: false })
    expect(leadSettingsFrom({ leads: { nudge_minutes: null } }).nudge_minutes).toBeNull()
  })

  it('takes a change field by field, and refuses what makes no sense', () => {
    expect(parseLeadSettingsPatch({ nudge_minutes: 30 }, DEFAULT_LEAD_SETTINGS)).toEqual({ ok: true, next: { ...DEFAULT_LEAD_SETTINGS, nudge_minutes: 30 } })
    for (const bad of [{}, null, [], { nudge_minutes: 0 }, { email: 'yes' }, { hours_start: 21 }, { followup_days: 1.5 }]) expect(parseLeadSettingsPatch(bad, DEFAULT_LEAD_SETTINGS).ok).toBe(false)
  })
})

describe('the deal that stands for a lead', () => {
  const d = (status: 'open' | 'won' | 'lost', closed_at: string | null, updated_at = T0) => ({ status, closed_at, updated_at })
  it('is an open one first, else one closed since they got in touch', () => {
    expect(pickLeadDeal([d('won', later(5)), d('open', null)], T0)?.status).toBe('open')
    expect(pickLeadDeal([d('lost', later(5))], T0)?.status).toBe('lost')
    // An earlier job, closed before this request.
    expect(pickLeadDeal([d('won', later(-5))], T0)).toBeNull()
  })
  it('Won and Lost close the lead; else it is whose turn it is', () => {
    expect(leadGroupOf('yours', { status: 'won' })).toBe('closed')
    expect(leadGroupOf('theirs', { status: 'lost' })).toBe('closed')
    expect(leadGroupOf('yours', { status: 'open' })).toBe('yours')
    expect(leadGroupOf('theirs', null)).toBe('theirs')
  })
})

it('names and numbers', () => {
  expect(firstName('Dana Whitlock')).toBe('Dana')
  expect(firstName('(303) 555-0142')).toBe('(303) 555-0142')
  expect(phoneKey('+1 (303) 555-0142')).toBe(phoneKey('303.555.0142'))
  expect(phoneKey('555-0142')).toBeNull()
})

it('how and when they last got in touch, and a booking is new for a day', () => {
  const day = (d: number, h = 9) => new Date(2026, 11, d, h, 46)
  const now = day(28, 12).getTime()
  const said = (at: Date, last_source: 'phone' | 'text' = 'phone') => lastInTouch({ last_source, last_contact_at: at.toISOString() }, now).replace(/\u202f/g, ' ')
  expect(said(day(28))).toBe('Called today at 9:46 AM')
  expect(said(day(27), 'text')).toBe('Texted yesterday at 9:46 AM')
  expect(said(day(20))).toBe('Called Dec 20 at 9:46 AM')
  expect([bookingIsNew(day(28).toISOString(), now), bookingIsNew(day(27).toISOString(), now)]).toEqual([true, false])
})

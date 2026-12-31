import { describe, expect, it } from 'vitest'
import { alertDueAt, alertText, callSummary, outcomeOf } from '../after'
import { EMPTY_DETAILS, type CallDetails } from '../types'
import { ADDRESS, OPEN, RUGS, SETTINGS, TZ } from './fixtures'

const dana: CallDetails = { ...EMPTY_DETAILS, name: 'Dana Whitlock', address: ADDRESS, items: RUGS as never, total_cents: 69_000, fee_cents: 0, start: OPEN[0].start, end: OPEN[0].end, time_zone: TZ }
const call = { phone: '+12125550147', kind: 'pickup', settings: SETTINGS }

describe('the text about a call', () => {
  it('says the booking, and how to change it', () => {
    expect(alertText('booked', dana, call)).toBe(`New pickup booked. Dana Whitlock, Saturday, January 2, between 10 and 11 AM. ${ADDRESS}. Two wool rugs, $690 plus tax. If something's off, tell me what to change.`)
  })
  it('says why someone needs the owner, and the number', () => {
    const text = alertText('left', { ...dana, name: 'Victor Example', wait: 'too_far', start: null, end: null }, call)!
    expect(text).toContain('Victor Example called and needs you.')
    expect(text).toContain('further out than the agent can book')
    expect(text).toContain('(212) 555-0147')
  })
  it('says what else they wanted after a booking or a move, even with booking texts off', () => {
    const more = { ...dana, message: 'The last rug came back torn' }
    const off = { ...call, settings: { ...SETTINGS, text_booked: false } }
    expect(alertText('changed', more, call)).toContain('Also: The last rug came back torn.')
    expect(alertText('changed', more, off)).toContain('torn')
    expect(alertText('booked', more, off)).toContain('torn')
    expect(alertText('booked', dana, off)).toBeNull()
    expect(callSummary('changed', more, 'pickup')).toContain('torn')
  })
  it('is not sent for sales, silence or a hang-up, or when turned off', () => {
    for (const o of ['sales', 'silent', 'hung_up', 'code'] as const) expect(alertText(o, dana, call)).toBeNull()
    expect(alertText('booked', dana, { ...call, settings: { ...SETTINGS, text_booked: false, text_needs: false } })).toBeNull()
    expect(alertText('left', dana, { ...call, settings: { ...SETTINGS, text_needs: false } })).toBeNull()
  })
})

it('waits for the morning in quiet hours, on the business’s clock', () => {
  const q = { quiet_start: 21, quiet_end: 8 }
  const due = (iso: string, s: Parameters<typeof alertDueAt>[1] = q) => alertDueAt(Date.parse(iso), s, TZ)
  expect(due('2026-12-30T14:12:00Z')).toBe('2026-12-30T14:12:00.000Z')
  expect(due('2026-12-31T03:30:00Z')).toBe('2026-12-31T13:00:00.000Z')
  expect(due('2026-12-31T09:00:00Z')).toBe('2026-12-31T13:00:00.000Z')
  expect(due('2026-12-31T03:30:00Z', { quiet_start: null, quiet_end: null })).toBe('2026-12-31T03:30:00.000Z')
  // The night the clocks go back.
  expect(due('2027-11-07T02:30:00Z')).toBe('2027-11-07T13:00:00.000Z')
})

it('names a call by what happened on it', () => {
  expect(outcomeOf(null, [{ who: 'agent', text: 'Hi', ms: 0 }], EMPTY_DETAILS)).toBe('silent')
  expect(outcomeOf(null, [{ who: 'caller', text: 'Hi', ms: 0 }], EMPTY_DETAILS)).toBe('hung_up')
  expect(outcomeOf(null, [{ who: 'caller', text: 'Hi', ms: 0 }], dana)).toBe('left')
  expect(callSummary('booked', dana, 'pickup')).toContain('Dana asked about two wool rugs')
})

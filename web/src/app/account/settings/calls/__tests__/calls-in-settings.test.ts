/** Calls among Settings' groups: where it is, how it is found, and what its row says. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_CALL_SETTINGS } from '@/lib/customer-calls/types'
import { findSettings, placeOf, settingsAreas } from '../../settings-areas'
import { callsText } from '../../settings-values'

const areas = settingsAreas('Robin')
const said = (settings: Partial<typeof DEFAULT_CALL_SETTINGS>, over = {}) => callsText({ settings: { ...DEFAULT_CALL_SETTINGS, ...settings }, ready: true, minutes_used: 0, ...over })

describe('Calls in Settings', () => {
  it('is under Customers, after Leads, and is found by what people call it', () => {
    const customers = areas.find((a) => a.id === 'customers')!
    expect(customers.pages.map((p) => p.label)).toEqual(['Leads', 'Calls', 'Email and CRM'])
    expect(placeOf(areas, 'calls')?.area.id).toBe('customers')
    for (const words of ['calls', 'forwarding', 'answering number']) expect(findSettings(areas, words).map((h) => h.href)).toContain('/account/settings/calls')
  })

  it('never says it answers when it doesn’t', () => {
    expect(said({}).text).toBe('')
    expect(said({ forwarding: true, on: false }).text).toBe('Off')
    expect(said({ forwarding: true, on: true }).text).toBe('Answering')
    expect(said({ forwarding: true, on: true }, { ready: false })).toEqual({ text: 'Not answering', needsYou: true })
    expect(said({ forwarding: true, on: true }, { minutes_used: DEFAULT_CALL_SETTINGS.minutes_per_month })).toEqual({ text: 'Not answering', needsYou: true })
  })
})

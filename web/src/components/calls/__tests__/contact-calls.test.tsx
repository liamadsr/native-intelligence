// @vitest-environment jsdom
/** A caller's page: the booking, changing it, and telling them only by a press. */
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import { danaCall, danaDetails, mount, polyfill, stubServer, type Asked } from './harness'
import { ContactCalls, jobCalls } from '../contact-calls'
import type { CallDetails, ContactCall } from '@/lib/customer-calls/types'

const YES: CallDetails['read_back'] = { key: 'k', text: 'Saturday at 10.', ms: 80_000, yes: { words: 'Yes, that works', ms: 84_000 } }
const DAYS = [
  { day: '2099-01-03', label: 'Saturday, January 3', times: [{ start: '2099-01-03T15:00:00.000Z', end: '2099-01-03T16:00:00.000Z', label: '10 AM' }, { start: '2099-01-03T17:00:00.000Z', end: '2099-01-03T18:00:00.000Z', label: '12 PM' }] },
  { day: '2099-01-05', label: 'Monday, January 5', times: [{ start: '2099-01-05T20:00:00.000Z', end: '2099-01-05T21:00:00.000Z', label: '3 PM' }] },
]
const MOVED = { what: 'moved', from: danaDetails.start, to: DAYS[1].times[0].start, at: '2026-12-30T12:00:00.000Z', told: false } as const
const TELL = "Hi Dana, it's Bright Loom. I had to move your pickup."

let calls: ContactCall[]
let ui: ReturnType<typeof mount>
let server: ReturnType<typeof stubServer>
let post: (a: Asked) => unknown
beforeAll(polyfill)
beforeEach(() => {
  post = () => ({ ok: true })
  server = stubServer((a) => (a.method === 'POST' ? post(a) : a.url.includes('/contact/') ? { calls } : { time_zone: 'America/New_York', days: DAYS }))
  ui = mount()
})
afterEach(() => {
  ui.unmount()
  vi.unstubAllGlobals()
})
const open = async (...list: ContactCall[]) => {
  calls = list
  await ui.show(<ContactCalls contactId="c1" name="Dana Whitlock" />)
}
const actions = () => server.writes().map((a) => a.body)

describe('the booking', () => {
  it('is nothing for someone who never called', async () => {
    await open()
    expect(ui.host.innerHTML).toBe('')
  })

  it('says where, what and the price, and "said yes" only with the caller’s yes', async () => {
    await open(danaCall())
    expect(ui.text()).toContain('Saturday, January 3, between 10 and 11 AM')
    expect(ui.text()).toContain('210 West 78th Street, Apt 4B. Pickup is free here.')
    expect(ui.text()).toContain('Two wool rugs, an 8×10 and a 5×7')
    expect(ui.text()).toContain('$690 plus tax')
    expect(ui.text()).not.toContain('said yes')
    ui.unmount()
    ui = mount()
    await open(danaCall({ details: { ...danaDetails, read_back: { ...YES!, yes: undefined } } }))
    expect(ui.text()).not.toContain('said yes')
    ui.unmount()
    ui = mount()
    await open(danaCall({ details: { ...danaDetails, read_back: YES } }))
    expect(ui.text()).toContain('Your agent read this back, and Dana said yes. Nothing for you to do.')
  })

  it('doesn’t carry the yes over to a time the caller never heard', async () => {
    await open(danaCall({ details: { ...danaDetails, read_back: YES, after: { ...MOVED, told: true } } }))
    expect(ui.text()).not.toContain('said yes')
    expect(ui.text()).toContain('You moved it from Saturday at 10. Your calendar has the new time.')
  })

  it('has no buttons for people who can’t change it', async () => {
    await open(danaCall({ can_edit: false, tell: TELL }))
    for (const label of ['Move it', 'Fix a detail', 'Call it off', 'Text Dana']) expect(ui.button(label)).toBeUndefined()
  })
})

describe('changing it', () => {
  it('moves it to a picked time, then offers the words and sends nothing', async () => {
    await open(danaCall())
    await ui.press('Move it')
    expect(ui.text()).toContain('Booked now, 10 AM')
    // The database writes the same time another way: it is still not offered.
    expect(document.querySelector('input[aria-label="Saturday, January 3, 10 AM"]')).toBeNull()
    expect(document.querySelector('input[aria-label="Saturday, January 3, 12 PM"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Monday, January 5, 3 PM"]')!.click())
    calls = [danaCall({ tell: TELL, details: { ...danaDetails, after: { ...MOVED } } })]
    await ui.press('Move to Monday, 3 PM')
    expect(actions()).toEqual([{ action: 'move', start: '2099-01-05T20:00:00.000Z' }])
    expect(ui.text()).toContain('Text Dana the new time?')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('stays open and reads the times again when the time is gone', async () => {
    await open(danaCall())
    await ui.press('Move it')
    await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Monday, January 5, 3 PM"]')!.click())
    post = () => [409, { error: 'That time was just taken', code: 'SLOT_TAKEN' }]
    await ui.press('Move to Monday, 3 PM')
    expect(ui.text()).toContain('That time was just taken')
    expect(server.asked.filter((a) => a.method === 'GET' && a.url.endsWith('/booking'))).toHaveLength(2)
  })

  it('fixes only what was changed, and keeps it when it can’t be saved', async () => {
    await open(danaCall())
    await ui.press('Fix a detail')
    await ui.type('Where', '210 West 78th Street, Apt 4D')
    post = () => [409, { error: 'That booking just changed. Look again', code: 'CHANGED' }]
    await ui.press('Save')
    expect(actions()).toEqual([{ action: 'fix', address: '210 West 78th Street, Apt 4D' }])
    expect(ui.text()).toContain('That booking just changed')
    expect([...document.querySelectorAll('input')].some((i) => i.value.endsWith('Apt 4D'))).toBe(true)
  })

  it('calls it off only after a second press', async () => {
    await open(danaCall())
    await ui.press('Call it off')
    expect(ui.text()).toContain('Call off Dana’s pickup?')
    expect(ui.text()).toContain('Saturday at 10 comes off your calendar')
    expect(actions()).toEqual([])
    await ui.press('Call it off')
    expect(actions()).toEqual([{ action: 'cancel' }])
  })
})

describe('telling them', () => {
  const moved = (over: Partial<ContactCall> = {}) => danaCall({ tell: TELL, details: { ...danaDetails, after: { ...MOVED } }, ...over })

  it('texts exactly the words on screen, by the button', async () => {
    await open(moved())
    await ui.press('Edit')
    await ui.type('What to tell Dana', 'Monday at 3 instead?')
    expect(actions()).toEqual([])
    await ui.press('Text Dana')
    expect(actions()).toEqual([{ action: 'text', body: 'Monday at 3 instead?' }])
  })

  it('has no text button while texts aren’t allowed: call, copy, "I told them"', async () => {
    await open(moved({ can_text: false }))
    expect(ui.text()).toContain('Dana doesn’t know about Monday yet')
    expect(ui.button('Text Dana')).toBeUndefined()
    expect(ui.button('Call Dana')!.getAttribute('href')).toBe('tel:+19175550126')
    expect(ui.button('Copy the text')).toBeDefined()
    await ui.press('I told them')
    expect(actions()).toEqual([{ action: 'told' }])
  })

  it('says a text didn’t arrive and keeps the words', async () => {
    await open(moved())
    post = () => [409, { error: "The text didn't go. Call them, or copy the words and send them yourself", code: 'NOT_SENT' }]
    await ui.press('Text Dana')
    expect(ui.text()).toContain('Your text didn’t reach Dana')
    expect(ui.text()).toContain(TELL)
    expect(ui.button('Copy the words')).toBeDefined()
  })
})

describe('a job left for the owner', () => {
  const victor = (over: Partial<CallDetails> = {}) =>
    danaCall({ outcome: 'left', booking: null, details: { ...danaDetails, name: 'Victor Hale', address: '14 Grand Street, Newburgh', miles: 60, fee_cents: 5000, wait: 'too_far', ...over } })

  it('says why it waits, and books at a picked time', async () => {
    await open(victor())
    expect(ui.text()).toContain('about 60 miles out')
    expect(ui.text()).toContain('$690 plus tax, and $50 for the trip')
    await ui.press('Book it')
    await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Saturday, January 3, 12 PM"]')!.click())
    await ui.press('Book Saturday, 12 PM')
    expect(actions()).toEqual([{ action: 'book', start: '2099-01-03T17:00:00.000Z' }])
  })

  it('offers the promised time again when the booking couldn’t be saved', async () => {
    await open(victor({ wait: 'not_saved' }))
    expect(ui.text()).toContain('Victor isn’t booked yet')
    expect(ui.text()).toContain('told you’d confirm Saturday between 10 and 11')
    await ui.press('Book it now')
    expect(actions()).toEqual([{ action: 'book', start: danaDetails.start }])
  })
})

describe('which jobs show', () => {
  const now = Date.parse('2098-12-30T12:00:00Z')
  it('drops an old job once they called again about one, and shows a booking once', () => {
    const newer = danaCall({ id: 'new' })
    const older = danaCall({ id: 'old', outcome: 'left', booking: null })
    expect(jobCalls([newer, older, danaCall({ id: 'same-booking' })], now).map((c) => c.id)).toEqual(['new'])
    expect(jobCalls([danaCall({ id: 'q', outcome: 'question', booking: null }), older], now).map((c) => c.id)).toEqual(['old'])
  })
})

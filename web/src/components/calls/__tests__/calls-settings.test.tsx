// @vitest-environment jsdom
/** Settings › Calls: the five steps, forwarding, the code, and never saying it answers when it doesn't. */
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: said }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
import { STEPS_DONE, callsPage, mount, polyfill, stubServer, type Asked } from './harness'
import { CallsSettings } from '../calls-settings'
import { centsOf, pricesLine, tripLine } from '../calls-facts'
import { daysWords, rulesLine } from '../calls-rules'
import type { CallsPage } from '@/lib/customer-calls/types'

let page: CallsPage
let ui: ReturnType<typeof mount>
let server: ReturnType<typeof stubServer>
let refuse: ((a: Asked) => unknown) | null
const go = vi.fn()

/** A server that keeps what it is given, as the route does. */
const answer = (a: Asked) => {
  const no = refuse?.(a)
  if (no) return no
  if (a.url.endsWith('/number')) {
    page = { ...page, answering_number: '+13325550119' }
    return [201, { number: '+13325550119' }]
  }
  if (a.method === 'PATCH') {
    const { hours, steps, listen_for_code, base_address, ...fields } = a.body as Record<string, unknown>
    page = {
      ...page,
      hours: { ...page.hours, ...(hours as object) },
      settings: {
        ...page.settings,
        ...fields,
        steps: { ...page.settings.steps, ...(steps as object) },
        ...(listen_for_code ? { code_until: new Date(Date.now() + 600_000).toISOString() } : {}),
        ...(base_address ? { base: { address: String(base_address), lat: 40, lng: -74 } } : {}),
      },
    }
  }
  return page
}
beforeAll(polyfill)
beforeEach(() => {
  refuse = null
  said.error.mockClear()
  go.mockClear()
  server = stubServer(answer)
  ui = mount()
})
afterEach(() => {
  ui.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const open = async (p: CallsPage) => {
  page = p
  await ui.show(<CallsSettings onOpenSettings={go} />)
}
const step = (n: number) => document.querySelector(`[data-step="${n}"]`)!
const states = () => [1, 2, 3, 4, 5].map((n) => step(n).getAttribute('data-step-state'))

describe('the setup', () => {
  it('goes one step at a time, and shows the business’s own data with nothing made up', async () => {
    await open(callsPage())
    expect(states()).toEqual(['now', 'later', 'later', 'later', 'later'])
    expect(step(1).textContent).toContain('No prices yet')
    expect(ui.text()).not.toContain('Answering')
    expect(document.querySelector('[aria-label="Answer calls"]')).toBeNull()
    await ui.press('This is right')
    expect(server.writes().at(-1)!.body).toEqual({ steps: { facts: true } })
    expect(states()).toEqual(['done', 'now', 'later', 'later', 'later'])
    await ui.press('This is right')
    expect(states()).toEqual(['done', 'done', 'now', 'later', 'later'])
    expect(step(2).textContent).toContain('Every day, 9 AM to 5 PM, up to 4 pickups, 50 miles')
    await ui.press('Skip this')
    expect(states()).toEqual(['done', 'done', 'done', 'now', 'later'])
  })

  it('saves a price, and keeps what was typed when it can’t', async () => {
    await open(callsPage())
    await ui.press('Edit the price')
    await ui.type('What it’s for', 'Wool rug')
    await ui.type('Price in dollars', 'six')
    await ui.press('Save')
    expect(ui.text()).toContain('Write the price of Wool rug as a number')
    expect(server.writes()).toEqual([])
    await ui.type('Price in dollars', '6.50')
    refuse = (a) => a.method === 'PATCH' && [500, { error: 'Could not save the calls settings' }]
    await ui.press('Save')
    expect(ui.text()).toContain('Could not save the calls settings')
    expect(document.querySelector<HTMLInputElement>('[aria-label="Price in dollars"]')!.value).toBe('6.50')
    refuse = null
    await ui.press('Save')
    expect(server.writes().at(-1)!.body).toEqual({ prices: [{ what: 'Wool rug', cents: 650, per: 'item' }], plus_tax: true })
    expect(step(1).textContent).toContain('Wool rug: $6.50 each, plus tax.')
  })

  it('gets a number only when the button is pressed', async () => {
    await open(callsPage({ steps: STEPS_DONE }))
    expect(server.writes()).toEqual([])
    await ui.type('Area code', '332')
    expect(server.writes()).toEqual([])
    await ui.press('Get this number')
    expect(server.writes()).toEqual([{ url: '/api/account/calls/number', method: 'POST', body: { area_code: '332' } }])
    expect(states()).toEqual(['done', 'done', 'done', 'done', 'now'])
    expect(ui.text()).toContain('One step left')
  })

  it('says plainly when a number can’t be got here', async () => {
    await open(callsPage({ steps: STEPS_DONE }, { can_get_number: false }))
    expect(step(4).textContent).toContain('You can’t get a number here')
    expect(ui.button('Get this number')).toBeUndefined()
  })

  it('is read only for people who aren’t admins', async () => {
    await open(callsPage({}, { can_edit: false }))
    expect(ui.text()).toContain('Only workspace admins can change these.')
    for (const label of ['This is right', 'Edit the price', 'Skip this']) expect(ui.button(label)).toBeUndefined()
  })
})

describe('forwarding', () => {
  const ready = () => callsPage({ steps: STEPS_DONE, business_phone: '+16465550100' }, { answering_number: '+13325550119' })

  it('asks for the business’s number first', async () => {
    await open(callsPage({ steps: STEPS_DONE }, { answering_number: '+13325550119' }))
    await ui.type('The number your customers call', '6465550100')
    await ui.press('Save')
    expect(server.writes().at(-1)!.body).toEqual({ business_phone: '+16465550100' })
    expect(step(5).textContent).toContain('It forwards to(332) 555-0119')
  })

  it('turns on with "I called, and it works"', async () => {
    await open(ready())
    expect(ui.text()).toContain('Linked numbers')
    await ui.press('I called, and it works')
    expect(server.writes().at(-1)!.body).toEqual({ on: true, forwarding: true })
    expect(ui.text()).toContain('Answering (646) 555-0100')
    expect(ui.text()).toContain('12 calls this week: 5 booked, 4 left for you, 3 sales calls')
  })

  it('opens the forwarding steps again once it answers: the code from Google is asked for there', async () => {
    await open(ready())
    await ui.press('I called, and it works')
    expect(ui.text()).not.toContain('Listen for the code')
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Change forwarding"]')!.click())
    expect(ui.text()).toContain('Listen for the code')
  })

  it('never says it answers when the server didn’t turn it on', async () => {
    await open(ready())
    refuse = (a) => {
      if (a.method !== 'PATCH') return null
      page = { ...page, settings: { ...page.settings, forwarding: true } }
      return page
    }
    await ui.press('I called, and it works')
    expect(said.error).toHaveBeenCalledWith(expect.stringContaining('isn’t answering customers yet'))
    expect(ui.text()).toContain('Your agent isn’t answering')
    expect(document.querySelector('[aria-label="Answer calls"]')!.getAttribute('aria-checked')).toBe('false')
  })

  it('listens for the code only once asked, polls while it waits, and stops with the code', async () => {
    vi.useFakeTimers()
    await open(ready())
    const reads = () => server.asked.filter((a) => a.method === 'GET').length
    await act(async () => vi.advanceTimersByTimeAsync(9_000))
    expect(reads()).toBe(1)
    await ui.press('Listen for the code')
    expect(server.writes().at(-1)!.body).toEqual({ listen_for_code: true })
    expect(ui.text()).toContain('Waiting for the call')
    await act(async () => vi.advanceTimersByTimeAsync(3_000))
    expect(reads()).toBe(2)
    page = { ...page, settings: { ...page.settings, code_until: null }, code: { code: '48', at: new Date().toISOString() } }
    await act(async () => vi.advanceTimersByTimeAsync(3_000))
    expect(document.querySelector('[data-code-box="code"]')!.textContent).toContain('48')
    const after = reads()
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    expect(reads()).toBe(after)
  })
})

describe('once it is set up', () => {
  const on = (s = {}, over: Partial<CallsPage> = {}) => callsPage({ on: true, forwarding: true, steps: STEPS_DONE, business_phone: '+16465550100', ...s }, { answering_number: '+13325550119', ...over })

  it('says when the minutes are gone, and isn’t shown as answering then', async () => {
    await open(on({}, { minutes_used: 300 }))
    expect(ui.text()).toContain('Your agent has stopped answering')
    expect(ui.text()).toContain('You’ve used all 300 minutes')
    expect(ui.text()).not.toContain('Answering (646)')
    await ui.press('Add minutes')
    await ui.type('Minutes', '500')
    await ui.press('Save')
    expect(server.writes().at(-1)!.body).toEqual({ minutes_per_month: 500 })
    expect(ui.text()).toContain('Answering (646) 555-0100')
  })

  it('has a first day, and notices when nobody has called for days', async () => {
    await open(on({}, { last_customer_call_at: null }))
    expect(ui.text()).toContain('Ready when the phone rings')
    ui.unmount()
    ui = mount()
    await open(on({}, { last_customer_call_at: new Date(Date.now() - 5 * 86_400_000).toISOString() }))
    expect(ui.text()).toContain('No customer has called since')
    await ui.press('It’s just quiet')
    expect(Object.keys(server.writes().at(-1)!.body as object)).toEqual(['quiet_ok_until'])
  })

  it('goes back to what was saved when a change fails', async () => {
    await open(on())
    refuse = (a) => a.method === 'PATCH' && [500, { error: 'Could not save the calls settings' }]
    await ui.press('Book without asking you')
    expect(said.error).toHaveBeenCalledWith('Could not save the calls settings')
    expect(document.querySelector('[aria-label="Book without asking you"]')!.getAttribute('aria-checked')).toBe('true')
  })

  it('keeps at least one day', async () => {
    const p = on()
    await open({ ...p, hours: { ...p.hours, days: [1] } })
    await ui.press('Monday')
    expect(server.writes()).toEqual([])
    await ui.press('Tuesday')
    expect(server.writes()[0].body).toEqual({ hours: { days: [1, 2] } })
  })
})

describe('the words', () => {
  it('reads amounts and says the rules', () => {
    expect([centsOf('$1,200.50'), centsOf('6'), centsOf('6.505'), centsOf('-4'), centsOf('')]).toEqual([120_050, 600, null, null, null])
    expect(daysWords([1, 2, 3, 4, 5])).toBe('Monday to Friday')
    expect(daysWords([1, 3])).toBe('Monday, Wednesday')
    expect(rulesLine(callsPage())).toBe('Every day, 9 AM to 5 PM, up to 4 pickups, 50 miles')
    expect(pricesLine({ prices: [{ what: 'Wool rug', cents: 600, per: 'sqft' }], plus_tax: true })).toBe('Wool rug: $6 a square foot, plus tax. Length × width × $6.')
    expect(tripLine({ base: { address: 'Manhattan', lat: 0, lng: 0 }, free_miles: 30, fee_cents: 5000 })).toBe('Free within 30 miles of Manhattan. A flat $50 past that.')
  })
})

/** What the Calls screens' tests share: made-up data, a stubbed server and a place to render. */
import { vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DEFAULT_CALL_SETTINGS, EMPTY_DETAILS, type CallDetails, type CallSettings, type CallsPage, type ContactCall } from '@/lib/customer-calls/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** jsdom has none of these, and Radix's menus ask for them. */
export function polyfill() {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

export const callsPage = (settings: Partial<CallSettings> = {}, over: Partial<CallsPage> = {}): CallsPage => ({
  settings: { ...DEFAULT_CALL_SETTINGS, steps: { facts: false, rules: false, tried: false }, ...settings },
  can_edit: true,
  business_name: 'Bright Loom',
  owner_first_name: 'Liam',
  hours: { days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '17:00', slot_minutes: 60, lead_hours: 24, horizon_days: 21, kind: 'pickup' },
  answering_number: null,
  can_get_number: true,
  agent_number: '+12125550142',
  phone_linked: true,
  calendar: { connected: true, label: 'Google Calendar' },
  greeting: "Hi, thanks for calling Bright Loom. I'm the AI assistant here, and I take notes on the call. What can I help you with?",
  ready: true,
  can_try: true,
  week: { calls: 12, booked: 5, left: 4, sales: 3 },
  minutes_used: 41,
  last_customer_call_at: new Date().toISOString(),
  code: null,
  ...over,
})
export const STEPS_DONE = { facts: true, rules: true, tried: true }

export const danaDetails: CallDetails = {
  ...EMPTY_DETAILS,
  name: 'Dana Whitlock',
  address: '210 West 78th Street, Apt 4B',
  items: [
    { what: 'wool rug', quantity: 1, width: 8, length: 10 },
    { what: 'wool rug', quantity: 1, width: 5, length: 7 },
  ],
  total_cents: 69_000,
  miles: 3,
  start: '2099-01-03T15:00:00.000Z',
  end: '2099-01-03T16:00:00.000Z',
  time_zone: 'America/New_York',
}
export const danaCall = (over: Partial<ContactCall> = {}): ContactCall => ({
  id: 'call-1',
  state: 'ended',
  outcome: 'booked',
  started_at: new Date().toISOString(),
  seconds: 112,
  summary: 'Dana has two wool rugs to clean.',
  turns: [
    { who: 'agent', text: 'Hi, thanks for calling Bright Loom.', ms: 0 },
    { who: 'caller', text: 'Two wool rugs, please.', ms: 4000 },
  ],
  details: danaDetails,
  phone: '+19175550126',
  plus_tax: true,
  can_text: true,
  can_edit: true,
  tell: null,
  booking: { id: 'b1', starts_at: '2099-01-03T15:00:00+00:00', ends_at: danaDetails.end!, state: 'confirmed', address: danaDetails.address, on_calendar: true, kind: 'pickup' },
  ...over,
})

export interface Asked {
  url: string
  method: string
  body: unknown
}
/** The server: `answer` gives a body, or [status, body]. Every request is kept. */
export function stubServer(answer: (asked: Asked) => unknown) {
  const asked: Asked[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const a = { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined }
      asked.push(a)
      const out = answer(a)
      const [status, body] = Array.isArray(out) ? (out as [number, unknown]) : [200, out]
      return { ok: status < 400, status, json: async () => body }
    }),
  )
  return { asked, writes: () => asked.filter((a) => a.method !== 'GET') }
}

export function mount() {
  const host = document.body.appendChild(document.createElement('div'))
  const root: Root = createRoot(host)
  const all = () => document.body.textContent ?? ''
  const button = (label: string) => [...document.querySelectorAll<HTMLElement>('button, a')].filter((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label).at(-1)
  return {
    host,
    root,
    text: all,
    button,
    show: (node: React.ReactNode) => act(async () => root.render(node)),
    press: async (label: string) => {
      const b = button(label)
      if (!b) throw new Error(`no button "${label}" in: ${all()}`)
      await act(async () => b.click())
    },
    type: async (label: string, value: string) => {
      const field = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].find((f) => f.getAttribute('aria-label') === label || [...(f.labels ?? [])].some((l) => l.textContent?.includes(label)))
      if (!field) throw new Error(`no field "${label}"`)
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    unmount: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

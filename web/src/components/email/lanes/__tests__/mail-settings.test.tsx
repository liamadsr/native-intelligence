// @vitest-environment jsdom
/** Mail's settings: each switch saves by itself and goes back if it couldn't; a new lane says what fits before it is added. */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const errors = vi.hoisted(() => [] as string[])
vi.mock('@/lib/toast', () => ({ toast: { error: (t: string) => errors.push(t) } }))
const { MailSettings } = await import('../mail-settings')

let box: HTMLDivElement
let root: Root
let calls: Array<[string, string, unknown]>
let broken: boolean
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => {})
}
const button = (text: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === text || b.getAttribute('aria-label') === text) as HTMLButtonElement
const press = async (text: string) => {
  await act(async () => button(text).click())
  await settle()
}
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
beforeEach(async () => {
  errors.length = 0
  calls = []
  broken = false
  const settings = { tidy: true, junk: true, followup_days: 3 }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (init?.method) {
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      calls.push([init.method, url, body])
      if (broken) return json({ error: 'Not now' }, 500)
      if (url.endsWith('/fit')) return json({ fits: [{ id: 'a', account: 'box' }, { id: 'b', account: 'box' }], who: ['Owen Marsh', 'Paper Lane'], of: 9 })
      if (url.endsWith('/mail-settings')) return json({ settings: { ...settings, ...body } })
      return json({ ok: true })
    }
    if (url.includes('/lanes/team')) return json({ lane: { always: ['pat@personal.example'] } })
    const lane = (id: string, name: string) => ({ id, name, own: false, rule: null, always: 0 })
    return json({ settings, team_domain: 'fernhill.example', lanes: [lane('needs', 'Needs you'), lane('customers', 'Customers'), lane('team', 'Team'), lane('other', 'Everything else')] })
  }))
  box = document.createElement('div')
  document.body.append(box)
  root = createRoot(box)
  act(() => root.render(<MailSettings />))
  await settle()
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('a switch saves only itself, and goes back when it couldn’t', async () => {
  expect(box.textContent).toContain('Anyone at fernhill.example')
  await press('Archive receipts and updates')
  expect(calls[0]).toEqual(['PATCH', '/api/account/email/mail-settings', { tidy: false }])
  expect(button('Archive receipts and updates').getAttribute('aria-checked')).toBe('false')
  broken = true
  await press('Move junk to Spam')
  expect(button('Move junk to Spam').getAttribute('aria-checked')).toBe('true')
  expect(errors).toEqual(['Not now'])
})

it('a new lane counts what fits, and takes those emails with it', async () => {
  await press('Add a lane')
  await type(box.querySelector('input')!, 'Suppliers')
  const rule = box.querySelector('textarea')!
  await type(rule, 'Anyone we buy from')
  await act(async () => void rule.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  await settle()
  expect(box.textContent).toContain('2 emails from the last month fit, from Owen Marsh and Paper Lane.')
  await press('Add lane')
  expect(calls.at(-1)).toEqual(['POST', '/api/account/email/lanes', { name: 'Suppliers', rule: 'Anyone we buy from', threads: [{ id: 'a', account: 'box' }, { id: 'b', account: 'box' }] }])
})

it('one of the app’s lanes takes only who always goes there', async () => {
  await press('Change Team')
  const always = box.querySelector('textarea')!
  expect(always.value).toBe('pat@personal.example')
  await type(always, 'pat@personal.example\nnorthgate.example')
  await press('Save')
  expect(calls.at(-1)).toEqual(['PATCH', '/api/account/email/lanes/team', { always: ['pat@personal.example', 'northgate.example'] }])
})

// @vitest-environment jsdom
/** Settings › Leads opened by its own address, outside the app's settings window. */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/account/settings/leads' }))

import LeadsSettingsPage from '../page'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const settings = { email: true, phone: true, form: true, booking: true, text: true, notify_new: true, text_me: true, nudge_minutes: 120, followup_days: 2, hours_start: 8, hours_end: 21 }
const last = { phone: null, email: null, form: null, booking: null, text: null, manual: null }

let root: Root | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Settings › Leads by its own address', () => {
  it('opens, and its set-up buttons go to the settings page they name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ settings, can_edit: true, ways: { mailbox: null, number: null, own_form: false, booking_link: false, my_phone: null, last } })))
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(<LeadsSettingsPage />))
    const press = async (name: string) => {
      const button = [...host.querySelectorAll('button')].find((b) => b.textContent === name)
      expect(button, name).toBeDefined()
      await act(async () => button!.click())
    }
    await press('Connect email')
    expect(push).toHaveBeenLastCalledWith('/account/settings/integrations')
    await press('Set up the phone')
    expect(push).toHaveBeenLastCalledWith('/account/settings/phone')
  })
})

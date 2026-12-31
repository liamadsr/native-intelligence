// @vitest-environment jsdom
/** "Your website": the section on Availability, the three steps, and its page. Made-up people, no server. */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, polyfill, stubServer, type Asked } from '@/components/calls/__tests__/harness'
import type { WebsitePageView } from '@/lib/website-booking/types'

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const copied = vi.hoisted(() => [] as string[])
vi.mock('@/lib/clipboard', () => ({ copyTextToClipboard: async (words: string) => (copied.push(words), true) }))
const openAppPage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/navigation-events', async (real) => ({ ...(await real<object>()), openAppPage }))

import { endArrival, takeWebsiteFromAddress } from '../arrival'
import { WebsitePage } from '../website-page'
import { WebsiteSection } from '../website-section'
import { BOOKING, HOST, NOW, SECRETS, TIMES, coming, connection, fresh, heard, page, trouble } from './fixtures'

let ui: ReturnType<typeof mount>
let server: ReturnType<typeof stubServer>
let view: WebsitePageView
/** What a write or another read answers; undefined: the page. */
let answer: (a: Asked) => unknown

beforeEach(() => {
  polyfill()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
  copied.length = 0
  openAppPage.mockReset()
  answer = () => undefined
  view = page()
  server = stubServer((a) => answer(a) ?? (a.url.endsWith('/on') ? coming() : view))
  ui = mount()
})
afterEach(() => {
  ui.unmount()
  endArrival()
  localStorage.clear()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const isButtonFree = () => [...document.querySelectorAll('[data-website-page] button, [data-website-section] button, [role="switch"]')].filter((b) => b.textContent !== 'Availability').length === 0
const wrote = () => server.writes().map((a) => [a.method, a.url.replace('/api/account/', ''), a.body])
const toggle = (label: string) => act(async () => document.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`)!.click())

describe('the section on Availability', () => {
  it('asks for the booking hours first when there are none', async () => {
    view = page({ link: null, connection: null })
    await ui.show(<WebsiteSection onOpen={() => {}} />)
    expect(ui.button('Connect your website')).toBeUndefined()
    await ui.press('Set the hours')
    expect(openAppPage).toHaveBeenCalledWith('/account/settings/calls')
  })
  it('opens the page of a connected website', async () => {
    const open = vi.fn()
    await ui.show(<WebsiteSection onOpen={open} />)
    expect(ui.text()).toContain('Working')
    await act(async () => document.querySelector<HTMLElement>('[data-website-connected]')!.click())
    expect(open).toHaveBeenCalled()
  })
  it('has nothing to press for someone who can’t change it', async () => {
    view = page({ connection: null, can_edit: false })
    await ui.show(<WebsiteSection onOpen={() => {}} />)
    expect(ui.text()).toContain('Only workspace admins can connect it')
    expect(isButtonFree()).toBe(true)
  })
  it('says when it didn’t load', async () => {
    answer = () => [500, { error: 'Something went wrong' }]
    await ui.show(<WebsiteSection onOpen={() => {}} />)
    expect(ui.text()).toContain('didn’t load')
    answer = () => undefined
    await ui.press('Try again')
    expect(ui.text()).toContain(HOST)
  })
})

describe('connecting it', () => {
  const connect = async () => {
    view = page({ connection: null })
    answer = (a) => {
      if (a.method === 'POST' && a.url.endsWith('/website-booking')) {
        view = page({ connection: fresh() })
        return { ...SECRETS, page: view }
      }
    }
    await ui.show(<WebsiteSection onOpen={() => {}} />)
    await ui.press('Connect your website')
    await ui.type('Website address', HOST)
    await ui.press('Next')
  }
  it('keeps the server’s sentence and what was typed', async () => {
    view = page({ connection: null })
    answer = (a) => (a.method === 'POST' ? [400, { error: 'Write only the address, like brightloom.example' }] : undefined)
    await ui.show(<WebsiteSection onOpen={() => {}} />)
    await ui.press('Connect your website')
    await ui.type('Website address', 'not a site')
    await ui.press('Next')
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Write only the address, like brightloom.example')
    expect(document.querySelector<HTMLInputElement>('input[placeholder="yourbusiness.com"]')!.value).toBe('not a site')
  })
  it('shows the key and the secret only once, and puts them nowhere', async () => {
    const said = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')]
    await connect()
    expect(wrote()).toEqual([['POST', 'website-booking', { host: HOST, book_without_asking: true }]])
    expect(ui.text()).toContain(SECRETS.key)
    expect(ui.text()).toContain(SECRETS.secret)
    expect(ui.text()).toContain('only this once')
    await ui.press('Copy the key')
    await ui.press('Copy the signing secret')
    await ui.press('Copy the setup steps')
    expect(copied).toEqual([SECRETS.key, SECRETS.secret, SECRETS.steps])
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, server.asked, said.flatMap((s) => s.mock.calls.map(String))])
    expect(kept).not.toContain(SECRETS.key)
    expect(kept).not.toContain(SECRETS.secret)
    said.forEach((s) => s.mockRestore())
    // Closed and opened again: gone.
    await ui.press('Finish later')
    ui.unmount()
    ui = mount()
    await ui.show(<WebsitePage onBack={() => {}} />)
    await ui.press('Finish connecting')
    expect(ui.text()).not.toContain(SECRETS.key)
    expect(ui.text()).toContain('Its key ends in 4F2C')
    expect(ui.button('Make a new key')).toBeDefined()
  })
  it('waits for the website, makes the practice booking, shows what comes, and turns it on', async () => {
    await connect()
    expect(ui.text()).toContain(`Waiting to hear from ${HOST}`)
    expect(ui.button('Next')!.hasAttribute('disabled')).toBe(true)
    view = page({ connection: heard() })
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)))
    expect(ui.button('Next')!.hasAttribute('disabled')).toBe(false)
    const practice = connection().practice!
    answer = (a) => {
      if (a.url.endsWith('/practice')) return { practice }
      if (a.url.endsWith('/on') && a.method === 'POST') return { copied: 6, page: page() }
    }
    await ui.press('Next')
    expect(ui.text()).toContain('The practice booking worked')
    expect(ui.text()).toContain('6 pickups are already booked on your website')
    expect(ui.text()).toContain('None of them clash')
    await ui.press('See all 6')
    expect(ui.text()).toContain('Nadia Brooks')
    await ui.press('Turn it on')
    expect(wrote().slice(1)).toEqual([
      ['POST', 'website-booking/practice', undefined],
      ['POST', 'website-booking/on', undefined],
    ])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
  it('says why a practice booking failed, and can’t be turned on', async () => {
    view = page({ connection: heard() })
    answer = (a) => (a.url.endsWith('/practice') ? { practice: { ...connection().practice!, state: 'failed', error: 'It couldn’t hold a time' } } : undefined)
    await ui.show(<WebsitePage onBack={() => {}} />)
    await ui.press('Finish connecting')
    await ui.press('Next')
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('It couldn’t hold a time')
    expect(ui.button('Turn it on')).toBeUndefined()
    expect(ui.button('Try again')).toBeDefined()
  })
  it('names the ones that clash and doesn’t offer to turn it on', async () => {
    view = page({ connection: connection({ enabled: false }) })
    const all = coming()
    answer = (a) => (a.url.endsWith('/on') ? { ...all, clashes: 1, items: all.items.map((x, i) => ({ ...x, clash: i === 2 })) } : undefined)
    await ui.show(<WebsitePage onBack={() => {}} />)
    await toggle(`${HOST} books here`)
    expect(ui.text()).toContain('One of them has a time already taken here')
    expect(document.querySelector('[role="dialog"] li.flex.flex-wrap')!.textContent).toContain('Omar Haddad')
    expect(ui.button('Turn it on')).toBeUndefined()
    expect(ui.button('Look again')).toBeDefined()
  })
})

describe('its page', () => {
  const open = () => ui.show(<WebsitePage onBack={() => {}} />)
  it('shows how it is doing', async () => {
    await open()
    for (const words of ['Working', 'Read your open times 2 minutes ago. 9 pickups booked in December.', 'Ends in 4F2C, made December 12', 'Helen Osei booked Saturday, January 2 at 2 PM', 'To owner@brightloom.example']) expect(ui.text()).toContain(words)
    expect(ui.text()).not.toContain('Its own rules are different')
    expect(ui.text()).not.toContain('isn’t using this calendar yet')
  })
  it('says when the site isn’t switched over yet, and where its rules differ', async () => {
    view = page({ connection: connection({ site_mode: 'watch', differs: ['the days', '6 a day there, 4 here'] }) })
    await open()
    expect(ui.text()).toContain('Your website isn’t using this calendar yet')
    expect(ui.text()).toContain('6 a day there, 4 here')
  })
  it('saves a switch, and puts it back with the reason when it isn’t saved', async () => {
    await open()
    answer = (a) => (a.method === 'PATCH' ? [403, { error: 'Only the workspace owner or an admin can do that' }] : undefined)
    await toggle('An email for every booking')
    expect(wrote()).toEqual([['PATCH', 'website-booking', { email_owner: false }]])
    expect(document.querySelector('[role="switch"][aria-label="An email for every booking"]')!.getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('Only the workspace owner')
  })
  it('says which emails still come with the switch off', async () => {
    view = page({ connection: connection({ email_owner: false }) })
    await open()
    expect(ui.text()).toContain('You’ll still get one when two people have the same time, or your website stops answering')
  })
  it('asks before turning it off, and stays open when that fails', async () => {
    await open()
    await toggle(`${HOST} books here`)
    expect(ui.text()).toContain(`Stop booking through ${HOST}?`)
    expect(wrote()).toEqual([])
    answer = (a) => (a.method === 'DELETE' ? [500, { error: 'Something went wrong. Try again in a minute' }] : undefined)
    await ui.press('Turn it off')
    expect(ui.text()).toContain('Something went wrong. Try again in a minute')
    answer = (a) => (a.method === 'DELETE' ? { page: page({ connection: connection({ enabled: false }) }) } : undefined)
    await ui.press('Turn it off')
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(document.querySelector('[role="switch"][aria-label$="books here"]')!.getAttribute('aria-checked')).toBe('false')
  })
  it('makes a new key only after asking, and shows it once', async () => {
    await open()
    answer = (a) => (a.method === 'POST' ? SECRETS : undefined)
    await ui.press('Make a new key')
    expect(wrote()).toEqual([])
    await ui.press('Make a new key')
    expect(wrote()).toEqual([['POST', 'website-booking/key', undefined]])
    expect(ui.text()).toContain(SECRETS.key)
    await ui.press('Done')
    expect(ui.text()).not.toContain(SECRETS.key)
  })
  it('disconnects only after asking', async () => {
    await open()
    answer = (a) => (a.method === 'DELETE' ? page({ connection: null }) : undefined)
    await ui.press('Disconnect')
    expect(wrote()).toEqual([])
    await ui.press('Disconnect')
    expect(wrote()).toEqual([['DELETE', 'website-booking', undefined]])
    expect(ui.text()).toContain('No website connected')
  })
  it('reads the same with nothing to press for someone who can’t change it', async () => {
    view = page({ can_edit: false, connection: trouble({ site_mode: 'watch' }) })
    await open()
    expect(ui.text()).toContain('Only workspace admins can change these')
    expect(ui.text()).toContain('Your website hasn’t answered since 7:52 AM')
    expect([...document.querySelectorAll('button')].map((b) => b.textContent).filter((t) => t !== 'Availability' && !t!.includes('Helen Osei booked'))).toEqual([])
    expect(document.querySelector('[role="switch"]')).toBeNull()
  })
})

describe('when it stops answering', () => {
  it('says what that means, and copies a note without the key', async () => {
    view = page({ connection: trouble() })
    await ui.show(<WebsitePage onBack={() => {}} />)
    expect(ui.text()).toContain('It can take pickups for 12 hours')
    expect(ui.text()).toContain('One email is waiting on it: Helen Osei’s new time, Sunday at 1 PM.')
    await ui.press('Copy a note for whoever runs the site')
    expect(copied[0]).toContain(`${HOST} hasn’t answered its booking calendar since 7:52 AM`)
    expect(copied[0]).not.toContain('wk_')
  })
  it('says it has stopped once the 12 hours are over', async () => {
    view = page({ connection: trouble({ alone_until: '2026-12-31T13:00:00Z' }) })
    await ui.show(<WebsitePage onBack={() => {}} />)
    expect(ui.text()).toContain('It has stopped taking pickups')
  })
  it('asks for no words when there is no mailbox to send them from', async () => {
    view = page({ connection: trouble() })
    answer = (a) => (a.url === '/api/oauth/status' ? { accounts: [] } : undefined)
    await ui.show(<WebsitePage onBack={() => {}} />)
    await ui.press('Email Helen from here')
    expect(wrote()).toEqual([])
    expect(ui.text()).toContain('Connect your email')
  })
})

describe('from an owner’s email', () => {
  it('opens the picker for a booking with no contact', async () => {
    takeWebsiteFromAddress(new URLSearchParams(`page=availability&view=website&website=${BOOKING}&do=move`))
    answer = (a) => (a.url.endsWith('/times') ? TIMES : undefined)
    await ui.show(<WebsitePage onBack={() => {}} />)
    expect(ui.text()).toContain('Move this pickup')
    expect(server.asked.some((a) => a.url.endsWith(`website-bookings/${BOOKING}/times`))).toBe(true)
  })
  it('goes to the email settings', async () => {
    takeWebsiteFromAddress(new URLSearchParams('page=availability&view=website'), '#emails')
    await ui.show(<WebsitePage onBack={() => {}} />)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Change where the emails go')
  })
})

// @vitest-environment jsdom
/** A website booking on its customer's page: what it says, and that nothing goes out without a press. */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, polyfill, stubServer, type Asked } from '@/components/calls/__tests__/harness'
import type { ContactWebsiteBooking } from '@/lib/website-booking/types'

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const composer = vi.hoisted(() => ({ props: null as null | { draftKey: string; onSent: () => void; onClose: () => void } }))
vi.mock('@/components/email/email-composer', () => ({
  EmailComposer: (props: NonNullable<typeof composer.props>) => {
    composer.props = props
    return <div data-composer="">{props.draftKey}</div>
  },
}))
const openHomeThread = vi.hoisted(() => vi.fn())
vi.mock('@/lib/chat/home-thread-client', async (real) => ({ ...(await real<object>()), openHomeThread }))

import { readComposeDraft } from '@/lib/email/compose-drafts'
import { endArrival, takeWebsiteFromAddress } from '../arrival'
import { ContactWebsiteBookings } from '../contact-website-bookings'
import { BOOKING, HELEN, JOELS, NOW, OFFER, TIMES, calledOff, cancelledByHelen, helens, joels, movedByHelen, movedByOwner, notToldYet, waiting } from './fixtures'

let ui: ReturnType<typeof mount>
let server: ReturnType<typeof stubServer>
let bookings: ContactWebsiteBooking[]
let patch: (a: Asked) => unknown
const onFront = vi.fn()

beforeEach(() => {
  polyfill()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  onFront.mockReset()
  openHomeThread.mockReset()
  composer.props = null
  patch = () => ({ booking: bookings[0] })
  server = stubServer((a) => {
    if (a.method === 'PATCH') return patch(a)
    if (a.url.endsWith('/times')) return TIMES
    if (a.url === '/api/oauth/status') return { accounts: [{ id: 'm1', account_email: 'owner@brightloom.example', capability: 'email', is_enabled: true }] }
    return { bookings }
  })
  ui = mount()
})
afterEach(() => {
  ui.unmount()
  endArrival()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const open = async (...all: ContactWebsiteBooking[]) => {
  bookings = all
  await ui.show(<ContactWebsiteBookings contactId={HELEN} onFront={onFront} />)
}
const wrote = () => server.writes().map((a) => a.body)
const pick = (label: string) => act(async () => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!.click())

describe('what it says', () => {
  it('is nothing for someone who never booked there', async () => {
    await open()
    expect(document.querySelector('[data-website-bookings]')).toBeNull()
  })
  it.each([
    ['booked', helens(), ['Saturday, January 2, between 2 and 3 PM', 'Booked on your website', '(917) 555-0148, checked by text', 'Nothing for you to do. Helen can move or cancel it from the email.', '$522.60', 'On your calendar']],
    ['moved by them', movedByHelen(), ['Moved by Helen', 'Helen moved it from Saturday, January 2 at 2 PM. Nothing for you to do.']],
    ['moved by the owner', movedByOwner(), ['Moved', 'Saturday, January 2 at 2 PM is open again, here and on your website.']],
    ['cancelled by them', cancelledByHelen(), ['Was Saturday, January 2, 2 to 3 PM', 'Cancelled by Helen', 'A 7×8 rug and a 4×6 rug, $480 plus tax', 'That hour is open again']],
    ['called off', calledOff(), ['Called off by you', 'Your website emailed Helen at 8:42 AM.']],
    ['waiting', waiting(), ['Book Helen for Saturday at 2 PM?', 'Held until 8:41 AM tomorrow', 'Helen knows the time isn’t confirmed yet.']],
  ])('%s', async (_state, booking, words) => {
    await open(booking)
    for (const w of words) expect(ui.text()).toContain(w)
  })
  it('says "emailed" only when the website has said so', async () => {
    await open(calledOff(false))
    expect(ui.text()).toContain('Called off by you')
    expect(ui.text()).not.toMatch(/emailed Helen (at|that)/)
  })
  it.each([true, false])('says they don’t know yet while the website still owes the email (failing: %s)', async (failing) => {
    await open(notToldYet(failing))
    expect(ui.text()).toContain('Helen doesn’t know yet')
    expect(ui.text()).toContain(failing ? 'The email goes out when your website is back.' : 'Your website will email Helen the new time.')
    expect(ui.text()).not.toContain('emailed Helen the new time')
    expect(!!ui.button('Email Helen from here')).toBe(failing)
  })
  it('points at the question in the chat, and asks no second one', async () => {
    await open(waiting())
    for (const label of ['Book it', 'Turn it down', 'Move it', 'Call it off']) expect(ui.button(label)).toBeUndefined()
    await ui.press('Answer in your chat')
    expect(openHomeThread).toHaveBeenCalled()
    expect(wrote()).toEqual([])
  })
  it.each([helens(), joels(), notToldYet(true), cancelledByHelen(), waiting()])('has nothing to press for someone who can’t change it ($state)', async (b) => {
    const clash = b.clash && { ...b.clash, with: { ...b.clash.with!, contact_id: null } }
    await open({ ...b, clash, can_edit: false })
    expect(document.querySelectorAll('button')).toHaveLength(0)
    // The lead's own card stays: they may still answer there.
    expect(onFront).not.toHaveBeenCalledWith('clash')
  })
  it('folds what is over behind what is coming', async () => {
    await open(helens(), { ...cancelledByHelen(), id: JOELS })
    expect(document.querySelector('details')!.textContent).toContain('1 earlier booking from your website')
    expect(onFront).toHaveBeenLastCalledWith('booked')
  })
})

describe('changing it', () => {
  it('moves it to a picked time', async () => {
    await open(helens())
    await ui.press('Move it')
    expect(ui.text()).toContain('Move Helen’s pickup')
    expect(ui.text()).toContain('Booked now, 2 PM')
    expect(ui.text()).toContain('Your website emails Helen.')
    await pick('Sunday, January 3, 1 PM')
    patch = () => ({ booking: notToldYet(false) })
    await ui.press('Move to Sunday, 1 PM')
    expect(wrote()).toEqual([{ action: 'move', start: '2027-01-03T18:00:00.000Z' }])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.querySelector('[role="status"]')!.textContent).toBe('Moved to Sunday, January 3 at 1 PM')
  })
  it('keeps the reason on screen and reads the times again when the time is gone', async () => {
    await open(helens())
    await ui.press('Move it')
    await pick('Sunday, January 3, 1 PM')
    patch = () => [409, { error: 'Something else has that time. Pick another' }]
    await ui.press('Move to Sunday, 1 PM')
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Something else has that time. Pick another')
    expect(server.asked.filter((a) => a.url.endsWith('/times'))).toHaveLength(2)
  })
  it('calls it off only after a second press', async () => {
    await open(helens())
    await ui.press('Call it off')
    expect(ui.text()).toContain('Saturday at 2 PM opens up again, here and on your website.')
    expect(wrote()).toEqual([])
    patch = () => ({ booking: calledOff() })
    await ui.press('Call it off')
    expect(wrote()).toEqual([{ action: 'call_off' }])
    expect(ui.text()).toContain('Called off by you')
  })
})

describe('two people for one hour', () => {
  it('has both names and the written email, and sends nothing by itself', async () => {
    await open(joels())
    for (const w of ['Offer Joel Sunday at 1 PM?', 'Two pickups at one time', 'Dana Whitlock had that hour, booked by phone at 8:32 AM.', 'To joel@mail.example', 'Not confirmed']) expect(ui.text()).toContain(w)
    expect(document.body.textContent).toContain(OFFER)
    expect(wrote()).toEqual([])
    expect(onFront).toHaveBeenLastCalledWith('clash')
  })
  it('sends the words on screen', async () => {
    await open(joels())
    await ui.press('Edit')
    await ui.type('Email to Joel', 'Hi Joel, Sunday at 1?')
    patch = () => ({ booking: joels({ clash: { ...joels().clash!, text: 'Hi Joel, Sunday at 1?', sent_at: '2026-12-31T13:42:00Z' } }) })
    await ui.press('Email Joel')
    expect(wrote()).toEqual([{ action: 'send_offer', text: 'Hi Joel, Sunday at 1?' }])
    expect(ui.text()).toContain('You emailed Joel this at 8:42 AM')
    expect(ui.button('Email Joel')).toBeUndefined()
    expect(ui.button('Pick another time')).toBeDefined()
    expect(onFront).toHaveBeenLastCalledWith(null)
  })
  it('keeps the words when it can’t be sent', async () => {
    await open(joels())
    await ui.press('Edit')
    await ui.type('Email to Joel', 'Mine')
    patch = () => [502, { error: 'Your mailbox didn’t take it. Try again' }]
    await ui.press('Email Joel')
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Your mailbox didn’t take it. Try again')
    expect(document.querySelector('textarea')!.value).toBe('Mine')
  })
  it('takes both', async () => {
    await open(joels())
    patch = () => ({ booking: helens({ id: JOELS }) })
    await ui.press('Take both at 10 AM')
    expect(wrote()).toEqual([{ action: 'take_both' }])
  })
  it('picks another time for them', async () => {
    await open(joels())
    await ui.press('Pick another time')
    expect(ui.text()).not.toContain('Booked now')
    expect(ui.text()).toContain('Move Joel’s pickup')
  })
})

describe('writing from here instead', () => {
  it('opens the composer with the words, and leaves sending to the person', async () => {
    await open(notToldYet(true))
    const told = { ...notToldYet(true), unheard: null }
    patch = () => ({ booking: told, draft: { to: 'helen@mail.example', subject: 'Your rug pickup', text: 'Hi Helen,\n\nI had to move <it>.' } })
    await ui.press('Email Helen from here')
    await vi.waitFor(() => expect(document.querySelector('[data-composer]')).not.toBeNull())
    expect(wrote()).toEqual([{ action: 'tell_from_here' }])
    expect(server.asked.some((a) => a.url.includes('email/send'))).toBe(false)
    const draft = readComposeDraft(`website:${BOOKING}`)!
    expect(draft).toMatchObject({ mode: 'new', to: ['helen@mail.example'], subject: 'Your rug pickup' })
    expect(draft.html).toContain('&lt;it&gt;')
    // Closed without sending: the card says so, and still never says the website emailed them.
    await act(async () => composer.props!.onClose())
    expect(ui.text()).toContain('Your email to Helen isn’t sent yet.')
    expect(ui.text()).not.toContain('emailed Helen the new time')
    await ui.press('Open it')
    await act(async () => composer.props!.onSent())
    expect(ui.text()).not.toContain('isn’t sent yet')
    expect(wrote()).toHaveLength(1)
  })
  it('says when the website has told them already', async () => {
    await open(notToldYet(true))
    patch = () => [409, { error: 'Your website has told them already' }]
    await ui.press('Email Helen from here')
    expect(ui.text()).toContain('Your website has told them already')
    expect(document.querySelector('[data-composer]')).toBeNull()
  })
  it('writes to someone who cancelled without telling the website anything', async () => {
    await open(cancelledByHelen())
    await ui.press('Email Helen')
    await vi.waitFor(() => expect(document.querySelector('[data-composer]')).not.toBeNull())
    expect(wrote()).toEqual([])
  })
})

describe('from an owner’s email', () => {
  const come = (query: string) => takeWebsiteFromAddress(new URLSearchParams(`contact=${HELEN}&${query}`))
  it('goes to that booking’s card', async () => {
    come(`website=${BOOKING}`)
    await open(helens())
    expect(document.activeElement?.getAttribute('data-website-booking')).toBe(BOOKING)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
  it('opens the picker with do=move, once', async () => {
    come(`website=${BOOKING}&do=move`)
    await open({ ...helens(), id: JOELS }, helens())
    expect(ui.text()).toContain('Move Helen’s pickup')
    expect(server.asked.filter((a) => a.url.endsWith('/times')).map((a) => a.url)).toEqual([`/api/account/website-bookings/${BOOKING}/times`])
    ui.unmount()
    ui = mount()
    await open(helens())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
  it('opens nothing on a booking that can’t be moved', async () => {
    come(`website=${BOOKING}&do=move`)
    await open(cancelledByHelen())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})

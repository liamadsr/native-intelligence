import { afterEach, describe, expect, it, vi } from 'vitest'
import { deepLinkCard } from '@/app/account/(dashboard)/main-chat/main-chat-context'
import { arrivalFor, contactLink, endArrival, takeWebsiteFromAddress, websitePageLink } from '../arrival'
import { BOOKING, HELEN } from './fixtures'

const redirect = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', async (real) => ({ ...(await real<object>()), redirect }))

afterEach(endArrival)
const paramsOf = (link: string) => new URLSearchParams(link.split('?')[1])

describe('a contact’s address in an owner’s email', () => {
  it('opens the contact’s card, on the booking', async () => {
    const { default: ContactPage } = await import('@/app/account/contacts/[id]/page')
    await ContactPage({ params: Promise.resolve({ id: HELEN }), searchParams: Promise.resolve({ website: BOOKING, do: 'move' }) })
    const params = paramsOf(redirect.mock.lastCall![0] as string)
    takeWebsiteFromAddress(params)
    expect(deepLinkCard(params)).toMatchObject({ param: 'contact', request: { spec: { kind: 'record', record: { type: 'contact', id: HELEN } } } })
    // Nothing of it is left to act again.
    expect([...params.keys()]).toEqual(['contact'])
    expect(arrivalFor(HELEN)).toMatchObject({ bookingId: BOOKING, move: true })
    expect(arrivalFor(null)).toBeNull()
  })
  it('passes on ids and nothing else', () => {
    expect(contactLink('../admin', {})).toBe('/account')
    expect(contactLink(HELEN, { website: 'x&page=studio', do: 'move', evil: '1' })).toBe(`/account?contact=${HELEN}`)
    expect(contactLink(HELEN, { website: BOOKING, do: 'call_off' })).toBe(`/account?contact=${HELEN}&website=${BOOKING}`)
  })
  it('is forgotten after ten minutes', () => {
    takeWebsiteFromAddress(paramsOf(contactLink(HELEN, { website: BOOKING })), '', 0)
    expect(arrivalFor(HELEN, 9 * 60_000)).not.toBeNull()
    expect(arrivalFor(HELEN, 11 * 60_000)).toBeNull()
  })
})

describe('the "Your website" address', () => {
  it('opens Availability on it', () => {
    const params = paramsOf(websitePageLink({}))
    expect(deepLinkCard(params)).toMatchObject({ param: 'page', also: ['view'], request: { spec: { kind: 'availability', tab: 'website' } } })
  })
  it('carries a booking with no contact, and the email settings', () => {
    takeWebsiteFromAddress(paramsOf(websitePageLink({ booking: BOOKING, do: 'move' })), '#emails')
    expect(arrivalFor(null)).toMatchObject({ bookingId: BOOKING, move: true, emails: true })
  })
  it('opens the page alone for a tab it doesn’t have', () => {
    expect(deepLinkCard(new URLSearchParams('page=availability&view=nope'))!.request.spec).toEqual({ kind: 'availability', title: 'Availability' })
  })
})

/** Bookings made here: only someone the business is still winning goes on Leads. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const send = vi.hoisted(() => vi.fn(async () => ({ ids: [] })))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send, createFunction: vi.fn() } }))
import { bookingOffLeads, bookingOnLeads, linkBookingLead } from '../bookings'
import { ANA, contact, lead, leadsDb, WS } from './fixtures'

const FOR = '2027-01-02T15:00:00.000Z'
const call = (over = {}) => ({ ...linkBookingLead({ workspaceId: WS, hostUserId: ANA, contactId: null, guestName: 'Priya Raman', guestEmail: 'priya@example.com', guestPhone: null, title: 'Intro call', startsAt: FOR }), ...over })
beforeEach(() => void send.mockClear())

describe('a booking link’s booking', () => {
  it('puts a new person under Booked, and wins no deal', async () => {
    const { db, tables } = leadsDb()
    await bookingOnLeads(db, call())
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ source: 'booking', turn: 'theirs', waiting_since: null, booked_for: FOR, booked_what: 'Intro call' })
    expect(tables.data_row ?? []).toHaveLength(0)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('leaves out a colleague or a client who books a call', async () => {
    const { db, tables } = leadsDb({ contact: [contact({ id: 'c-1', email: 'priya@example.com', relationship_type: 'customer' })] })
    await bookingOnLeads(db, call({ contactId: 'c-1' }))
    expect(tables.lead).toHaveLength(0)
  })

  it('takes someone already on the list, whatever they are now', async () => {
    const { db, tables } = leadsDb({ contact: [contact({ relationship_type: 'customer' })], lead: [lead()] })
    await bookingOnLeads(db, call({ contactId: 'c-dana' }))
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ source: 'phone', later_sources: ['booking'], booked_for: FOR })
  })

  it('cancelled, it is no longer booked', async () => {
    const { db, tables } = leadsDb()
    await bookingOnLeads(db, call())
    await bookingOffLeads(db, { workspaceId: WS, userId: ANA, contactId: null, email: 'priya@example.com', phone: null, startsAt: FOR, kind: 'call' })
    expect(tables.lead[0].booked_for).toBeNull()
  })

  it('another booking of theirs, called off, leaves this one', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead({ turn: 'theirs', waiting_since: null, booked_for: FOR })] })
    await bookingOffLeads(db, { workspaceId: WS, userId: ANA, contactId: 'c-dana', email: null, phone: null, startsAt: '2026-12-31T15:00:00.000Z', kind: 'call' })
    expect(tables.lead[0].booked_for).toBe(FOR)
  })

  it('never throws: the booking stands without its lead', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(bookingOnLeads({ from: () => { throw new Error('down') } } as never, call())).resolves.toBeUndefined()
  })
})

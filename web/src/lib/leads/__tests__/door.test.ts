/** The one front door: one person, one row, whichever way they get in touch. */
import { describe, expect, it, vi } from 'vitest'
import { arriveAtDoor, cancelLeadBooking, takeArrival, type Arrival } from '../door'
import { ANA, contact, deal, later, lead, leadsDb, T0, WS, type Tables } from './fixtures'

const MARCUS = { name: 'Marcus Bell', email: 'marcus@example.com', phone: '+16465550117' }
const arrival = (over: Partial<Arrival> = {}): Arrival => ({ workspaceId: WS, userId: ANA, source: 'form', at: T0, person: MARCUS, request: 'One silk runner', ...over })
const setup = (tables: Tables = {}, status?: string) => {
  const s = leadsDb(tables)
  const win = vi.fn(async () => {})
  const dealsOf = (async (_db: unknown, _ws: unknown, leads: Array<{ contact_id: string }>) => ({ deals: new Map(status ? leads.map((l) => [l.contact_id, deal({ status })]) : []), pipelines: [] })) as never
  return { ...s, win, take: (a: Arrival) => takeArrival(s.db, a, { win: win as never, dealsOf }), arrive: (a: Arrival, arrived = vi.fn(async () => {})) => arriveAtDoor(s.db, a, { win: win as never, dealsOf, arrived }) }
}

describe('one row per person', () => {
  it('a form, then a text from the number they gave: one lead, both ways in, the clock from the first', async () => {
    const { take, tables } = setup()
    expect(await take(arrival())).toMatchObject({ outcome: 'new' })
    expect(await take(arrival({ source: 'text', at: later(28), person: { name: null, email: null, phone: '(646) 555-0117' }, request: 'Will coffee come out?', guestId: 'g-1' }))).toMatchObject({ outcome: 'again' })
    expect(tables.contact).toHaveLength(1)
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ source: 'form', later_sources: ['text'], turn: 'yours', waiting_since: T0, guest_id: 'g-1' })
    await take(arrival({ source: 'text', at: later(30), guestId: 'g-1', messageId: 'sms:2' }))
    expect(tables.lead[0].later_sources).toEqual(['text'])
  })

  it('what a stranger typed never changes a contact that was there', async () => {
    const { take, tables } = setup({ contact: [contact({ phone: '+16465550117' })] })
    await take(arrival())
    expect(tables.contact).toHaveLength(1)
    expect(tables.contact[0]).toMatchObject({ full_name: 'Dana Whitlock', email: null })
    expect(tables.lead[0]).toMatchObject({ reach_email: 'marcus@example.com' })
  })

  it('the same name on another number stays apart, and asks', async () => {
    const { take, tables } = setup({ contact: [contact({ id: 'c-old', full_name: 'Marcus Bell', phone: '+19175550100' })] })
    await take(arrival())
    expect(tables.contact).toHaveLength(2)
    expect(tables.lead[0].maybe_same_as).toBe('c-old')
  })

  it('a first name alone, or a contact the person can’t see, is not asked about', async () => {
    const first = setup({ contact: [contact({ id: 'c-old', full_name: 'Marcus' })] })
    await first.take(arrival({ person: { ...MARCUS, name: 'Marcus' } }))
    expect(first.tables.lead[0].maybe_same_as ?? null).toBeNull()
    const hidden = setup({ contact: [contact({ id: 'c-old', full_name: 'Marcus Bell', hidden: true })] })
    await hidden.take(arrival())
    expect(hidden.tables.lead[0].maybe_same_as ?? null).toBeNull()
  })

  it('someone whose lead is closed starts a new one', async () => {
    const { take, tables } = setup({ contact: [contact({ email: 'marcus@example.com' })], lead: [lead({ turn: 'theirs', waiting_since: null, source: 'phone' })] }, 'won')
    expect(await take(arrival({ at: later(60) }))).toMatchObject({ outcome: 'reopened' })
    expect(tables.lead[0]).toMatchObject({ source: 'form', later_sources: [], turn: 'yours', opened_at: later(60) })
  })
})

describe('bookings', () => {
  const FOR = '2027-01-02T15:00:00.000Z'
  const booking = (over: Partial<Arrival> = {}) => arrival({ source: 'booking', request: null, booked: { for: FOR, what: 'Two rugs', value: 480 }, ...over })

  it('is booked with nothing to answer, its deal won, and told of once', async () => {
    const { take, tables, win } = setup()
    await take(booking())
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', waiting_since: null, booked_for: FOR, booked_what: 'Two rugs' })
    expect(win).toHaveBeenCalledTimes(1)
    expect(await take(booking({ at: later(1) }))).toMatchObject({ outcome: 'seen' })
    expect(win).toHaveBeenCalledTimes(1)
  })

  it('settles the open request it came from; a message after it is your turn again', async () => {
    const { take, tables } = setup()
    await take(arrival())
    await take(booking({ at: later(10) }))
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ source: 'form', later_sources: ['booking'], turn: 'theirs', waiting_since: null })
    await take(arrival({ at: later(20), request: 'Can we move it?' }))
    expect(tables.lead[0]).toMatchObject({ turn: 'yours', waiting_since: later(20), booked_for: FOR })
  })

  it('cancelled by the customer leaves Booked', async () => {
    const { db, take, tables } = setup()
    await take(booking())
    await cancelLeadBooking(db, { workspaceId: WS, userId: ANA, email: 'marcus@example.com', phone: null, at: later(5) }).catch(() => null)
    expect(tables.lead[0].booked_for).toBeNull()
  })
})

describe('arriveAtDoor', () => {
  it('goes by the switch of its way in', async () => {
    const { arrive, tables } = setup({ workspace: [{ id: WS, settings: { leads: { form: false } } }] })
    expect(await arrive(arrival())).toBeNull()
    expect(tables.lead).toHaveLength(0)
  })

  it('an old customer’s text with no open lead makes none', async () => {
    const { arrive, tables } = setup({ contact: [contact({ phone: '+16465550117', relationship_type: 'customer' })] })
    expect(await arrive(arrival({ source: 'text', onlyIfOpen: true }))).toBeNull()
    expect(tables.lead).toHaveLength(0)
  })

  it('tells the person, unless they already know', async () => {
    const told = vi.fn(async () => {})
    await setup().arrive(arrival(), told)
    expect(told).toHaveBeenCalledTimes(1)
    const known = vi.fn(async () => {})
    const s = setup()
    await s.arrive(arrival({ told: true }), known)
    expect(known).not.toHaveBeenCalled()
    expect(s.tables.lead[0].texted_at).toBeTruthy()
  })
})

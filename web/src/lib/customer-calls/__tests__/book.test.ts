import { beforeEach, expect, it, vi } from 'vitest'
import { ADDRESS, OPEN, RUGS, SETTINGS, TZ } from './fixtures'

const m = vi.hoisted(() => ({ confirm: vi.fn(), move: vi.fn(), get: vi.fn(), insert: vi.fn(), quote: vi.fn(async () => null), create: vi.fn(async () => ({ id: 'ev-1' })), remove: vi.fn(async () => {}) }))
vi.mock('@/lib/integrations/calendar', () => ({ createCalendarEvent: m.create, deleteCalendarEvent: m.remove }))
vi.mock('@/lib/customers/booking', () => ({ confirmBooking: m.confirm }))
vi.mock('@/lib/customers/booking-changes', () => ({ rescheduleWithCalendar: vi.fn() }))
vi.mock('@/lib/customers/contacts', () => ({ upsertCustomerContact: async () => ({ id: 'p-1' }) }))
vi.mock('@/lib/customers/store', () => ({ BOOKING_SELECT: '', getBooking: m.get, insertBooking: m.insert, insertQuote: async () => ({ ok: true, quote: { id: 'q-1' } }), liveBookingsBetween: vi.fn(), moveBooking: m.move, updateQuote: m.quote }))
import { saveJob } from '../book'

const save = () => saveJob({} as never, { business: { workspaceId: 'w', ownerUserId: 'u' }, settings: SETTINGS, kind: 'pickup', timeZone: TZ, phone: () => '+12125550147' }, { slot: OPEN[0], name: 'Dana Whitlock', address: ADDRESS, items: RUGS, totalCents: 69_000, feeCents: 0 })
/** The shared confirm step: the event is written, then the booking isn't. */
const failsAfterTheEvent = async (_db: unknown, _args: unknown, deps: { createEvent: (...a: unknown[]) => Promise<unknown> }) => (await deps.createEvent('u', {}), { success: false, error: 'down' })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  m.insert.mockResolvedValue({ ok: true, booking: { id: 'b-1' } })
})

it('books', async () => {
  m.confirm.mockResolvedValue({ success: true })
  expect(await save()).toEqual({ status: 'booked', bookingId: 'b-1', quoteId: 'q-1', contactId: 'p-1' })
  expect(m.move).not.toHaveBeenCalled()
})

it('lets the time go, and takes the event off the calendar, when it could not be confirmed', async () => {
  m.confirm.mockImplementation(failsAfterTheEvent)
  m.move.mockResolvedValue({ id: 'b-1' })
  expect(await save()).toEqual({ status: 'failed' })
  expect(m.move).toHaveBeenCalledWith(expect.anything(), { workspaceId: 'w', bookingId: 'b-1', from: 'requested', to: 'cancelled' })
  expect(m.remove).toHaveBeenCalledWith('u', 'ev-1')
  expect(m.quote).toHaveBeenCalledWith(expect.anything(), 'w', 'q-1', { status: 'new' })
})

it('tries the cancel again, and leaves the event alone when nothing is known', async () => {
  const alert = vi.spyOn(console, 'error').mockImplementation(() => {})
  m.confirm.mockImplementation(failsAfterTheEvent)
  m.move.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ id: 'b-1' })
  expect((await save()).status).toBe('failed')
  expect(m.remove).toHaveBeenCalledOnce()
  m.move.mockRejectedValue(new Error('down'))
  m.get.mockRejectedValue(new Error('down'))
  expect((await save()).status).toBe('failed')
  expect(m.remove).toHaveBeenCalledOnce()
  expect(alert).toHaveBeenCalledWith(expect.stringContaining('ALERT'))
})

it('is booked when it was saved and only the answer was lost', async () => {
  m.confirm.mockImplementation(failsAfterTheEvent)
  m.move.mockResolvedValue(null)
  m.get.mockResolvedValue({ state: 'confirmed' })
  expect((await save()).status).toBe('booked')
  expect(m.remove).not.toHaveBeenCalled()
})

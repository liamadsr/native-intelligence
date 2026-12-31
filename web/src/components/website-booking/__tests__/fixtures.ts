/** Made-up people and a made-up business, for the "Your website" tests. */
import type { ComingBookings, ContactWebsiteBooking, WebsiteConnectionView, WebsitePageView } from '@/lib/website-booking/types'

/** Thursday, December 31, 8:43 AM in New York. */
export const NOW = Date.parse('2026-12-31T13:43:00Z')
export const ZONE = 'America/New_York'
export const HOST = 'brightloom.example'
export const HELEN = '11111111-1111-4111-8111-111111111111'
export const JOEL = '22222222-2222-4222-8222-222222222222'
export const DANA = '33333333-3333-4333-8333-333333333333'
export const BOOKING = '44444444-4444-4444-8444-444444444444'
export const JOELS = '55555555-5555-4555-8555-555555555555'

const line = (id: string, at: string, words: string, contact_id: string | null = null) => ({ id, at, words, contact_id })

export const connection = (over: Partial<WebsiteConnectionView> = {}): WebsiteConnectionView => ({
  id: 'c1',
  host: HOST,
  enabled: true,
  status: 'working',
  last_read_at: '2026-12-31T13:41:00Z',
  last_ok_at: '2026-12-31T13:40:00Z',
  failing_since: null,
  alone_until: null,
  book_without_asking: true,
  email_owner: true,
  owner_email: 'owner@brightloom.example',
  key_last4: '4F2C',
  key_made_at: '2026-12-12T15:00:00Z',
  booked: { count: 9, month: 'December' },
  lately: [
    line('l1', '2026-12-31T13:41:00Z', 'Helen Osei booked Saturday, January 2 at 2 PM', HELEN),
    line('l2', '2026-12-30T19:00:00Z', 'Nadia Brooks moved it from Saturday, January 2 at 9 AM to Sunday, January 3 at 11 AM'),
    line('l3', '2026-12-30T16:00:00Z', 'Samir Patel cancelled'),
    line('l4', '2026-12-29T16:01:00Z', 'Your website emailed Carla the new time'),
    line('l5', '2026-12-29T16:00:00Z', 'You moved Carla Reyes from Tuesday, January 5 at 9 AM to Wednesday, January 6 at 10 AM'),
  ],
  unheard: [],
  practice: { state: 'worked', at: '2026-12-12T15:10:00Z', start: '2027-01-03T20:00:00Z', moved_to: '2027-01-03T21:00:00Z', error: null },
  differs: [],
  site_mode: 'on',
  ...over,
})

/** After step 1: nothing heard from the site yet. */
export const fresh = (over: Partial<WebsiteConnectionView> = {}) =>
  connection({ enabled: false, status: 'waiting', last_read_at: null, last_ok_at: null, practice: null, site_mode: null, lately: [], booked: { count: 0, month: 'December' }, key_made_at: '2026-12-31T13:42:00Z', ...over })
/** The site has used its key. */
export const heard = (over: Partial<WebsiteConnectionView> = {}) => fresh({ last_read_at: '2026-12-31T13:42:30Z', site_mode: 'watch', ...over })

export const page = (over: Partial<WebsitePageView> = {}): WebsitePageView => ({
  can_edit: true,
  link: { id: 'k1', title: 'Rug pickup', hours: 'Every day, 9 AM to 5 PM, an hour each. Up to 4 a day, calls included.', per_day: 4 },
  connection: connection(),
  ...over,
})

export const SECRETS = { key: 'wk_made-up-key-for-tests-only-4F2C', secret: 'ws_made-up-secret-for-tests-only', steps: 'Connect brightloom.example to its booking calendar\n1. Add these settings to the website’s server' }

export const coming = (over: Partial<ComingBookings> = {}): ComingBookings => ({
  count: 6,
  clashes: 0,
  items: ['Helen Osei', 'Nadia Brooks', 'Omar Haddad', 'Carla Reyes', 'Samir Patel', 'Ines Duarte'].map((name, i) => ({ reference: `r${i}`, name, when: `Saturday, January ${[2, 9, 16, 23, 30][i % 5]} at ${i < 5 ? 2 : 4} PM`, clash: false })),
  ...over,
})

export const helens = (over: Partial<ContactWebsiteBooking> = {}): ContactWebsiteBooking => ({
  id: BOOKING,
  host: HOST,
  kind: 'Rug pickup',
  time_zone: ZONE,
  can_edit: true,
  state: 'booked',
  start: '2027-01-02T19:00:00.000Z',
  end: '2027-01-02T20:00:00.000Z',
  moved: false,
  cancelled_by: null,
  on_calendar: true,
  came_by: 'web',
  detail: {
    name: 'Helen Osei',
    email: 'helen@mail.example',
    phone: '+19175550148',
    phone_checked: true,
    address: '12 Sample Street, Apt 7A',
    note: 'There’s a doorman. The big rug is under the dining table.',
    lines: [
      { what: '7×8 rug, cleaning', detail: '56 sq ft', quantity: 1, cents: 33_600 },
      { what: '4×6 rug, cleaning', detail: '24 sq ft', quantity: 1, cents: 14_400 },
    ],
    subtotal_cents: 48_000,
    tax_cents: 4_260,
    total_cents: 52_260,
  },
  held_until: null,
  unheard: null,
  clash: null,
  events: [line('e2', '2026-12-31T13:41:30Z', 'Your website emailed Helen the booking'), line('e1', '2026-12-31T13:41:00Z', 'Helen booked Saturday, January 2 at 2 PM')],
  ...over,
})

const EMAILED_MOVE = line('e4', '2026-12-31T13:42:30Z', 'Your website emailed Helen the new time')
const OWNER_MOVED = line('e3', '2026-12-31T13:42:00Z', 'You moved it from Saturday, January 2 at 2 PM to Sunday, January 3 at 1 PM')
const SUNDAY = { start: '2027-01-03T18:00:00.000Z', end: '2027-01-03T19:00:00.000Z' }

export const movedByOwner = (over: Partial<ContactWebsiteBooking> = {}) => helens({ ...SUNDAY, moved: true, events: [EMAILED_MOVE, OWNER_MOVED, ...helens().events], ...over })
export const notToldYet = (failing: boolean) => movedByOwner({ unheard: { what: 'moved', failing }, events: [OWNER_MOVED, ...helens().events] })
export const movedByHelen = () => helens({ ...SUNDAY, moved: true, events: [EMAILED_MOVE, line('e3', '2026-12-31T13:42:00Z', 'Helen moved it from Saturday, January 2 at 2 PM to Sunday, January 3 at 1 PM'), ...helens().events] })
export const cancelledByHelen = () => helens({ state: 'cancelled', cancelled_by: 'customer', on_calendar: false, events: [line('e3', '2026-12-31T13:42:00Z', 'Helen cancelled'), ...helens().events] })
export const calledOff = (told = true) =>
  helens({ state: 'cancelled', cancelled_by: 'owner', on_calendar: false, events: [...(told ? [line('e4', '2026-12-31T13:42:30Z', 'Your website emailed Helen that it’s cancelled')] : []), line('e3', '2026-12-31T13:42:00Z', 'You called it off'), ...helens().events] })
export const waiting = () => helens({ state: 'waiting', on_calendar: false, held_until: '2027-01-01T13:41:00Z', events: [line('e1', '2026-12-31T13:41:00Z', 'Helen asked for Saturday, January 2 at 2 PM')] })

export const OFFER = 'Hi Joel,\n\nI’m sorry, someone else already had Saturday at 10 AM when your booking came in. Would Sunday, January 3, between 1 and 2 PM work instead?\n\nReply yes and it’s yours, or tell me a time that’s better.'
export const joels = (over: Partial<ContactWebsiteBooking> = {}): ContactWebsiteBooking =>
  helens({
    id: JOELS,
    state: 'clash',
    start: '2027-01-02T15:00:00.000Z',
    end: '2027-01-02T16:00:00.000Z',
    on_calendar: false,
    detail: { ...helens().detail, name: 'Joel Amari', email: 'joel@mail.example', phone: '+16465550171', address: '34 Sample Avenue, Apt 2F', note: null, lines: [{ what: '9×12 rug, cleaning', detail: '108 sq ft', quantity: 1, cents: 64_800 }], subtotal_cents: 64_800, tax_cents: 5_751, total_cents: 70_551 },
    clash: { with: { name: 'Dana Whitlock', by: 'phone', booked_at: '2026-12-31T13:32:00Z', contact_id: DANA }, taken_at: '2026-12-31T13:34:00Z', offer: SUNDAY.start, subject: 'Your pickup on Saturday at 10 AM', text: OFFER, to: 'joel@mail.example', sent_at: null },
    events: [line('j2', '2026-12-31T13:41:00Z', 'Joel’s time was taken by Dana Whitlock'), line('j1', '2026-12-31T13:34:00Z', 'Joel booked Saturday, January 2 at 10 AM, while your website couldn’t reach your calendar')],
    ...over,
  })

const day = (date: string, label: string, hours: number[]) => ({
  day: date,
  label,
  times: hours.map((h) => ({ start: `${date}T${String(h + 5).padStart(2, '0')}:00:00.000Z`, end: `${date}T${String(h + 6).padStart(2, '0')}:00:00.000Z`, label: `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` })),
})
export const TIMES = { time_zone: ZONE, days: [day('2027-01-02', 'Saturday, January 2', [9, 12, 14, 16]), day('2027-01-03', 'Sunday, January 3', [9, 10, 13, 15]), day('2027-01-04', 'Monday, January 4', [9, 11, 15, 16]), day('2027-01-05', 'Tuesday, January 5', [9, 10])] }

export const trouble = (over: Partial<WebsiteConnectionView> = {}) =>
  connection({ status: 'not_answering', last_read_at: '2026-12-31T12:52:00Z', failing_since: '2026-12-31T12:52:00Z', alone_until: '2027-01-01T00:52:00Z', unheard: [{ booking_id: BOOKING, contact_id: HELEN, name: 'Helen Osei', what: 'moved', when: 'Sunday at 1 PM' }], ...over })

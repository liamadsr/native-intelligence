/** A made-up rug cleaner, its open times, and a caller. */
import type { OpenSlot } from '@/lib/customers/types'
import { CallBrain, type BrainContext, type BrainDeps, type JobToBook, type Step, type TheirBooking } from '../brain'
import { DEFAULT_CALL_SETTINGS, type CallRow, type CallSettings } from '../types'
import { NOTHING_HEARD, type Heard } from '../understand'

export const TZ = 'America/New_York'
/** Wednesday, December 30, 2026, 9:12 in New York. */
export const NOW = Date.parse('2026-12-30T14:12:00Z')
/** Near the shop, and about 60 miles up the river. */
export const NEAR = { lat: 40.785, lng: -73.977, matched: '210 W 78TH ST' }
export const FAR = { lat: 41.61, lng: -74.01, matched: 'NEWBURGH' }

export const SETTINGS: CallSettings = {
  ...DEFAULT_CALL_SETTINGS,
  on: true,
  forwarding: true,
  prices: [{ what: 'Wool rug', cents: 600, per: 'sqft' }],
  plus_tax: true,
  never: ['Viscose'],
  answers: [{ topic: 'Viscose', text: 'Water can ruin it.' }],
  base: { address: '1 Example Street, New York, NY 10001', lat: 40.75, lng: -73.99 },
  free_miles: 10,
  fee_cents: 4000,
}

/** An hour's slot on a January day in New York. */
export const at = (day: number, hour: number): OpenSlot => {
  const start = new Date(Date.UTC(2027, 0, day, hour + 5)).toISOString()
  return { start, end: new Date(Date.parse(start) + 3_600_000).toISOString() } as OpenSlot
}
/** Saturday 10, 12 and 4; Sunday 1. */
export const OPEN = [at(2, 10), at(2, 12), at(2, 16), at(3, 13)]

export const RUGS = [
  { what: 'wool rug', width: 8, length: 10, quantity: 1 },
  { what: 'wool rug', width: 5, length: 7, quantity: 1 },
]
export const ADDRESS = '210 West 78th Street, Apt 4B, New York'

export function world(over: { settings?: Partial<CallSettings>; ctx?: Partial<BrainContext>; deps?: Partial<BrainDeps>; theirs?: TheirBooking } = {}) {
  const booked: JobToBook[] = []
  const moved: OpenSlot[] = []
  const deps: BrainDeps = {
    now: () => NOW,
    locate: async (a) => (/newburgh/i.test(a) ? FAR : NEAR),
    openSlots: async () => OPEN,
    book: async (job) => (booked.push(job), { status: 'booked', bookingId: 'b-1', quoteId: 'q-1' }),
    theirBooking: async () => over.theirs ?? null,
    move: async (_b, slot) => (moved.push(slot), 'moved'),
    ...over.deps,
  }
  const brain = new CallBrain({ settings: { ...SETTINGS, ...over.settings }, owner: 'Liam', kind: 'pickup', timeZone: TZ, leadHours: 24, horizonDays: 21, test: false, hasNumber: true, ...over.ctx }, deps)
  let ms = 0
  /** The caller says `words`, understood as `heard`; the agent has spoken since its last line. */
  const say = (words: string, heard: Partial<Heard>, spoke = true): Promise<Step> => {
    ms += 5_000
    return brain.next({ ...NOTHING_HEARD, ...heard }, ms, words, () => spoke)
  }
  const yes = (words = 'Yes') => say(words, { answer: 'yes', answerWords: words })
  return { brain, booked, moved, say, yes }
}

export const callRow = (over: Partial<CallRow> = {}): CallRow =>
  ({ id: 'c0000000-0000-4000-8000-000000000001', workspace_id: 'b1000000-0000-4000-8000-0000000000b1', user_id: '0a000000-0000-4000-8000-00000000000a', contact_id: null, booking_id: null, kind: 'customer', call_sid: 'CA1', caller_phone: '+12125550147', session_id: 'live_1', state: 'live', outcome: null, started_at: new Date(NOW).toISOString(), ended_at: null, seconds: 0, turns: [], details: null, summary: null, alert_text: null, alert_due_at: null, alerted_at: null, ...over }) as unknown as CallRow

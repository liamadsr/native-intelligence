/** The widget's calendar (src/lib/widget/events.ts): which events, and when it says it couldn't read them. */
import { describe, expect, it, vi } from 'vitest'
import { CALENDAR_NEEDS_SIGN_IN, CALENDAR_SKIPPED_SIGN_IN, NO_CALENDAR_PROVIDER, type CalendarEvent, type listCalendarEventsUnified } from '@/lib/integrations/calendar'
import { readWidgetEvents, widgetEvents } from '../events'

type ListEventsOptions = NonNullable<Parameters<typeof listCalendarEventsUnified>[1]>

const TZ = 'America/New_York'
// Friday 1 January 2027, 15:00 in New York.
const NOW = Date.parse('2027-01-01T20:00:00.000Z')
const event = (id: string, start: string, end: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, start, end, ...over })
const WHO = { userId: 'ana', workspaceId: 'w1' }

describe('which events', () => {
  it('not over yet, begun before the day after tomorrow in the person’s zone, soonest first', () => {
    const got = widgetEvents(
      [
        event('tomorrow late', '2027-01-02T23:30:00-05:00', '2027-01-03T00:30:00-05:00'),
        event('day after', '2027-01-03T00:00:00-05:00', '2027-01-03T01:00:00-05:00'),
        event('going on', '2027-01-01T14:00:00-05:00', '2027-01-01T16:00:00-05:00', { accountColor: '#123456' }),
        event('over', '2027-01-01T13:00:00-05:00', '2027-01-01T15:00:00-05:00'),
        event('called off', '2027-01-01T17:00:00-05:00', '2027-01-01T18:00:00-05:00', { status: 'cancelled' }),
      ],
      NOW,
      TZ,
    )
    expect(got.map((e) => e.id)).toEqual(['going on', 'tomorrow late'])
    expect(got[0]).toEqual({ id: 'going on', title: 'going on', start: '2027-01-01T19:00:00.000Z', end: '2027-01-01T21:00:00.000Z', all_day: false, color: '#123456' })
  })

  it('an all-day event is its days, and its end is the day after', () => {
    const got = widgetEvents(
      [
        event('yesterday', '2026-12-31', '2027-01-01', { isAllDay: true }),
        event('today', '2027-01-01', '2027-01-02', { isAllDay: true }),
        event('long', '2026-12-28', '2027-01-05', { isAllDay: true }),
        event('tomorrow', '2027-01-02', '2027-01-03'),
        event('later', '2027-01-03', '2027-01-04', { isAllDay: true }),
        event('the Mac’s midnight', '2027-01-02T05:00:00+00:00', '2027-01-03T05:00:00+00:00', { isAllDay: true }),
      ],
      NOW,
      TZ,
    )
    expect(got.map((e) => [e.id, e.start, e.end, e.all_day])).toEqual([
      ['long', '2026-12-28', '2027-01-05', true],
      ['today', '2027-01-01', '2027-01-02', true],
      ['tomorrow', '2027-01-02', '2027-01-03', true],
      ['the Mac’s midnight', '2027-01-02', '2027-01-03', true],
    ])
  })

  it('at most twenty', () => {
    expect(widgetEvents(Array.from({ length: 30 }, (_, i) => event(`e${i}`, '2027-01-01T22:00:00Z', '2027-01-01T23:00:00Z')), NOW, TZ)).toHaveLength(20)
  })
})

describe('reading them', () => {
  const soon = event('soon', '2027-01-01T22:00:00Z', '2027-01-01T23:00:00Z')
  const read = (calendar: (userId: string, options?: ListEventsOptions) => Promise<CalendarEvent[]>, timeoutMs?: number) => readWidgetEvents(WHO, { now: NOW, timeZone: TZ, calendar, timeoutMs })

  it('asks for the person’s calendars in the workspace, from now through tomorrow', async () => {
    const calendar = vi.fn(async () => [soon])
    expect(await read(calendar)).toHaveLength(1)
    expect(calendar).toHaveBeenCalledTimes(1)
    expect(calendar).toHaveBeenCalledWith('ana', expect.objectContaining({ workspaceId: 'w1', strict: true, includeMeetingLinks: true, timeMin: '2027-01-01T20:00:00.000Z', timeMax: '2027-01-03T05:00:00.000Z' }))
  })

  it('a provider that fails is null', async () => {
    expect(await read(async () => Promise.reject(new Error('Google Calendar API error: 503')))).toBeNull()
  })

  it('no calendar at all is an empty list', async () => {
    expect(await read(async (_user, o) => (o?.strict ? Promise.reject(new Error(NO_CALENDAR_PROVIDER)) : []))).toEqual([])
  })

  it('one account to sign in to again: the others still show; nothing else, null', async () => {
    const calendar = (events: CalendarEvent[], reason = CALENDAR_SKIPPED_SIGN_IN) => async (_user: string, o?: ListEventsOptions) => {
      if (o?.strict) throw new Error(CALENDAR_NEEDS_SIGN_IN)
      o?.onSkipped?.({ provider: 'google', reason })
      return events
    }
    expect(await read(calendar([soon]))).toHaveLength(1)
    expect(await read(calendar([]))).toBeNull()
    expect(await read(calendar([soon], 'Microsoft Calendar API error: 500'))).toBeNull()
  })

  it('a provider that hangs isn’t waited for', async () => {
    expect(await read(() => new Promise(() => {}), 5)).toBeNull()
  })
})

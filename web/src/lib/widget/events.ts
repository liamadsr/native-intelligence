/**
 * The widget's calendar: what isn't over yet, through the end of tomorrow.
 * Read the way the app's calendar reads it (listCalendarEventsUnified with
 * meeting links), for the key's person and workspace.
 *
 * Null means "couldn't be read", so the phone keeps what it had; no calendar
 * connected is an empty list. The first read is strict (any calendar that
 * fails is a failure). One that only says there is no calendar, or that an
 * account needs signing in again, is read again leniently: the other
 * calendars still show, as in the app. When an account needs signing in and
 * nothing else has an event, that is "couldn't be read" too.
 */
import { addDays, dayKey, localDate, zonedTime } from '@/lib/availability/zone'
import {
  CALENDAR_NEEDS_SIGN_IN,
  CALENDAR_SKIPPED_SIGN_IN,
  listCalendarEventsUnified,
  NO_CALENDAR_IN_WORKSPACE,
  NO_CALENDAR_PROVIDER,
  type CalendarEvent,
} from '@/lib/integrations/calendar'
import { widgetText } from './text'

export const WIDGET_EVENTS = 20
/** A provider slower than this is not waited for: the rest of the widget is ready. */
export const WIDGET_CALENDAR_MS = 10_000

export interface WidgetEvent {
  id: string
  title: string | null
  start: string
  end: string
  all_day: boolean
  color: string | null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const ORDINARY: ReadonlySet<string> = new Set([NO_CALENDAR_PROVIDER, NO_CALENDAR_IN_WORKSPACE, CALENDAR_NEEDS_SIGN_IN])

/** An instant, or the local day an all-day event names, as YYYY-MM-DD. */
function dayOf(value: string, timeZone: string): string | null {
  if (DATE.test(value)) return value
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return null
  // Calendar dates can reach here as UTC midnights; the desktop's Exchange rows are the Mac's own midnight.
  return at % 86_400_000 === 0 ? new Date(at).toISOString().slice(0, 10) : dayKey(localDate(at, timeZone))
}

/** The events the widget shows out of what was read: not over, begun by the end of tomorrow, soonest first. Pure. */
export function widgetEvents(events: readonly CalendarEvent[], now: number, timeZone: string): WidgetEvent[] {
  const today = localDate(now, timeZone)
  const todayKey = dayKey(today)
  const tomorrowKey = dayKey(addDays(today, 1))
  const until = zonedTime(addDays(today, 2), '00:00', timeZone)
  const shown: Array<{ at: number; event: WidgetEvent }> = []
  for (const e of events) {
    if (e.status === 'cancelled') continue
    const rest = { id: e.id, title: widgetText(e.title), color: e.accountColor || null }
    if (e.isAllDay || DATE.test(e.start)) {
      const start = dayOf(e.start, timeZone)
      // The day after the last one; an event without an end is its one day.
      const end = dayOf(e.end, timeZone)
      if (!start || start > tomorrowKey || (end && end > start ? end <= todayKey : start < todayKey)) continue
      const [y, m, d] = start.split('-').map(Number)
      shown.push({ at: zonedTime({ y, m, d }, '00:00', timeZone), event: { ...rest, start, end: end ?? start, all_day: true } })
      continue
    }
    const start = Date.parse(e.start)
    const end = Number.isFinite(Date.parse(e.end)) ? Date.parse(e.end) : start
    if (!Number.isFinite(start) || start >= until || end <= now) continue
    shown.push({ at: start, event: { ...rest, start: new Date(start).toISOString(), end: new Date(end).toISOString(), all_day: false } })
  }
  return shown
    .sort((a, b) => a.at - b.at)
    .slice(0, WIDGET_EVENTS)
    .map((s) => s.event)
}

type ReadCalendar = typeof listCalendarEventsUnified

async function read(userId: string, workspaceId: string, now: number, timeZone: string, calendar: ReadCalendar): Promise<WidgetEvent[] | null> {
  const options = {
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(zonedTime(addDays(localDate(now, timeZone), 2), '00:00', timeZone)).toISOString(),
    maxResults: 100,
    workspaceId,
    includeMeetingLinks: true,
  }
  try {
    return widgetEvents(await calendar(userId, { ...options, strict: true }), now, timeZone)
  } catch (err) {
    if (!(err instanceof Error) || !ORDINARY.has(err.message)) throw err
  }
  let failed = false
  let signIn = false
  const events = widgetEvents(
    await calendar(userId, {
      ...options,
      onSkipped: ({ reason }) => {
        if (reason === CALENDAR_SKIPPED_SIGN_IN) signIn = true
        else failed = true
      },
    }),
    now,
    timeZone,
  )
  return failed || (signIn && events.length === 0) ? null : events
}

/** The widget's events, or null when the calendar couldn't be read. Never throws. */
export async function readWidgetEvents(
  who: { userId: string; workspaceId: string },
  args: { now: number; timeZone: string; calendar?: ReadCalendar; timeoutMs?: number },
): Promise<WidgetEvent[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const slow = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), args.timeoutMs ?? WIDGET_CALENDAR_MS)
    })
    return await Promise.race([read(who.userId, who.workspaceId, args.now, args.timeZone, args.calendar ?? listCalendarEventsUnified), slow])
  } catch (err) {
    console.warn('[widget] calendar not read:', err instanceof Error ? err.message.slice(0, 160) : 'unknown')
    return null
  } finally {
    clearTimeout(timer)
  }
}

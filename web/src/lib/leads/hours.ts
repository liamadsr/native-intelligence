import type { LeadSettings } from './types'

/** Whether `now` is inside the hours, on a clock in `timeZone`. Pure. */
export function withinLeadHours(settings: Pick<LeadSettings, 'hours_start' | 'hours_end'>, timeZone: string, now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now))
  return hour >= settings.hours_start && hour < settings.hours_end
}

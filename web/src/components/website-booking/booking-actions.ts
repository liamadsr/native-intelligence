/** What an owner does with one website booking, and the open times for it. */
import type { OpenDay, OpenTimes, Picked } from '@/components/calls/times-picker'
import type { ContactWebsiteBooking } from '@/lib/website-booking/types'
import { ask, type Answer } from './api'

export type BookingAction = { action: 'move'; start: string } | { action: 'call_off' } | { action: 'take_both' } | { action: 'send_offer'; text: string }

export const act = (id: string, action: BookingAction): Promise<Answer<{ booking: ContactWebsiteBooking | null }>> => ask(`website-bookings/${id}`, 'PATCH', action)

export async function loadTimes(id: string): Promise<OpenTimes> {
  const out = await ask<{ time_zone: string; days: OpenDay[] }>(`website-bookings/${id}/times`)
  return out.ok ? { ok: true, timeZone: out.data.time_zone, days: out.data.days } : { ok: false, error: out.error ?? 'Your calendar couldn’t be read just now. Try again in a minute.' }
}

export async function saveMove(id: string, start: string, onBooking?: (booking: ContactWebsiteBooking | null) => void): Promise<Picked> {
  const out = await act(id, { action: 'move', start })
  // 409: something changed under it, so what is open may have too.
  if (!out.ok) return { ok: false, error: out.error, stale: out.status === 409 }
  onBooking?.(out.data.booking)
  return { ok: true }
}

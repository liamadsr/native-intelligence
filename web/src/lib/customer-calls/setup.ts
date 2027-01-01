/**
 * What a business's calls are answered with: its name, its owner's first
 * name, its rules, hours and zone. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { callerDisplayName } from '@/lib/calls/caller'
import { firstName } from '@/lib/calls/live-session'
import { bookingSetup, type BusinessBookingSetup } from '@/lib/customers/slots'
import { businessName } from '@/lib/customers/store'
import type { BrainContext } from './brain'
import type { Business } from './book'
import type { CustomerSession } from './session'
import { readCallSettings } from './store'
import type { CallSettings } from './types'

export interface CallSetup {
  business: Business
  name: string
  owner: string
  settings: CallSettings
  booking: BusinessBookingSetup
}

/** Throws on a failed read. */
export async function readCallSetup(db: SupabaseClient, business: Business): Promise<CallSetup> {
  const [settings, booking, name, owner] = await Promise.all([
    readCallSettings(db, business.workspaceId),
    bookingSetup(db, business),
    businessName(db, business.workspaceId),
    callerDisplayName(db, { userId: business.ownerUserId, workspaceId: business.workspaceId }),
  ])
  return { business, name, owner: firstName(owner) ?? 'the owner', settings, booking }
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const clock = (t: string) => {
  const h = Number(t.slice(0, 2))
  return `${h % 12 === 0 ? 12 : h % 12}${t.slice(3, 5) === '00' ? '' : t.slice(2, 5)} ${h < 12 ? 'AM' : 'PM'}`
}

/** "every day, 9 AM to 5 PM". Pure. */
export function hoursWords(rules: { bookingDays: number[]; bookingStart: string; bookingEnd: string }): string {
  const days = [...rules.bookingDays].sort()
  const key = days.join('')
  const said = key === '0123456' ? 'every day' : key === '12345' ? 'Monday to Friday' : days.map((d) => DAYS[d]).join(', ')
  return `${said || 'no days'}, ${clock(rules.bookingStart)} to ${clock(rules.bookingEnd)}`
}

export function sessionOf(s: CallSetup): CustomerSession {
  return { business: s.name, owner: s.owner, settings: s.settings, hours: hoursWords(s.booking.rules), kind: s.booking.rules.bookingKind }
}

export function brainContext(s: CallSetup, call: { test: boolean; hasNumber: boolean }): BrainContext {
  const { rules, timeZone } = s.booking
  return { settings: s.settings, owner: s.owner, kind: rules.bookingKind, timeZone, leadHours: rules.leadHours, horizonDays: rules.horizonDays, ...call }
}

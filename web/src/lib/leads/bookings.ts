/**
 * Bookings made here, on Leads: a booking link's, and a customer's job. Only
 * someone the business is still winning goes on the list: a colleague or a
 * client who books a call with a link is not a new lead. Best effort: a
 * booking never fails for its lead.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { arriveAtDoor, cancelLeadBooking } from './door'
import { leadOfContact } from './store'

export interface BookedHere {
  workspaceId: string
  userId: string
  contactId: string | null
  name: string | null
  email: string | null
  phone: string | null
  what: string
  startsAt: string
  /** `call`: a meeting by link, which wins nothing yet. `job`: the work itself. */
  kind: 'call' | 'job'
  /** Booked on a phone call the agent answered, not on the website. */
  byPhone?: boolean
  /** The person already knows (they said yes to it, or were told of the move). */
  told?: boolean
}

export async function bookingOnLeads(db: SupabaseClient, b: BookedHere): Promise<void> {
  try {
    if (b.contactId) {
      const { data } = await db.from('contact').select('relationship_type').eq('id', b.contactId).maybeSingle()
      const lead = (data as { relationship_type: string | null } | null)?.relationship_type === 'lead'
      if (!lead && !(await leadOfContact(db, b.contactId))) return
    }
    await arriveAtDoor(db, {
      workspaceId: b.workspaceId,
      userId: b.userId,
      source: b.byPhone ? 'phone' : 'booking',
      at: new Date().toISOString(),
      person: { contactId: b.contactId, name: b.name, email: b.email, phone: b.phone },
      reach: { subject: 'Your booking' },
      booked: { for: b.startsAt, what: b.what, noDeal: b.kind === 'call' },
      told: b.told,
    })
  } catch (err) {
    console.error('[leads] a booking was not put on Leads:', err instanceof Error ? err.message : err)
  }
}

export async function bookingOffLeads(db: SupabaseClient, b: Pick<BookedHere, 'workspaceId' | 'userId' | 'contactId' | 'email' | 'phone' | 'startsAt' | 'kind'>): Promise<void> {
  try {
    await cancelLeadBooking(db, { workspaceId: b.workspaceId, userId: b.userId, contactId: b.contactId, email: b.email, phone: b.phone, at: new Date().toISOString(), bookedFor: b.startsAt, noDeal: b.kind === 'call' })
  } catch (err) {
    console.error('[leads] a cancelled booking was not taken off Leads:', err instanceof Error ? err.message : err)
  }
}

/** A booking link's booking, as Leads takes it. Pure. */
export function linkBookingLead(b: { workspaceId: string; hostUserId: string; contactId: string | null; guestName: string; guestEmail: string | null; guestPhone: string | null; title: string; startsAt: string }): BookedHere {
  return { workspaceId: b.workspaceId, userId: b.hostUserId, contactId: b.contactId, name: b.guestName, email: b.guestEmail, phone: b.guestPhone, what: b.title, startsAt: b.startsAt, kind: 'call' }
}

/** A customer's job, booked on the owner's yes. Pure. */
export function jobBookingLead(b: { workspaceId: string; ownerUserId: string; contactId: string | null; customerName: string; customerPhone: string | null; kind: string; startsAt: string; origin?: string; source?: string }): BookedHere {
  return { workspaceId: b.workspaceId, userId: b.ownerUserId, contactId: b.contactId, name: b.customerName, email: null, phone: b.customerPhone, what: b.kind, startsAt: b.startsAt, kind: b.origin === 'link' ? 'call' : 'job', byPhone: b.source === 'phone', told: true }
}

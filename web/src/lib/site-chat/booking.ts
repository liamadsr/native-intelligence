/**
 * A time picked in the chat: the same request the front desk makes by text
 * (src/lib/customers/booking.ts). It holds the time and waits for the owner's
 * yes; the customer hears by email and in the chat. Server only.
 */
import { requestBooking } from '@/lib/customers/booking'
import { getBooking } from '@/lib/customers/store'
import { slotLabel } from '@/lib/customers/slots'
import type { CustomerBooking } from '@/lib/customers/types'
import { mailVisitor } from './mail'
import { addMessage, take, updateThread, type Db } from './store'
import type { SiteChat, Thread } from './types'
import { timeAskedWords } from './words'

export async function askForTime(db: Db, site: SiteChat, t: Thread, start: string, owner: string, deps: { request?: typeof requestBooking; booking?: typeof getBooking } = {}): Promise<{ ok: boolean; text: string }> {
  // One request at a time from each chat: an email address is easily made up, and every one holds a time.
  const had = t.bookingId ? await (deps.booking ?? getBooking)(db, t.workspaceId, t.bookingId) : null
  const label = (at: string) => slotLabel(at, site.timeZone)
  if (had && (had.state === 'requested' || had.state === 'confirmed') && Date.parse(had.startsAt) === Date.parse(start)) return { ok: true, text: timeAskedWords(label(had.startsAt), owner) }
  if (had?.state === 'requested') return { ok: false, text: `I’ve asked ${owner} about ${label(had.startsAt)} already. Once there’s an answer, we can look at another time.` }
  if (!(await take(db, `b:${t.id}`, 86_400, 4))) return { ok: false, text: `I can’t hold another time today, so I’ll ask ${owner} to write to you about it.` }
  const asked = await (deps.request ?? requestBooking)(db, {
    business: { workspaceId: site.workspaceId, ownerUserId: site.createdBy },
    source: 'web',
    input: { start, name: t.name ?? '', phone: t.phone, note: [t.email, t.summary].filter(Boolean).join('. ') || null },
  })
  if (!asked.ok) {
    return { ok: false, text: asked.code === 'SLOT_TAKEN' ? 'That time was just taken. Ask me for other times, and I’ll look again.' : `I can’t hold that time just now, so I’ll ask ${owner} to write to you about it.` }
  }
  await updateThread(db, t, { booking_id: asked.booking.id })
  return { ok: true, text: timeAskedWords(label(asked.booking.startsAt), owner) }
}

/** The owner's yes, or no: said in the chat, and by email when there is an address. A number typed on a website is never texted. */
export async function tellWebCustomer(db: Db, booking: Pick<CustomerBooking, 'id' | 'workspaceId' | 'ownerUserId'>, words: string): Promise<boolean> {
  const { data, error } = await db.from('site_chat_thread').select('id').eq('workspace_id', booking.workspaceId).eq('booking_id', booking.id).limit(1)
  const id = ((data ?? []) as Array<{ id: string }>)[0]?.id
  if (error || !id) return false
  const { getThread } = await import('./store')
  const t = await getThread(db, booking.workspaceId, id)
  if (!t) return false
  await addMessage(db, t, { author: 'agent', body: words, clientId: `booking:${booking.id}:${words.slice(0, 60)}` })
  if (!t.email) return false
  return (await mailVisitor(db, t, booking.ownerUserId, words, { subject: 'Your booking' })).ok
}

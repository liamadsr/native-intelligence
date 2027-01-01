import type { LeadRow } from './types'

/**
 * How a lead is answered: `text` from the business's number they texted,
 * `thread` on the mail they wrote, `email` to the address they typed on the
 * website, or `call`: words to copy or say on the phone. The way they used
 * last wins (./store.ts keeps the columns so). Pure.
 */
export type LeadChannel = 'text' | 'thread' | 'email' | 'call'

export function leadChannel(lead: Pick<LeadRow, 'guest_id' | 'provider_thread_id' | 'reach_email' | 'by_phone'>): LeadChannel {
  if (lead.guest_id) return 'text'
  // The person chose a number for this reply (./number.ts).
  if (lead.by_phone) return 'call'
  if (lead.provider_thread_id) return 'thread'
  return lead.reach_email ? 'email' : 'call'
}

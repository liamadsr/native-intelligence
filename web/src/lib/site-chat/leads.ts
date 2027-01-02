/**
 * A visitor who leaves a name and a way to answer is a lead, through the one
 * front door every other way in uses (src/lib/leads/door.ts): found in
 * Contacts or made, and never twice. Server only.
 */
import { arriveAtDoor } from '@/lib/leads/door'
import { leadOfContact, markLeadAnswered, readLeadSettings } from '@/lib/leads/store'
import { updateThread, type Db } from './store'
import type { SiteChat, Thread } from './types'

/** Their details are known, or they wrote again with them known: on the list, your turn. Never throws. */
export async function chatToLeads(db: Db, site: SiteChat, t: Thread, messageId: string, at: string, deps: { arrive?: typeof arriveAtDoor } = {}): Promise<string | null> {
  if (t.trial || !t.name || (!t.email && !t.phone)) return null
  const taken = await (deps.arrive ?? arriveAtDoor)(db, {
    workspaceId: site.workspaceId,
    userId: site.createdBy,
    source: 'chat',
    at,
    person: { contactId: t.contactId, name: t.name, email: t.email, phone: t.phone },
    request: t.summary ?? t.need?.question ?? t.lastText,
    messageId: `chat:${messageId}`,
    reach: { email: t.email, phone: t.phone, subject: 'your question on our website' },
    // The chat tells its own people (./tell.ts): the lead's notice would be a second one.
    told: true,
  })
  const contactId = taken?.lead.contact_id ?? null
  if (contactId && contactId !== t.contactId) await updateThread(db, t, { contact_id: contactId })
  return contactId
}

/** A person answered in the chat or by email: the lead is their turn. */
export async function chatAnswered(db: Db, t: Thread, at: string): Promise<void> {
  if (!t.contactId) return
  try {
    const lead = await leadOfContact(db, t.contactId)
    if (!lead || lead.workspace_id !== t.workspaceId || lead.turn !== 'yours') return
    await markLeadAnswered(db, lead, new Date(Math.max(Date.parse(at), Date.parse(lead.last_contact_at))).toISOString(), (await readLeadSettings(db, t.workspaceId)).followup_days)
  } catch (err) {
    console.error(`[site-chat] thread=${t.id} its lead was not marked answered:`, err instanceof Error ? err.message : err)
  }
}

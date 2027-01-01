/** Who someone is among the contacts, by address or number: only one the person may see. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { phoneKey } from './types'

export type ContactRow = { id: string; email: string | null; secondary_emails: string[] | null; relationship_type: string | null }

export const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/** The live contacts with one of these addresses, by address. */
export async function contactsByEmail(db: SupabaseClient, workspaceId: string, addresses: readonly string[]): Promise<Map<string, ContactRow>> {
  const out = new Map<string, ContactRow>()
  if (!addresses.length) return out
  const columns = 'id, email, secondary_emails, relationship_type'
  const base = () => db.from('contact').select(columns).eq('workspace_id', workspaceId).is('merged_into_contact_id', null)
  const [primary, secondary] = await Promise.all([base().in('email', [...addresses]).limit(200), base().overlaps('secondary_emails', [...addresses]).limit(200)])
  const failed = primary.error ?? secondary.error
  if (failed) throw new Error(failed.message)
  for (const c of [...((secondary.data ?? []) as ContactRow[]), ...((primary.data ?? []) as ContactRow[])]) {
    for (const e of [c.email, ...(c.secondary_emails ?? [])]) if (e && addresses.includes(lower(e))) out.set(lower(e), c)
  }
  return out
}

/** Whether this person may see the contact: another member's private one is never matched for them. */
export async function canSee(db: SupabaseClient, contactId: string, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc('contact_visible_to', { p_contact_id: contactId, p_user_id: userId })
  if (error) throw new Error(error.message)
  return data === true
}

/** The live contact with this address, as its primary or a secondary one, that `userId` may see, or null. */
export async function contactByEmail(db: SupabaseClient, workspaceId: string, email: string, userId: string): Promise<ContactRow | null> {
  const found = (await contactsByEmail(db, workspaceId, [lower(email)])).get(lower(email)) ?? null
  return found && (await canSee(db, found.id, userId)) ? found : null
}

/** The live contact with this number, however it was written, that `userId` may see, or null. */
export async function contactByPhone(db: SupabaseClient, workspaceId: string, phone: string, userId: string): Promise<ContactRow | null> {
  const key = phoneKey(phone)
  if (!key) return null
  const { data, error } = await db
    .from('contact')
    .select('id, email, secondary_emails, relationship_type, phone')
    .eq('workspace_id', workspaceId)
    .is('merged_into_contact_id', null)
    .ilike('phone', `%${key.slice(0, 3)}%${key.slice(3, 6)}%${key.slice(6)}%`)
    .order('created_at', { ascending: true })
    .limit(20)
  if (error) throw new Error(error.message)
  for (const c of (data ?? []) as Array<ContactRow & { phone: string | null }>) if (phoneKey(c.phone) === key && (await canSee(db, c.id, userId))) return c
  return null
}

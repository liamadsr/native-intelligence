import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/admin'
import { contactNames } from './lane-store'
import { ownMailAddresses } from './own-addresses'

type Row = Record<string, unknown> & { from_email?: string | null; participant_emails?: string[] | null }

/**
 * Whose email a row is, where the person wrote it: `to` is the first other
 * person on it, by the name Contacts has (`db` is the person's own client, so
 * a teammate's private contact stays theirs). Rows others wrote are unchanged.
 */
export async function withRecipients<T extends Row>(db: SupabaseClient, scope: { userId: string; workspaceId: string }, rows: T[], addresses = ownMailAddresses): Promise<T[]> {
  if (!rows.length) return rows
  const own = await addresses(getServiceClient(), scope.userId)
  const mine = (email: string | null | undefined) => own.has(email?.trim().toLowerCase() ?? '')
  const others = rows.map((r) => (!r.from_email || mine(r.from_email) ? ((r.participant_emails ?? []).find((e) => e && !mine(e)) ?? null) : null))
  if (!others.some(Boolean)) return rows
  const names = await contactNames(db, scope.workspaceId, others)
  return rows.map((r, i) => {
    const email = others[i]
    return email ? { ...r, to: { name: names.get(email.toLowerCase()) ?? null, email } } : r
  })
}

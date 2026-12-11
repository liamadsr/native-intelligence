/**
 * Opt-outs from the admin campaigns' email, by address (table
 * `email_unsubscribes`, migration 739). The unsubscribe link records one for
 * every valid token, whoever the address belongs to: an early-access signup,
 * a former Dial8 user, or a person with an account here (who has no
 * unsubscribed flag anywhere else). Every campaign email send reads the list
 * and leaves those addresses out.
 *
 * Before 739 is applied the table is not there (`isMissingTable`): the
 * unsubscribe link goes on without it, a send to an audience with its own
 * unsubscribed flag (early_access, legacy_users) falls back to that flag, and
 * a send to account holders is refused, since nothing else records their
 * opt-out.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows, type PageError } from '@/lib/supabase/paging'

export { isMissingTable } from '@/lib/legacy-users'

const TABLE = 'email_unsubscribes'

/** The list's key for an address: trimmed and lower-cased, as the table's check wants. Pure. */
export function optOutKey(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * Record that `email` wants no more campaign email. Recording it again keeps
 * the first time. Non-throwing: returns PostgREST's error (a missing table
 * included) for the caller to judge.
 */
export async function recordEmailOptOut(supabase: SupabaseClient, email: string): Promise<{ error: PageError | null }> {
  const key = optOutKey(email)
  if (!key) return { error: null }
  const { error } = await supabase.from(TABLE).upsert({ email: key }, { onConflict: 'email', ignoreDuplicates: true })
  return { error }
}

/**
 * Every opted-out address, as keys (`optOutKey`). Non-throwing, like a
 * PostgREST read: on an error `data` is empty, never a partial list to send by.
 */
export async function readEmailOptOuts(supabase: SupabaseClient): Promise<{ data: Set<string>; error: PageError | null }> {
  const { data, error } = await fetchAllRows<{ email: string }>(() => supabase.from(TABLE).select('email'), {
    orderBy: 'email',
  })
  if (error) return { data: new Set(), error }
  return { data: new Set(data.map((r) => r.email)), error: null }
}

/** True when `email` is on the list. An empty or missing address is not. Pure. */
export function isOptedOut(optedOut: ReadonlySet<string>, email: string | null | undefined): boolean {
  return !!email && optedOut.has(optOutKey(email))
}

/** The message of a send to account holders refused because the list is not in the database. */
export const OPT_OUT_LIST_MISSING =
  'The unsubscribe list (migration 739) is not in the database yet, so email to account holders is held: apply 739 first'

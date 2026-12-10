/**
 * The people who signed up for Dial8 while it ran on the home server, before
 * the cloud (table `legacy_users`, migration 736, loaded by
 * scripts/import-legacy-users.sh): an audience for the admin campaigns,
 * "Former Dial8 users". They have no account here, so a campaign reaches them
 * by email only, and never once they used an unsubscribe link.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/supabase/paging'
import type { CampaignUser } from '@/lib/campaign-types'

/** campaigns.audience_source for this audience. */
export const LEGACY_USERS_AUDIENCE = 'legacy_users'

export interface LegacyUserRow {
  id: string
  legacy_id: number
  email: string
  name: string | null
  signed_up_at: string
  last_login_at: string | null
  plan: string | null
  subscription_status: string | null
  unsubscribed: boolean
}

const COLUMNS = 'id, legacy_id, email, name, signed_up_at, last_login_at, plan, subscription_status, unsubscribed'

/** The status filter of the audience table. */
export const LEGACY_STATUS_OPTIONS = [
  { value: 'not_back', label: 'No account here' },
  { value: 'has_account', label: 'Has an account here' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
]

/**
 * True when a PostgREST error says the table is not there (migration 736 not
 * applied yet): the data API's "not in the schema cache", or Postgres' own.
 */
export function isMissingTable(error: { message?: string; code?: string | null } | null | undefined): boolean {
  // fetchAllRows types its error as { message }, but passes PostgREST's own (with its code) through.
  const code = (error as { code?: unknown } | null | undefined)?.code
  return code === 'PGRST205' || code === '42P01'
}

/** Every former user, in the old server's order (oldest signup first). Non-throwing, like a PostgREST read. */
export function readLegacyUsers(supabase: SupabaseClient) {
  return fetchAllRows<LegacyUserRow>(() => supabase.from('legacy_users').select(COLUMNS), { orderBy: 'legacy_id' })
}

/**
 * One former user as a row of the campaign audience table. `accountEmails`
 * are the lower-cased emails of this app's accounts: a former user who signed
 * up again shows as having an account (matched by email: their old account
 * and the new one are not linked otherwise). Pure.
 */
export function legacyCampaignUser(row: LegacyUserRow, accountEmails: ReadonlySet<string>): CampaignUser {
  const hasAccount = accountEmails.has(row.email.toLowerCase())
  const status = row.unsubscribed ? 'unsubscribed' : hasAccount ? 'has_account' : 'not_back'
  return {
    id: row.id,
    email: row.email,
    avatarUrl: null,
    tier: 'free',
    createdAt: row.signed_up_at,
    lastSignInAt: row.last_login_at,
    campaignStatus: status,
    campaignStatusVariant: status === 'unsubscribed' ? 'destructive' : status === 'has_account' ? 'default' : 'outline',
    extra: {
      name: row.name,
      legacyId: row.legacy_id,
      plan: row.plan,
      subscriptionStatus: row.subscription_status,
    },
  }
}

/**
 * Who a send reaches: the chosen former users (by row id), or with no choice
 * all of them; never one who unsubscribed (counted apart, not as a failure).
 * An id that is not a former user is not sent to and counted as unknown. Pure.
 */
export function legacyRecipients(
  rows: readonly LegacyUserRow[],
  chosenIds?: readonly string[],
): { send: LegacyUserRow[]; unsubscribed: number; unknown: number } {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const chosen = chosenIds && chosenIds.length > 0 ? [...new Set(chosenIds)] : null
  const picked = chosen ? chosen.map((id) => byId.get(id)).filter((r): r is LegacyUserRow => !!r) : [...rows]
  const send = picked.filter((r) => !r.unsubscribed)
  return {
    send,
    unsubscribed: picked.length - send.length,
    unknown: chosen ? chosen.length - picked.length : 0,
  }
}

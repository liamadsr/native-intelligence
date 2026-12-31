import { getServiceClient } from '@/lib/admin'
import type { UnsubscribeOffer, UnsubscribeWay } from './unsubscribe-offer'

/**
 * Which mailing lists a person unsubscribed from (email_unsubscribe, migration
 * 744): one row per person, mailbox and list, with the way and the time, and
 * never a link, a subject or any text of the email. Written wherever the app
 * unsubscribes (the open email's button, the agent's unsubscribe_thread), read
 * when an email opens. Neither ever throws: without the table, or on a failed
 * read, the email just shows its button.
 */

/** Mail on its way keeps coming for a few days. Later than this, they kept writing: the button is back. */
export const UNSUBSCRIBE_GRACE_MS = 10 * 24 * 60 * 60 * 1000

/** Whether an email that came at `receivedAt` still counts as covered by an unsubscribe at `at`. Pure. */
export function coveredByUnsubscribe(at: string, receivedAt: string): boolean {
  const came = Date.parse(receivedAt)
  const done = Date.parse(at)
  if (Number.isNaN(done)) return false
  return Number.isNaN(came) || came - done <= UNSUBSCRIBE_GRACE_MS
}

export async function rememberUnsubscribe(args: { userId: string; accountId: string | null; list: string | null; way: UnsubscribeWay }): Promise<void> {
  if (!args.accountId || !args.list) return
  try {
    const { error } = await getServiceClient()
      .from('email_unsubscribe')
      .upsert(
        { user_id: args.userId, account_id: args.accountId, list_key: args.list, way: args.way, unsubscribed_at: new Date().toISOString() },
        { onConflict: 'user_id,account_id,list_key' },
      )
    if (error) throw new Error(error.message)
  } catch (err) {
    console.warn('[unsubscribe] not remembered:', err instanceof Error ? err.message : 'unknown error')
  }
}

export async function unsubscribedFrom(args: {
  userId: string
  accountId: string | null
  list: string | null
  receivedAt: string
}): Promise<UnsubscribeOffer['done']> {
  if (!args.accountId || !args.list) return null
  try {
    const { data, error } = await getServiceClient()
      .from('email_unsubscribe')
      .select('way, unsubscribed_at')
      .eq('user_id', args.userId)
      .eq('account_id', args.accountId)
      .eq('list_key', args.list)
      .maybeSingle()
    if (error || !data) return null
    const row = data as { way: UnsubscribeWay; unsubscribed_at: string }
    return coveredByUnsubscribe(row.unsubscribed_at, args.receivedAt) ? { way: row.way, at: row.unsubscribed_at } : null
  } catch {
    return null
  }
}

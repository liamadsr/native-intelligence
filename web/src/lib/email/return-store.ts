/**
 * Emails that come back, kept (migration 752). Service role: every read and
 * write names its owner. When one is back: returns.ts. The follow-up written
 * for it: follow-ups.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/admin'
import { mailLanesOn } from './mail-lanes-flag'
import { ownMailAddresses } from './own-addresses'
import { returnState, returnWas, type ReturnRequest, type ReturnRow, type ReturnThread, type ReturnWas } from './returns'

type Failure = { code?: string | null; message?: string | null } | null | undefined

/** A read or write that failed because migration 752 isn't applied yet. */
export const isPre752Error = (error: Failure) => !!error && (error.code === 'PGRST205' || error.code === '42P01') && /mail_return/.test(error.message ?? '')

const failed = (what: string, error: NonNullable<Failure>) => Object.assign(new Error(`${what}: ${error.message}`), { code: error.code })
const COLUMNS = 'account_id, provider_thread_id, kind, until, set_at, message_id, sooner, drafted_at'
/** A row this long past its day means nothing any more. */
const KEPT_MS = 30 * 86_400_000

export const returnKey = (t: { account_id?: string | null; provider_thread_id: string }) => `${t.account_id ?? ''}:${t.provider_thread_id}`

/** The person's emails that come back, by mailbox and thread. Before 752, and on a failed read: none. */
export async function readReturns(db: SupabaseClient, userId: string): Promise<Map<string, ReturnRow>> {
  const { data, error } = await db.from('mail_return').select(COLUMNS).eq('user_id', userId).order('until', { ascending: false }).limit(1000)
  if (error && !isPre752Error(error)) console.warn('[mail-return] not read:', error.message)
  return new Map(((error ? [] : (data ?? [])) as ReturnRow[]).map((r) => [returnKey(r), r]))
}

/** Which of these emails are snoozed now, by returnKey. Never throws. */
export async function snoozedNow(
  userId: string,
  threads: ReadonlyArray<Omit<ReturnThread, 'from_email'> & { from_email?: string | null; account_id?: string | null; provider_thread_id: string }>,
  nowMs = Date.now(),
  db: SupabaseClient = getServiceClient(),
): Promise<Set<string>> {
  const out = new Set<string>()
  try {
    const returns = await readReturns(db, userId)
    const own = returns.size ? await ownMailAddresses(db, userId) : new Set<string>()
    for (const t of threads) {
      const row = returns.get(returnKey(t))
      if (row?.kind === 'snooze' && returnState(row, { ...t, from_email: t.from_email ?? null }, own, nowMs) === 'waiting') out.add(returnKey(t))
    }
  } catch (err) {
    console.warn('[mail-return] snoozed mail not read:', err instanceof Error ? err.message : err)
  }
  return out
}

/** How many of the person's emails in these mailboxes wait to come back: the Snoozed list's own (lane-store.ts). Never throws. */
export async function waitingCount(db: SupabaseClient, scope: { userId: string; workspaceId: string; accountIds: readonly string[] }, nowMs = Date.now()): Promise<number> {
  try {
    const returns = await readReturns(db, scope.userId)
    const ids = [...new Set([...returns.values()].filter((r) => scope.accountIds.includes(r.account_id)).map((r) => r.provider_thread_id))]
    if (!ids.length) return 0
    const own = await ownMailAddresses(db, scope.userId)
    const waiting = new Set<string>()
    for (let i = 0; i < ids.length; i += 25) {
      const { data } = await db
        .from('email_thread_index')
        .select('account_id, provider_thread_id, from_email, provider_message_id, last_message_at')
        .eq('user_id', scope.userId)
        .eq('workspace_id', scope.workspaceId)
        .in('account_id', [...scope.accountIds])
        .not('folder', 'in', '(trash,spam)')
        .in('provider_thread_id', ids.slice(i, i + 25))
      for (const t of (data ?? []) as Array<ReturnThread & { account_id: string; provider_thread_id: string }>) {
        const row = returns.get(returnKey(t))
        if (row && returnState(row, t, own, nowMs) === 'waiting') waiting.add(returnKey(t))
      }
    }
    return waiting.size
  } catch (err) {
    console.warn('[mail-return] waiting mail not counted:', err instanceof Error ? err.message : err)
    return 0
  }
}

/** Put an email off, or ask for it back. One a thread: the newest wins. */
export async function setReturn(
  db: SupabaseClient,
  ref: { userId: string; accountId: string; threadId: string },
  request: ReturnRequest,
  /** The newest message it is about, and when that came: anything after it is news. An undo: the row as it was. */
  since: { message_id: string | null; set_at?: string | null; drafted_at?: string | null },
): Promise<void> {
  const { error } = await db.from('mail_return').upsert(
    {
      user_id: ref.userId,
      account_id: ref.accountId,
      provider_thread_id: ref.threadId,
      ...request,
      message_id: since.message_id,
      set_at: since.set_at ?? new Date().toISOString(),
      drafted_at: since.drafted_at ?? null,
    },
    { onConflict: 'user_id,account_id,provider_thread_id' },
  )
  if (error) throw failed('not kept', error)
}

/** It no longer comes back. */
export async function clearReturn(db: SupabaseClient, ref: { userId: string; accountId: string; threadId: string }): Promise<void> {
  const { error } = await db.from('mail_return').delete().eq('user_id', ref.userId).eq('account_id', ref.accountId).eq('provider_thread_id', ref.threadId)
  if (error && !isPre752Error(error)) throw failed('not cleared', error)
}

/**
 * Done: a snooze ends, and so does whatever is back already. An answer still
 * waited for stays: Done on a sent email doesn't mean it was answered. Answers
 * with what it ended, for Undo. Never throws.
 */
export async function clearReturnOnDone(db: SupabaseClient, userId: string, threadId: string, nowMs = Date.now()): Promise<ReturnWas | null> {
  if (!mailLanesOn()) return null
  const { data, error } = await db
    .from('mail_return')
    .delete()
    .eq('user_id', userId)
    .eq('provider_thread_id', threadId)
    .or(`kind.eq.snooze,until.lte.${new Date(nowMs).toISOString()}`)
    .select(COLUMNS)
  if (error && !isPre752Error(error)) console.warn('[mail-return] not cleared:', error.message)
  const row = error ? null : (data as ReturnRow[] | null)?.[0]
  return row ? returnWas(row) : null
}

/** Rows long past their day, thrown away. Never throws. */
export async function dropOldReturns(db: SupabaseClient, nowMs = Date.now()): Promise<void> {
  const { error } = await db.from('mail_return').delete().lt('until', new Date(nowMs - KEPT_MS).toISOString())
  if (error && !isPre752Error(error)) console.warn('[mail-return] old rows not cleared:', error.message)
}

/**
 * After a send that asked for its email back: if nobody answers, or on a day
 * whatever they do (a snooze). The mailbox
 * is the thread's own, found when the send didn't name it. Never throws: the
 * email has gone, whatever happens here. Answers whether it was kept.
 */
export async function followUpAfterSend(
  db: SupabaseClient,
  args: { userId: string; threadId: string | null | undefined; messageId?: string | null; accountId?: string | null; request: ReturnRequest | null },
): Promise<boolean> {
  if (!args.request || !args.threadId || !mailLanesOn()) return false
  try {
    const accountId = await ownAccountOf(db, args.userId, args.threadId, args.accountId ?? null)
    if (!accountId) return false
    await setReturn(db, { userId: args.userId, accountId, threadId: args.threadId }, args.request, { message_id: args.messageId ?? null })
    return true
  } catch (err) {
    if (!isPre752Error(err as Failure)) console.warn('[mail-return] follow-up not kept:', err instanceof Error ? err.message : err)
    return false
  }
}

/** The person's own mailbox a thread is in: the one named, when it is theirs, else the one the index has it in. */
export async function ownAccountOf(db: SupabaseClient, userId: string, threadId: string, named: string | null): Promise<string | null> {
  if (named) {
    const { data } = await db.from('connected_account').select('id').eq('id', named).eq('user_id', userId).eq('capability', 'email').maybeSingle()
    return (data as { id: string } | null)?.id ?? null
  }
  const { data } = await db.from('email_thread_index').select('account_id').eq('user_id', userId).eq('provider_thread_id', threadId).not('account_id', 'is', null).limit(1)
  return (data as Array<{ account_id: string }> | null)?.[0]?.account_id ?? null
}

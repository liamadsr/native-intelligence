/**
 * Mail that looks like phishing goes to the mailbox's own Spam (Settings ›
 * Mail, on by default; never deleted), and "Not junk" brings it back.
 *
 * Only email.trust's mark sends one there (crm/email-trust.ts, 0.9 or more),
 * and only when the message it judged is all there is of the thread: a
 * conversation with anything else in it stays where it is, under Junk.
 * The person's word stands: an email they said isn't junk keeps its message
 * id in `trust_message_id` with no `trust`, and is never marked again.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMailSettings } from './lane-store'
import { reenteredInbox, type LocalArchiveMark, type MailboxReadEvidence } from './local-archive'
import { mailLanesOn } from './mail-lanes-flag'
import { changeEmailThreads } from './thread-triage'

export interface JunkThread {
  userId: string
  workspaceId: string
  threadId: string
}

/** The person said this very message isn't junk. Pure. */
export const saidNotJunk = (row: { trust?: unknown; trust_message_id?: unknown } | null | undefined, messageId: string | null) => !!row && !row.trust && !!messageId && row.trust_message_id === messageId

/** Judged junk, it was put down as owed no reply. Kept, it is asked again, unless it is automated mail. */
const asksAgain = (row: { auto_classified?: string | null }) => ({ needs_reply: row.auto_classified !== 'newsletter' && row.auto_classified !== 'notification' })

/** To Spam, when the person has it on. Never throws: the mark stands either way. */
export async function moveJunk(db: SupabaseClient, thread: JunkThread & { messageId: string | null }, deps: { change?: typeof changeEmailThreads } = {}): Promise<boolean> {
  try {
    if (!thread.messageId || !mailLanesOn() || !(await readMailSettings(db, thread.userId)).junk) return false
    // One the person starred is theirs to judge.
    const [moved] = await (deps.change ?? changeEmailThreads)(thread.userId, thread.workspaceId, [thread.threadId], { spam: true }, { skipStarred: true, onlyMessage: thread.messageId })
    return moved?.status === 'changed'
  } catch (err) {
    console.warn('[mail-junk] not moved:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Not junk: back in the inbox, its mark gone for this message. False when the mailbox refused. */
export async function notJunk(db: SupabaseClient, thread: JunkThread, deps: { change?: typeof changeEmailThreads } = {}): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await db.from('email_thread_index').select('account_id').eq('user_id', thread.userId).eq('workspace_id', thread.workspaceId).eq('provider_thread_id', thread.threadId).limit(1)
  if (error) throw new Error(error.message)
  const row = (data as Array<{ account_id: string | null }> | null)?.[0]
  if (!row) return { ok: false }
  const [moved] = await (deps.change ?? changeEmailThreads)(thread.userId, thread.workspaceId, [thread.threadId], { spam: false })
  if (moved?.status !== 'changed' && moved?.status !== 'unchanged') return { ok: false, ...(moved?.error ? { error: moved.error } : {}) }
  // Outlook gives a moved message a new id: the mark is cleared for the id the row has now.
  const mine = () => {
    const rows = db.from('email_thread_index').select('id, provider_message_id, auto_classified').eq('user_id', thread.userId).eq('provider_thread_id', thread.threadId)
    return row.account_id ? rows.eq('account_id', row.account_id) : rows.is('account_id', null)
  }
  const { data: now, error: unread } = await mine()
  if (unread) throw new Error(unread.message)
  for (const r of (now ?? []) as Array<{ id: string; provider_message_id: string | null; auto_classified: string | null }>) {
    const { error: kept } = await db.from('email_thread_index').update({ trust: null, trust_message_id: r.provider_message_id, ...asksAgain(r) }).eq('id', r.id).eq('user_id', thread.userId)
    if (kept) throw new Error(kept.message)
  }
  return { ok: true }
}

/**
 * A sync read, in the inbox, a thread the index has in Spam: the person took
 * it out at the mailbox, or a new message came. The row follows, since
 * Outlook's sync writes no folder. With nothing but the one message in it, it
 * is the person's "not junk", so it isn't sent back. Rows changed here after
 * the read (`fetchedAt`), or a Gmail answer older than the move, are left. A
 * message newer than the one that was judged keeps no one's word.
 */
export async function leftSpam(
  db: SupabaseClient,
  thread: { userId: string; accountId: string | null; threadId: string },
  read: { fetchedAt: string; only: { id: string; at: string | null } | null; inInbox: () => boolean | Promise<boolean>; evidence?: MailboxReadEvidence },
): Promise<void> {
  let query = db.from('email_thread_index').select('id, trust, synced_at, last_message_at, auto_classified, local_archived_at, local_archived_history_id').eq('user_id', thread.userId).eq('provider_thread_id', thread.threadId).eq('folder', 'spam')
  query = thread.accountId ? query.eq('account_id', thread.accountId) : query.is('account_id', null)
  const { data, error } = await query
  if (error) return console.warn('[mail-junk] not read:', error.message)
  const rows = ((data ?? []) as Array<{ id: string; trust: string | null; synced_at: string | null; last_message_at: string | null; auto_classified: string | null } & LocalArchiveMark>).filter(
    (r) => !(Date.parse(r.synced_at ?? '') > Date.parse(read.fetchedAt)) && (!read.evidence || reenteredInbox(r, read.evidence)),
  )
  if (!rows.length || !(await read.inInbox())) return
  for (const r of rows) {
    const judged = !!read.only && r.trust === 'suspicious' && Date.parse(read.only.at ?? '') <= Date.parse(r.last_message_at ?? '')
    const { error: kept } = await db
      .from('email_thread_index')
      .update({ folder: 'inbox', local_archived_at: null, local_archived_history_id: null, ...(judged ? { trust: null, trust_message_id: read.only!.id, ...asksAgain(r) } : {}) })
      .eq('id', r.id)
      .or(`synced_at.is.null,synced_at.lte.${read.fetchedAt}`)
    if (kept) console.warn('[mail-junk] not brought back:', kept.message)
  }
}

/**
 * Where "important" is kept (migration 745): three fields on every
 * workspace's copy of the email, and what the person said about a kind of
 * email from a sender (email_incoming_rule). Service role only: every read and
 * write names its owner. Without 745, nothing is important and nothing fails.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { EMAIL_KINDS, type EmailKind } from '@/lib/ai/decisions/tasks/email-understand'
import { agentEventKey } from '@/lib/agent-events/types'
import { isMissingColumnError } from '@/lib/mcp-client/public-row'
import { IMPORTANT_READ_MS, isImportantReason, type ImportantReason, type RuleKind, type ThreadIncoming } from './important'
import { archivedHereSinceNewest } from './local-archive'

/** A read or write that failed because migration 745 isn't applied yet. */
export function isPre745Error(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return isMissingColumnError(error, 'important_') || isMissingColumnError(error, 'email_incoming_rule') || (error?.code === 'PGRST205' && (error.message ?? '').includes('email_incoming_rule'))
}

/** The thread in its mailbox: every workspace's copy of it. `accountId` null: a mailbox from before accounts. */
export interface ThreadRef {
  userId: string
  accountId: string | null
  threadId: string
}

export interface ImportantMark {
  reason: ImportantReason
  messageId: string | null
  at: string
}

const EMPTY = { important_reason: null, important_message_id: null, important_at: null }

/**
 * Set (or, with null, empty) the thread's reason on every copy whose newest
 * message is still `newest`: a message that came meanwhile is another
 * question. Answers how many copies were written; throws on a failed write.
 */
export async function writeImportant(supabase: SupabaseClient, ref: ThreadRef, newest: string, mark: ImportantMark | null): Promise<number> {
  let query = supabase
    .from('email_thread_index')
    .update(mark ? { important_reason: mark.reason, important_message_id: mark.messageId, important_at: mark.at } : EMPTY)
    .eq('user_id', ref.userId)
    .eq('provider_thread_id', ref.threadId)
    .eq('provider_message_id', newest)
  query = ref.accountId ? query.eq('account_id', ref.accountId) : query.is('account_id', null)
  const { data, error } = await query.select('id')
  if (error) throw Object.assign(new Error(`important write failed: ${error.message}`), { code: error.code })
  return (data ?? []).length
}

/** Marked over seven days ago: once opened, it is out of Incoming (inbox/read.ts), whatever the row still says. Pure. */
export function importantExpired(at: unknown, nowMs = Date.now()): boolean {
  return typeof at === 'string' && nowMs - Date.parse(at) > IMPORTANT_READ_MS
}

/**
 * The person answered: whatever made it important is dealt with. Every copy.
 * `reply`: the reply's own message id, when it was read from the mailbox; a
 * mark made about it since (they chose to show it) stays. Never throws.
 */
export async function clearImportantOnReply(supabase: SupabaseClient, ref: { userId: string; accountId?: string | null; threadId: string; reply?: string | null }): Promise<void> {
  try {
    let query = supabase.from('email_thread_index').update(EMPTY).eq('user_id', ref.userId).eq('provider_thread_id', ref.threadId)
    if (ref.accountId) query = query.eq('account_id', ref.accountId)
    if (ref.reply) query = query.neq('important_message_id', ref.reply)
    const { error } = await query
    if (error && !isPre745Error(error)) console.warn('[important-mail] not cleared after a reply:', error.message)
  } catch (err) {
    console.warn('[important-mail] not cleared after a reply:', err instanceof Error ? err.message : err)
  }
}

// ── What the person said ─────────────────────────────────────────────────

export interface IncomingRule {
  sender: string
  kind: RuleKind
  show: 'always' | 'never'
  updatedAt: string
}

/** The person's rules for these senders, by address. A failed read knows none. Never throws. */
export async function incomingRules(supabase: SupabaseClient, userId: string, senders: Iterable<string | null | undefined>): Promise<Map<string, IncomingRule[]>> {
  const out = new Map<string, IncomingRule[]>()
  const wanted = [...new Set([...senders].map((s) => s?.trim().toLowerCase()).filter((s): s is string => !!s))]
  if (!wanted.length) return out
  try {
    const { data, error } = await supabase.from('email_incoming_rule').select('sender, kind, show, updated_at').eq('user_id', userId).in('sender', wanted.slice(0, 200))
    if (error) {
      if (!isPre745Error(error)) console.warn('[important-mail] rules not read:', error.message)
      return out
    }
    for (const r of (data ?? []) as Array<{ sender: string; kind: RuleKind; show: 'always' | 'never'; updated_at: string }>) {
      out.set(r.sender, [...(out.get(r.sender) ?? []), { sender: r.sender, kind: r.kind, show: r.show, updatedAt: r.updated_at }])
    }
  } catch (err) {
    console.warn('[important-mail] rules not read:', err instanceof Error ? err.message : err)
  }
  return out
}

/** The rule for an email of this kind: the last thing said about the kind, or about anything from the sender. Pure. */
export function ruleFor(rules: readonly IncomingRule[] | undefined, kind: EmailKind | null): 'always' | 'never' | null {
  const fits = (rules ?? []).filter((r) => r.kind === 'any' || r.kind === kind)
  return fits.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]?.show ?? null
}

/** Keep a rule, or (`show` null) drop it. `at`: when it was said (Undo puts back the old one; the last said wins). Throws on a failed write. */
export async function writeRule(supabase: SupabaseClient, userId: string, rule: { sender: string; kind: RuleKind; show: 'always' | 'never' | null; at?: string | null }): Promise<void> {
  const { error } = rule.show
    ? await supabase.from('email_incoming_rule').upsert({ user_id: userId, sender: rule.sender, kind: rule.kind, show: rule.show, updated_at: rule.at ?? new Date().toISOString() }, { onConflict: 'user_id,sender,kind' })
    : await supabase.from('email_incoming_rule').delete().eq('user_id', userId).eq('sender', rule.sender).eq('kind', rule.kind)
  if (error) throw Object.assign(new Error(`rule write failed: ${error.message}`), { code: error.code })
}

// ── The open email ───────────────────────────────────────────────────────

/** What Jev said the thread's newest message is (its email.arrived event), or null. */
async function understoodKind(supabase: SupabaseClient, ref: ThreadRef, messageId: string): Promise<EmailKind | null> {
  const { data } = await supabase
    .from('agent_event')
    .select('facts')
    .eq('user_id', ref.userId)
    .eq('kind', 'email.arrived')
    .eq('ref_id', ref.threadId)
    .eq('dedupe_key', agentEventKey.emailArrived(ref.accountId ?? 'mailbox', ref.threadId, messageId))
    .limit(1)
  const kind = (data as Array<{ facts?: { emailKind?: unknown } }> | null)?.[0]?.facts?.emailKind
  return typeof kind === 'string' && (EMAIL_KINDS as readonly string[]).includes(kind) ? (kind as EmailKind) : null
}

/**
 * The open email's menu (ThreadIncoming), from its index row and who wrote
 * last. Null when it isn't in the inbox, or before 745. Never throws.
 */
export async function threadIncoming(
  supabase: SupabaseClient,
  row: Record<string, unknown> | null | undefined,
  sender: { email: string; name: string | null } | null,
): Promise<ThreadIncoming | null> {
  if (!row || !('important_reason' in row) || row.folder !== 'inbox' || archivedHereSinceNewest(row)) return null
  if (typeof row.provider_message_id !== 'string' || !row.provider_message_id) return null
  try {
    const ref: ThreadRef = { userId: String(row.user_id), accountId: (row.account_id as string | null) ?? null, threadId: String(row.provider_thread_id) }
    const email = sender?.email.trim().toLowerCase() || null
    const [kind, rules] = await Promise.all([understoodKind(supabase, ref, row.provider_message_id), incomingRules(supabase, ref.userId, [email])])
    return {
      // Unread when opened, it was still in Incoming, however old.
      reason: isImportantReason(row.important_reason) && (row.is_unread === true || !importantExpired(row.important_at)) ? row.important_reason : null,
      kind,
      sender: email ? { email, name: sender?.name?.trim() || email } : null,
      rule: email ? ruleFor(rules.get(email), kind) : null,
    }
  } catch (err) {
    console.warn('[important-mail] menu not read:', err instanceof Error ? err.message : err)
    return null
  }
}

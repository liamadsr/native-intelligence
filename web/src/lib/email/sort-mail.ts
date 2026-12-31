/**
 * Reads new mail for its lane: one short line saying what the sender wants,
 * and the lane the person described in plain words that it fits (migration
 * 751). One call on the utility agent (kind `mail_sort`) for a few emails.
 *
 *   When     as mail arrives (inngest/email-functions.ts), and for what is in
 *            Needs you already when Mail is opened (POST /email/lanes/read).
 *   Which    an email that waits on the person or a person wrote; anything at
 *            all once they have a lane described in words. Each message once.
 *   Kept     the line and the lane. Never the email.
 *
 * The mail is other people's words: it goes to the model fenced, a line with
 * a number the email doesn't have is dropped, and a lane counts only when it
 * is one of the person's.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { currentThreadTrust } from './trust-state'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { draftingBlocked } from './arrival-drafts'
import { readEmailThread } from './email-read-service'
import { ownMailAddresses } from './own-addresses'
import { mailboxAddresses } from './reply-policy'
import { heldThreadsFor } from './held-threads'
import { wrapUntrusted } from './untrusted'
import { readReturns, returnKey } from './return-store'
import { isBulk, needsYou, ruledLane, type LaneRow } from './lanes'
import { isPre751Error, readLaneRows, readLaneThreads, writeThreadLane, type LaneIndexRow } from './lane-store'

/** Emails in one call, and in one pass. */
export const SORT_BATCH = 8
export const SORT_PASS_MAX = 24
const BODY_MAX = 1_500
export const ASK_MAX = 90

export const MailSortSchema = z.object({
  emails: z.array(
    z.object({
      n: z.number().int().describe('The email number'),
      ask: z.string().nullable().describe('What the sender wants, in at most 10 words, or null'),
      lane: z.string().nullable().describe('The id of the lane it fits, or null'),
    }),
  ),
})

/** The line, only when the email backs it up: short, no link, and no number the email doesn't have. Pure. */
export function groundAsk(ask: string | null | undefined, text: string): string | null {
  const line = ask?.replace(/\s+/g, ' ').trim().replace(/\.$/, '') ?? ''
  if (line.length < 4 || line.length > ASK_MAX || /https?:|www\.|\[|\]/i.test(line)) return null
  // "7 AM" for the email's "7:00": a time on the hour is the same either way. An amount is not.
  const numbers = (s: string) => [...s.matchAll(/(\d[\d,.:]*)( ?[ap]\.?m)?/gi)].map(([, n, half]) => {
    const digits = n.replace(/\D/g, '')
    return half || n.includes(':') ? digits.replace(/^(\d{1,2})00$/, '$1') : digits
  })
  const known = new Set(numbers(text))
  return numbers(line).every((n) => known.has(n)) ? line : null
}

export interface SortCandidate {
  n: number
  /** The person wrote it, and waits for the answer. */
  mine?: boolean
  from: string
  subject: string
  text: string
}

/** One call: a line and a lane for each email. Throws when the call fails. */
export async function askSort(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; emails: readonly SortCandidate[]; lanes: readonly Pick<LaneRow, 'id' | 'name' | 'rule'>[] },
  deps: { run?: typeof runUtilityTask; plan?: (userId: string) => Promise<boolean> } = {},
): Promise<Map<number, { ask: string | null; lane: string | null }>> {
  const described = args.lanes.filter((l) => l.rule)
  const lanes = described.length ? `Lanes:\n${described.map((l) => `- id ${l.id}, "${l.name}": ${l.rule}`).join('\n')}` : 'Lanes: none'
  const mails = args.emails.map((e) => `Email ${e.n}${e.mine ? ' (sent by the person)' : ''}\n${wrapUntrusted(`From: ${e.from}\nSubject: ${e.subject}\n\n${e.text.slice(0, BODY_MAX)}`)}`)
  const plan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(args.userId)
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'mail_sort',
      supabase: db,
      workspaceId: args.workspaceId,
      userId: args.userId,
      ...(plan ? { chatgptPlan: true } : {}),
      outputSchema: MailSortSchema,
      message: `${lanes}\n\n${mails.join('\n\n')}`,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(args.userId, 'mail_sort', report, result, started, { workspace_id: args.workspaceId })
  }
  const answer = MailSortSchema.parse((result as unknown as { object: unknown }).object)
  const ids = new Set(described.map((l) => l.id))
  const byN = new Map(args.emails.map((e) => [e.n, e]))
  const out = new Map<number, { ask: string | null; lane: string | null }>()
  for (const a of answer.emails) {
    const email = byN.get(a.n)
    if (email) out.set(a.n, { ask: groundAsk(a.ask, `${email.subject}\n${email.text}`), lane: a.lane && ids.has(a.lane) ? a.lane : null })
  }
  return out
}

/** The emails worth a read: see the header. Pure. */
export function worthSorting(t: LaneIndexRow, rows: readonly LaneRow[], own: ReadonlySet<string>): boolean {
  if (t.folder !== 'inbox' || !t.provider_message_id || t.ask_message_id === t.provider_message_id) return false
  if (currentThreadTrust(t) === 'suspicious' || own.has(t.from_email?.trim().toLowerCase() ?? '')) return false
  if (needsYou(t) || !isBulk(t)) return true
  return t.lane_by !== 'person' && !ruledLane(t.from_email, rows) && rows.some((r) => r.kind === 'own' && r.rule)
}

export interface SortMailDeps {
  readPaused?: typeof readAgentPausedState
  blocked?: typeof draftingBlocked
  readThread?: typeof readEmailThread
  own?: typeof ownMailAddresses
  run?: typeof runUtilityTask
  plan?: (userId: string) => Promise<boolean>
}

export interface SortMailResult {
  sorted: number
  /** Of what was asked for, still to read (another pass takes them). */
  left: number
  skipped?: 'paused' | 'dormant' | 'usage' | 'not_ready'
}

/** Read these emails, or (no `threadIds`) what is in Needs you unread. Never throws. */
export async function sortMail(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; threadIds?: readonly string[]; accountIds?: readonly string[] },
  deps: SortMailDeps = {},
): Promise<SortMailResult> {
  try {
    if (args.threadIds && !args.threadIds.length) return { sorted: 0, left: 0 }
    if ((await (deps.readPaused ?? readAgentPausedState)(db, args.workspaceId).catch(() => 'unknown' as const)) !== 'active') return { sorted: 0, left: 0, skipped: 'paused' }
    const blocked = await (deps.blocked ?? draftingBlocked)(db, args.userId, args.workspaceId)
    if (blocked) return { sorted: 0, left: 0, skipped: blocked }

    const [rows, own, held, returns] = await Promise.all([
      readLaneRows(db, args.userId),
      (deps.own ?? ownMailAddresses)(db, args.userId),
      heldThreadsFor(db, { userId: args.userId, workspaceId: args.workspaceId }),
      readReturns(db, args.userId),
    ])
    const mail = (columns: string) => db.from('email_thread_index').select(columns).eq('user_id', args.userId).eq('workspace_id', args.workspaceId)
    const threads = await readLaneThreads((columns) => {
      const query = mail(columns).eq('folder', 'inbox')
      const scoped = args.accountIds ? query.in('account_id', [...args.accountIds]) : query
      return (args.threadIds ? scoped.in('provider_thread_id', args.threadIds.slice(0, 50)) : scoped).order('last_message_at', { ascending: false, nullsFirst: false }).limit(args.threadIds ? 50 : 300)
    })
    // Before 751 there is nowhere to keep the answer, so nothing is asked.
    if (threads.some((t) => t.ask_message_id === undefined)) return { sorted: 0, left: 0, skipped: 'not_ready' }
    const holds = new Set(held.map((h) => h.provider_thread_id))
    // An email the person sent and waits on, wherever it is now: its line says what they asked.
    const sent = args.threadIds ? [] : [...returns.values()].filter((r) => r.kind === 'follow_up' && (!args.accountIds || args.accountIds.includes(r.account_id)))
    const asked = sent.length
      ? (await readLaneThreads((columns) => mail(columns).in('provider_thread_id', sent.slice(0, 50).map((r) => r.provider_thread_id)))).filter(
          (t) => returns.get(returnKey(t))?.kind === 'follow_up' && own.has(t.from_email?.trim().toLowerCase() ?? '') && !!t.provider_message_id && t.ask_message_id !== t.provider_message_id,
        )
      : []
    const waiting = [
      ...asked,
      ...threads
        .map((t) => ({ ...t, held: holds.has(t.provider_thread_id) }))
        .filter((t) => worthSorting(t, rows, own) && (args.threadIds || needsYou(t))),
    ]
    const take = waiting.slice(0, SORT_PASS_MAX)

    let sorted = 0
    for (let i = 0; i < take.length; i += SORT_BATCH) {
      const batch = take.slice(i, i + SORT_BATCH)
      const read = await Promise.all(
        batch.map(async (t, at) => {
          const thread = await (deps.readThread ?? readEmailThread)(args.userId, t.provider_thread_id, args.workspaceId, { accountId: t.account_id }).catch(() => null)
          const latest = thread?.messages.filter((m) => !m.isDraft).at(-1)
          // The index may name a newer message than the mailbox serves yet: the next pass has it.
          if (!latest || latest.messageId !== t.provider_message_id) return null
          // The person wrote last: nobody is asking them for anything.
          const mine = own.has(mailboxAddresses(latest.from)[0] ?? '')
          const waited = mine && asked.includes(t)
          return { t, mine: mine && !waited, email: { n: at + 1, ...(waited ? { mine: true } : {}), from: latest.from, subject: thread!.subject, text: latest.bodyText } }
        }),
      )
      const found = read.filter((r): r is NonNullable<typeof r> => !!r)
      const toRead = found.filter((r) => !r.mine)
      const answers = toRead.length ? await askSort(db, { ...args, emails: toRead.map((r) => r.email), lanes: rows.filter((r) => r.kind === 'own') }, deps) : new Map<number, { ask: string | null; lane: string | null }>()
      for (const { t, email, mine } of found) {
        const answer = answers.get(email.n)
        // No answer for this one: it is tried again.
        if (!answer && !mine) continue
        await writeAsk(db, args.userId, t, answer?.ask ?? null)
        if (answer?.lane) await writeThreadLane(db, { userId: args.userId, accountId: t.account_id, threadId: t.provider_thread_id }, { lane: answer.lane, by: 'app' })
        sorted += 1
      }
    }
    return { sorted, left: Math.max(0, waiting.length - take.length) }
  } catch (err) {
    if (!isPre751Error(err as { code?: string; message?: string })) console.warn('[sort-mail] skipped:', err instanceof Error ? err.message : err)
    return { sorted: 0, left: 0 }
  }
}

/** Kept on every workspace's copy whose newest message is still the one read. */
async function writeAsk(db: SupabaseClient, userId: string, t: LaneIndexRow, ask: string | null): Promise<void> {
  let query = db
    .from('email_thread_index')
    .update({ ask, ask_message_id: t.provider_message_id })
    .eq('user_id', userId)
    .eq('provider_thread_id', t.provider_thread_id)
    .eq('provider_message_id', t.provider_message_id!)
  query = t.account_id ? query.eq('account_id', t.account_id) : query.is('account_id', null)
  const { error } = await query
  if (error) throw Object.assign(new Error(`ask write failed: ${error.message}`), { code: error.code })
}

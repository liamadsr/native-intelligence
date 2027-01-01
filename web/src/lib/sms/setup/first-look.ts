/**
 * The free first look: two weeks of one mailbox, read live (nothing is stored
 * but the one thread found and the reply shown, in text_signup.find), to the
 * one person most in need of an answer and a reply to send them.
 *
 * Other people's words go to the model fenced, and its answer is checked: the
 * thread must be one it was given, the name must be in the sender's own line,
 * and who the reply goes to comes from that message's headers, never from the
 * model.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { surfaceModel } from '@/lib/ai/model-defaults'
import { logRunUsage } from '@/lib/writing/review'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { automatedThreadReason } from '@/lib/email/automated-sender'
import { draftGuardProblem } from '@/lib/email/draft-guard'
import { mailboxAddresses, replyRecipients } from '@/lib/email/reply-policy'
import { ownMailAddresses } from '@/lib/email/own-addresses'
import { ownedMailbox, type LiveMailbox } from '@/lib/email/thread-mailbox'
import { readEmailThread, type EmailMessageForAI, type EmailThreadForAI } from '@/lib/email/email-read-service'
import { listAccountEvents, type CalendarEvent } from '@/lib/integrations/calendar'
import { getValidTokenForAccount } from '@/lib/oauth/token-manager'
import type { MailProvider } from './words'
import { plainLetters, type SetupFind, type TextSignup } from './store'

export const LOOK_BACK_DAYS = 14
/** Threads opened, and threads shown to the model, at most; and how much of each. */
export const THREADS_READ = 30
export const THREADS_SHOWN = 8
const BODY_MAX = 1_200
export const REPLY_MAX = 600
const FIND_MAX = 260
const DAY_MS = 24 * 60 * 60_000

const FirstLookSchema = z.object({
  pick: z.number().int().describe('The number of the thread, or 0 when nobody is waiting'),
  who: z.string().nullable(),
  find: z.string(),
  reply: z.string(),
})
const RewordSchema = z.object({ reply: z.string() })

export interface WaitingThread {
  threadId: string
  messageId: string
  from: string
  to: string
  subject: string
  text: string
  at: string
}

export type FirstLook = { kind: 'found'; find: SetupFind; words: string } | { kind: 'nothing' } | { kind: 'unreadable' }

export interface FirstLookDeps {
  run?: typeof runUtilityTask
  mailbox?: (userId: string, accountId: string) => Promise<LiveMailbox | null>
  threadIds?: (mailbox: LiveMailbox, sinceMs: number) => Promise<string[]>
  readThread?: typeof readEmailThread
  events?: (db: SupabaseClient, userId: string, nowMs: number) => Promise<CalendarEvent[] | null>
  own?: typeof ownMailAddresses
  now?: () => number
}

/** The inbox's recent threads, newest first. Throws when the mailbox refuses. */
export async function recentThreadIds(mailbox: LiveMailbox, sinceMs: number, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const headers = { Authorization: `Bearer ${mailbox.token}` }
  const ids: string[] = []
  if (mailbox.provider === 'google') {
    const q = `in:inbox after:${Math.floor(sinceMs / 1000)} -category:promotions -category:social -category:forums`
    const res = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=${encodeURIComponent(q)}`, { headers })
    if (!res.ok) throw new Error(`Gmail list failed: ${res.status}`)
    for (const m of ((await res.json()) as { messages?: Array<{ threadId?: unknown }> }).messages ?? []) if (typeof m.threadId === 'string') ids.push(m.threadId)
  } else {
    const params = new URLSearchParams({
      $filter: `receivedDateTime ge ${new Date(sinceMs).toISOString()}`,
      $orderby: 'receivedDateTime desc',
      $select: 'conversationId',
      $top: '100',
    })
    const res = await fetchImpl(`https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?${params}`, { headers })
    if (!res.ok) throw new Error(`Outlook list failed: ${res.status}`)
    for (const m of ((await res.json()) as { value?: Array<{ conversationId?: unknown }> }).value ?? []) if (typeof m.conversationId === 'string') ids.push(m.conversationId)
  }
  return [...new Set(ids)].slice(0, THREADS_READ)
}

const latestOf = (thread: EmailThreadForAI | null): EmailMessageForAI | null => (thread?.messages ?? []).filter((m) => !m.isDraft).at(-1) ?? null

/** The thread as somebody waiting, or null: the last word is another person's, not a machine's, and there is an address to answer. Pure. */
export function waitingIn(thread: EmailThreadForAI | null, mailboxEmail: string | null, own: ReadonlySet<string>): WaitingThread | null {
  const latest = latestOf(thread)
  if (!thread || !latest?.messageId) return null
  const from = mailboxAddresses(latest.from)[0]
  if (!from || own.has(from) || automatedThreadReason(thread.messages, mailboxEmail)) return null
  const to = replyRecipients(latest).filter((a) => !own.has(a))
  // One person, and the one who wrote: a Reply-To elsewhere isn't who the text would name.
  if (to.length !== 1 || to[0] !== from) return null
  return { threadId: thread.threadId, messageId: latest.messageId, from: latest.from, to: to[0], subject: latest.subject, text: latest.bodyText.slice(0, BODY_MAX), at: latest.dateISO ?? latest.date ?? '' }
}

async function calendarAhead(db: SupabaseClient, userId: string, nowMs: number): Promise<CalendarEvent[] | null> {
  try {
    const { data } = await db.from('connected_account').select('id, provider').eq('user_id', userId).eq('capability', 'calendar').eq('is_enabled', true).limit(1)
    const account = (data as Array<{ id: string; provider: 'google' | 'microsoft' }> | null)?.[0]
    const token = account ? await getValidTokenForAccount(account.id) : null
    if (!account || !token) return null
    return await listAccountEvents(account.provider, token.token, { timeMin: new Date(nowMs).toISOString(), timeMax: new Date(nowMs + LOOK_BACK_DAYS * DAY_MS).toISOString(), maxResults: 30, strict: true })
  } catch {
    return null
  }
}

/** Everything the model reads. Pure. */
export function firstLookMessage(threads: readonly WaitingThread[], events: readonly CalendarEvent[] | null, nowMs: number): string {
  const mail = threads.map((t, i) => `Thread ${i + 1}\n${wrapUntrusted(`From: ${t.from}\nSent: ${t.at}\nSubject: ${t.subject}\n\n${t.text}`)}`).join('\n\n')
  const calendar =
    events === null
      ? 'The calendar is not connected: say nothing about what is free.'
      : events.length >= 30
        ? 'The calendar is too full to list: say nothing about what is free.'
        : `On the calendar in the next two weeks:\n${wrapUntrusted(events.map((e) => `${e.start} to ${e.end}: ${e.title.slice(0, 80)}`).join('\n') || 'nothing')}`
  return `Today is ${new Date(nowMs).toDateString()}.\n\n${mail}\n\n${calendar}`
}

const oneLine = (s: string) => plainLetters(s).replace(/\s+/g, ' ').trim()
const hasLink = (s: string) => /https?:|www\./i.test(s)

/** A reply that may be shown, or null. */
function usableReply(text: string, context: Parameters<typeof draftGuardProblem>[1]): string | null {
  const reply = plainLetters(text).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().replace(/^"|"$/g, '').trim()
  if (!reply || reply.length > REPLY_MAX || /\[[^\]]{2,}\]|NEEDS INPUT/i.test(reply) || hasLink(reply)) return null
  return draftGuardProblem(reply, context) ? null : reply
}

const callerName = (signup: TextSignup) => signup.ownerName?.trim().slice(0, 60) || 'the owner'

async function ask<T>(db: SupabaseClient, signup: TextSignup, kind: 'setup_first_look' | 'setup_reword', schema: z.ZodType<T>, message: string, business: string | null, run: typeof runUtilityTask): Promise<T> {
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await run({
      kind,
      supabase: db,
      workspaceId: signup.workspaceId,
      userId: signup.userId,
      // Pinned: the price reserved for it (./ai-allowance.ts) is this model's, and a free account's own settings never route it.
      model: surfaceModel('drafting'),
      params: { userName: callerName(signup), ...(business ? { business: business.slice(0, 60) } : {}) },
      outputSchema: schema,
      message,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(signup.userId, kind, report, result, started, { workspace_id: signup.workspaceId })
  }
  return schema.parse((result as unknown as { object: unknown }).object)
}

/** Look once. Never throws: what can't be read says so. */
export async function firstLook(db: SupabaseClient, signup: TextSignup, accountId: string, deps: FirstLookDeps = {}): Promise<FirstLook> {
  const nowMs = (deps.now ?? Date.now)()
  try {
    const mailbox = await (deps.mailbox ?? ownedMailbox)(signup.userId, accountId)
    if (!mailbox) return { kind: 'unreadable' }
    const own = await (deps.own ?? ownMailAddresses)(db, signup.userId)
    if (mailbox.email) own.add(mailbox.email.toLowerCase())
    const ids = await (deps.threadIds ?? recentThreadIds)(mailbox, nowMs - LOOK_BACK_DAYS * DAY_MS)
    const waiting: WaitingThread[] = []
    let read = 0
    for (let i = 0; i < ids.length && waiting.length < THREADS_SHOWN; i += 5) {
      const threads = await Promise.all(
        ids.slice(i, i + 5).map((id) => (deps.readThread ?? readEmailThread)(signup.userId, id, signup.workspaceId, { accountId, provider: mailbox.provider }).catch(() => null)),
      )
      read += threads.filter(Boolean).length
      for (const thread of threads) {
        const found = waitingIn(thread, mailbox.email, own)
        if (found) waiting.push(found)
      }
    }
    if (ids.length && !read) return { kind: 'unreadable' }
    const shown = waiting.slice(0, THREADS_SHOWN)
    if (!shown.length) return { kind: 'nothing' }

    const { data: workspace } = await db.from('workspace').select('name').eq('id', signup.workspaceId).maybeSingle<{ name: string | null }>()
    const events = await (deps.events ?? calendarAhead)(db, signup.userId, nowMs)
    const answer = await ask(db, signup, 'setup_first_look', FirstLookSchema, firstLookMessage(shown, events, nowMs), workspace?.name ?? null, deps.run ?? runUtilityTask)
    const thread = shown[answer.pick - 1]
    if (!thread) return { kind: 'nothing' }
    const words = oneLine(answer.find)
    const reply = usableReply(answer.reply, { ownAddresses: own, ownerName: signup.ownerName, recipients: [thread.to], replyingTo: thread.from })
    if (!reply || !words || words.length > FIND_MAX || hasLink(words)) {
      console.warn('[text-setup] first look not usable')
      return { kind: 'unreadable' }
    }
    return {
      kind: 'found',
      words,
      find: { accountId, provider: mailbox.provider as MailProvider, threadId: thread.threadId, messageId: thread.messageId, to: thread.to, subject: thread.subject.slice(0, 300), who: nameIn(answer.who, thread.from), reply, rewords: 0 },
    }
  } catch (err) {
    console.warn('[text-setup] first look failed:', err instanceof Error ? err.message : err)
    return { kind: 'unreadable' }
  }
}

/** The name to text, only when the sender's own line carries it. Pure. */
export function nameIn(who: string | null, from: string): string | null {
  const name = who ? oneLine(who) : ''
  const shown = from.replace(/<[^>]*>/, '').toLowerCase()
  return name.length > 1 && name.length <= 60 && name.toLowerCase().split(' ').every((w) => shown.includes(w)) ? name.split(' ')[0] : null
}

/** The reply, changed as they asked; null when it can't be. Never throws. */
export async function rewordReply(db: SupabaseClient, signup: TextSignup, change: string, deps: Pick<FirstLookDeps, 'run' | 'readThread' | 'own'> = {}): Promise<string | null> {
  const { find } = signup
  if (!find.reply || !find.threadId || !find.to) return null
  try {
    const own = await (deps.own ?? ownMailAddresses)(db, signup.userId)
    const thread = await (deps.readThread ?? readEmailThread)(signup.userId, find.threadId, signup.workspaceId, { accountId: find.accountId ?? null, provider: find.provider ?? null })
    const answered = thread?.messages.find((m) => m.messageId === find.messageId)
    const message = `The reply now:\n${find.reply}\n\nWhat ${callerName(signup)} asks for:\n${change.slice(0, 600)}\n\nThe email it answers:\n${wrapUntrusted((answered?.bodyText ?? 'not available').slice(0, BODY_MAX))}`
    const { reply } = await ask(db, signup, 'setup_reword', RewordSchema, message, null, deps.run ?? runUtilityTask)
    return usableReply(reply, { ownAddresses: own, ownerName: signup.ownerName, recipients: [find.to], replyingTo: answered?.from ?? null })
  } catch (err) {
    console.warn('[text-setup] reword failed:', err instanceof Error ? err.message : err)
    return null
  }
}

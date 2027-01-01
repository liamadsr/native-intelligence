/**
 * Two lines on a long thread, under its title (page "Mail: lanes, snooze and
 * one Send" in the master design file): Settled, and Still open. One call on the utility agent (kind `mail_summary`) when a thread of
 * five emails or more is opened. It is kept nowhere: the page holds it while
 * it is open (components/email/lanes/use-thread-summary.ts).
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { logRunUsage } from '@/lib/writing/review'
import { draftingBlocked } from './arrival-drafts'
import { readEmailThread } from './email-read-service'
import { SUMMARY_FROM, type ThreadSummary } from './summary-from'
import { ownMailAddresses } from './own-addresses'
import { currentThreadTrust } from './trust-state'
import { wrapUntrusted } from './untrusted'

/** The emails read: the first, for what it is about, and the newest ones. */
const READ_MAX = 14
const BODY_MAX = 1_200
export const SUMMARY_MAX = 140

export const MailSummarySchema = z.object({ settled: z.string().nullable(), open: z.string().nullable() })

/** One plain line, or null: too long, a link, or a number no email has. Pure. */
export function groundLine(answer: string | null, mail: string): string | null {
  const line = answer?.replace(/\s+/g, ' ').trim().replace(/\.$/, '') ?? ''
  if (line.length < 4 || line.length > SUMMARY_MAX || /https?:|www\.|[<>]/i.test(line)) return null
  const said = mail.replace(/[\s,]/g, '')
  return (line.match(/\d[\d,.:]*\d|\d/g) ?? []).every((n) => said.includes(n.replace(/,/g, ''))) ? line : null
}

/** What each half may say; null when neither may. Pure. */
export function groundSummary(answer: ThreadSummary, mail: string): ThreadSummary | null {
  const said = { settled: groundLine(answer.settled, mail), open: groundLine(answer.open, mail) }
  return said.settled || said.open ? said : null
}

export interface SummaryDeps {
  paused?: typeof readAgentPausedState
  blocked?: typeof draftingBlocked
  readThread?: typeof readEmailThread
  own?: typeof ownMailAddresses
  run?: typeof runUtilityTask
  plan?: (userId: string) => Promise<boolean>
}

/** The lines, and the message they are about; null when there are none to say, or nobody may be asked. */
export async function summarizeThread(
  db: SupabaseClient,
  scope: { userId: string; workspaceId: string; threadId: string },
  accountId: string | null,
  deps: SummaryDeps = {},
): Promise<ThreadSummary | null> {
  const { data } = await db.from('email_thread_index').select('trust, trust_message_id, provider_message_id').eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).eq('provider_thread_id', scope.threadId).limit(1)
  const row = (data as Array<Record<string, unknown>> | null)?.[0]
  if (!row || currentThreadTrust(row)) return null
  if ((await (deps.paused ?? readAgentPausedState)(db, scope.workspaceId).catch(() => 'unknown' as const)) !== 'active') return null
  if (await (deps.blocked ?? draftingBlocked)(db, scope.userId, scope.workspaceId)) return null
  const thread = await (deps.readThread ?? readEmailThread)(scope.userId, scope.threadId, scope.workspaceId, { accountId })
  const mails = thread?.messages.filter((m) => !m.isDraft) ?? []
  if (!thread || mails.length < SUMMARY_FROM) return null
  const read = mails.length > READ_MAX ? [mails[0], ...mails.slice(1 - READ_MAX)] : mails
  const text = read.map((m) => `From: ${m.from}\nDate: ${m.date}\n\n${m.bodyText.slice(0, BODY_MAX)}`).join('\n\n---\n\n')

  const own = await (deps.own ?? ownMailAddresses)(db, scope.userId)
  const plan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(scope.userId)
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'mail_summary',
      supabase: db,
      workspaceId: scope.workspaceId,
      userId: scope.userId,
      ...(plan ? { chatgptPlan: true } : {}),
      outputSchema: MailSummarySchema,
      message: `The person's mailbox: ${[...own].join(', ') || 'unknown'}\nOldest first.\n\n${wrapUntrusted(`Subject: ${thread.subject}\n\n${text}`)}`,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(scope.userId, 'mail_summary', report, result, started, { workspace_id: scope.workspaceId })
  }
  return groundSummary(MailSummarySchema.parse((result as unknown as { object: unknown }).object), `${thread.subject}\n${text}`)
}

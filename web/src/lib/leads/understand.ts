/**
 * What a new mail says about a lead: someone asking for work, a phone
 * service's alert about a call, or neither. One small call on the utility
 * agent (kind `lead_intake`), and only for mail that could be one of the two:
 * a phone alert has to look like one first (looksLikePhoneAlert).
 *
 * The mail is another person's words: it goes to the model fenced, and nothing
 * the model answers is taken on trust. A phone number counts only when the
 * mail has it, a name only when the mail says it.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { normalizePhone } from '@/lib/crm/import/record'
import type { EmailMessageForAI } from '@/lib/email/email-read-service'
import { labelledValues } from './site-mail'
import { phoneKey } from './types'

/** The mail read, clipped. */
const BODY_MAX = 6_000

export const LeadIntakeSchema = z.object({
  kind: z.enum(['work_request', 'phone_call', 'spam_call', 'other']),
  name: z.string().nullable().describe("The person's name as the mail gives it, or null"),
  phone: z.string().nullable().describe("The caller's phone number as the mail gives it, or null"),
  request: z.string().nullable().describe('What they asked for, in at most 12 plain words, or null'),
  said_yes_to_texts: z.boolean().nullable().describe('true or false only when the mail says whether they agreed to get texts, else null'),
})
export type LeadIntake = z.infer<typeof LeadIntakeSchema>

/** Every phone number written in a text, as its last ten digits. Pure. */
export function phonesIn(text: string): string[] {
  const found = text.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g) ?? []
  return [...new Set(found.map((p) => phoneKey(p)).filter((p): p is string => p !== null))]
}

const CALL_WORDS = /\b(?:missed call|new call|call(?:er)?(?: from| summary| report| details| transcript)|incoming call|answered (?:a|your) call|voice ?mail|voice message|caller(?: id| name| number)?|call (?:recording|duration|log)|receptionist|you (?:have|got) a (?:new )?call|new message from)\b/i

/** A text that speaks of a call, such as a subject. Pure. */
export const mentionsCall = (text: string): boolean => CALL_WORDS.test(text)

/** A phone service's alert, by its shape: it writes about a call and names a number. Pure. */
export function looksLikePhoneAlert(message: Pick<EmailMessageForAI, 'subject' | 'bodyText'>): boolean {
  const text = `${message.subject ?? ''}\n${(message.bodyText ?? '').slice(0, BODY_MAX)}`
  return CALL_WORDS.test(text) && phonesIn(text).length > 0
}

const SPAM_CALL = /\b(?:spam|robo-?call|telemarket\w*|sales call|solicit\w*|wrong number|hung up|hang-?up|no message|unwanted)\b/i

/**
 * An alert read with no model, for while nothing may be read: the caller's
 * number when a label names it or the mail has only one, and what the labels
 * say. Null when the number can't be told apart. Pure.
 */
export function callByShape(message: Pick<EmailMessageForAI, 'subject' | 'bodyText'>): LeadIntake | null {
  const text = `${message.subject ?? ''}\n${(message.bodyText ?? '').slice(0, BODY_MAX)}`
  const v = labelledValues(text)
  const all = phonesIn(text)
  const named = phonesIn(`${v.phone ?? ''}`)[0] ?? phonesIn(/\b(?:caller|from)\b[^\n]{0,60}/i.exec(text)?.[0] ?? '')[0]
  const key = named ?? (all.length === 1 ? all[0] : null)
  if (!key) return null
  const line = (s: string | undefined, max: number) => s?.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, max) || null
  return groundIntake({ kind: SPAM_CALL.test(text) ? 'spam_call' : 'phone_call', name: line(v.name, 60), phone: key, request: line(v.message, 160), said_yes_to_texts: null }, text)
}

/** The answer with everything the mail does not back up taken out. Pure. */
export function groundIntake(answer: LeadIntake, text: string): LeadIntake {
  const key = phoneKey(answer.phone)
  const lower = text.toLowerCase()
  const name = answer.name?.replace(/\s+/g, ' ').trim() ?? ''
  const named = name.length > 1 && name.length <= 80 && name.toLowerCase().split(' ').every((word) => lower.includes(word)) && !/unknown|anonymous|no name|caller/i.test(name)
  const request = answer.request?.replace(/\s+/g, ' ').trim().replace(/\.$/, '') ?? ''
  return {
    kind: answer.kind,
    name: named ? name : null,
    phone: key && phonesIn(text).includes(key) ? normalizePhone(answer.phone) : null,
    request: request && !/https?:|www\./i.test(request) ? request.slice(0, 200) : null,
    said_yes_to_texts: answer.said_yes_to_texts,
  }
}

export interface UnderstandDeps {
  run?: typeof runUtilityTask
}

/** Reads one mail. Throws when the call fails (that mail is tried again a little later). */
export async function understandLeadMail(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; chatgptPlan?: boolean; message: Pick<EmailMessageForAI, 'from' | 'subject' | 'bodyText'> },
  deps: UnderstandDeps = {},
): Promise<LeadIntake> {
  const body = (args.message.bodyText ?? '').slice(0, BODY_MAX)
  const text = `From: ${args.message.from}\nSubject: ${args.message.subject ?? ''}\n\n${body}`
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'lead_intake',
      supabase: db,
      workspaceId: args.workspaceId,
      userId: args.userId,
      ...(args.chatgptPlan ? { chatgptPlan: true } : {}),
      outputSchema: LeadIntakeSchema,
      message: wrapUntrusted(text)!,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(args.userId, 'lead_intake', report, result, started, { workspace_id: args.workspaceId })
  }
  return groundIntake(LeadIntakeSchema.parse((result as unknown as { object: unknown }).object), text)
}

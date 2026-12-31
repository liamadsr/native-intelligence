/**
 * What the caller's latest words say about the job: one small call on the
 * utility agent (kind `customer_call`), at each hand-off from the voice. It
 * only reads. Prices, open times, distances and whether something may be
 * booked are the server's (./brain.ts), and what matters most, the yes to a
 * read-back, counts only when its words are in the transcript.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { normalizeE164 } from '@/lib/twilio/phone'
import type { CallItem, CallTurn } from './types'

export const HeardSchema = z.object({
  intent: z.enum(['job', 'question', 'change', 'person', 'problem', 'sales', 'goodbye', 'none']),
  name: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  items: z
    .array(z.object({ what: z.string(), width_ft: z.number().nullable(), length_ft: z.number().nullable(), quantity: z.number().int().nullable() }))
    .max(20)
    .nullable()
    .describe('The whole list as it stands now, only when their latest words changed it; else null'),
  day: z.string().nullable().describe('YYYY-MM-DD'),
  time: z.string().nullable().describe('HH:MM, 24 h'),
  answer: z.enum(['yes', 'no']).nullable(),
  answer_words: z.string().nullable().describe('Their exact words of that yes or no'),
  message: z.string().nullable(),
})
export type HeardRaw = z.infer<typeof HeardSchema>

export interface Heard {
  intent: HeardRaw['intent']
  name: string | null
  address: string | null
  phone: string | null
  items: CallItem[] | null
  day: string | null
  time: string | null
  answer: 'yes' | 'no' | null
  answerWords: string | null
  message: string | null
}

export const NOTHING_HEARD: Readonly<Heard> = Object.freeze({ intent: 'none', name: null, address: null, phone: null, items: null, day: null, time: null, answer: null, answerWords: null, message: null }) as Readonly<Heard>

const clip = (v: string | null, max: number): string | null => {
  const s = (v ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  return s && !/^(null|none|unknown|n\/a)$/i.test(s) ? s.slice(0, max) : null
}
const feet = (n: number | null) => (typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 1000 ? Math.round(n * 100) / 100 : undefined)

/** The answer in the shapes the rest uses, anything malformed left out. Pure. */
export function settleHeard(raw: HeardRaw): Heard {
  return {
    intent: raw.intent,
    name: clip(raw.name, 80),
    address: clip(raw.address, 200),
    phone: normalizeE164(raw.phone),
    items:
      raw.items
        ?.map((i): CallItem | null => {
          const what = clip(i.what, 80)
          const width = feet(i.width_ft)
          const length = feet(i.length_ft)
          return what ? { what, ...(width && length ? { width, length } : {}), quantity: Math.min(200, Math.max(1, i.quantity ?? 1)) } : null
        })
        .filter((i): i is CallItem => i !== null) ?? null,
    day: raw.day && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) && Number.isFinite(Date.parse(raw.day)) ? raw.day : null,
    time: raw.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : null,
    answer: raw.answer,
    answerWords: clip(raw.answer_words, 200),
    message: clip(raw.message, 400),
  }
}

export interface HearInput {
  userId: string
  workspaceId: string
  /** "Wednesday, December 30, 2026", on the business's clock. */
  today: string
  /** What the server already has, as plain lines. */
  known: string
  /** What the agent asked or read back last, or null. */
  asked: string | null
  before: readonly CallTurn[]
  words: string
}

/** The task's message. Everything said on the call is fenced. Pure. */
export function heardMessage(input: Omit<HearInput, 'userId' | 'workspaceId'>): string {
  const before = input.before
    .slice(-14)
    .map((t) => `${t.who === 'agent' ? 'Agent' : 'Caller'}: ${t.text}`)
    .join('\n')
    .slice(-3_000)
  return [`Today is ${input.today}.`, `What is already known:\n${input.known || 'Nothing yet.'}`, `What the agent was asking for: ${input.asked ?? 'nothing yet'}`, `The call so far:\n${wrapUntrusted(before || '(nothing)')}`, `The caller's latest words:\n${wrapUntrusted(input.words)}`].join('\n\n')
}

/** Reads the latest words. Throws when the call to the agent fails. */
export async function hearCaller(db: SupabaseClient, input: HearInput, deps: { run?: typeof runUtilityTask } = {}): Promise<Heard> {
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'customer_call',
      supabase: db,
      workspaceId: input.workspaceId,
      userId: input.userId,
      outputSchema: HeardSchema,
      message: heardMessage(input),
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    // Never waited for: someone is on the line.
    void logRunUsage(input.userId, 'customer_call', report, result, started, { workspace_id: input.workspaceId }).catch(() => {})
  }
  return settleHeard(HeardSchema.parse((result as unknown as { object: unknown }).object))
}

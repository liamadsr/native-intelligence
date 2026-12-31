/**
 * Which question is which, asked once per form: one small call on the utility
 * agent, on the form's first entry. The answer may only point at questions the
 * form really has; anything else, or no answer, leaves the guess by shape.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { logRunUsage } from '@/lib/writing/review'
import { emailIn, guessQuestions, phoneIn, realQuestions } from './questions'
import { PARTS, type Answer, type QuestionMap } from './types'

const number = z.number().int().nullable()
export const MatchSchema = z.object({ name: number, phone: number, email: number, date: number, message: number })

/** The numbered answer as this form's own questions, over the guess. A phone or an email has to look like one. Pure. */
export function matched(answer: z.infer<typeof MatchSchema>, answers: readonly Answer[]): QuestionMap {
  const guess = guessQuestions(answers)
  const map: QuestionMap = {}
  for (const part of PARTS) {
    const a = answer[part] === null ? undefined : answers[answer[part] - 1]
    if (!a || (part === 'email' && !emailIn(a.a)) || (part === 'phone' && !phoneIn(a.a))) continue
    map[part] = a.q
  }
  // How to reach them is never left out because the model missed it.
  return realQuestions({ ...(guess.email ? { email: guess.email } : {}), ...(guess.phone ? { phone: guess.phone } : {}), ...map }, answers)
}

export async function matchQuestions(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; chatgptPlan?: boolean; answers: readonly Answer[] },
  deps: { run?: typeof runUtilityTask } = {},
): Promise<QuestionMap> {
  const text = args.answers.slice(0, 40).map((a, i) => `${i + 1}. ${a.q}\n   ${a.a.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'form_questions',
      supabase: db,
      workspaceId: args.workspaceId,
      userId: args.userId,
      ...(args.chatgptPlan ? { chatgptPlan: true } : {}),
      outputSchema: MatchSchema,
      message: wrapUntrusted(text)!,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(args.userId, 'form_questions', report, result, started, { workspace_id: args.workspaceId })
  }
  return matched(MatchSchema.parse((result as unknown as { object: unknown }).object), args.answers)
}

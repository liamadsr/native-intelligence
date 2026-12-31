/**
 * Whether a search can start for this person, and what the page says when it
 * can't: read before the press, so nobody presses a button that has to fail.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isAdminEmail } from '@/lib/admin-emails'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { readMonthlySpend } from './run-shared'
import { KEY_REFUSED_ERROR, NO_AI_FOR_RUN, ESTIMATED_DISCOVERY_CALL_DOLLARS, monthlyCapVerdict, nextMonthStartIso, PROSPECTING_MONTHLY_CAP_DOLLARS } from './spend'
import { planRefused } from './plan-refused'
import type { PressRequest, ProspectingPressRow } from './types'

/** Why Find clients is off. */
export type NotReadyReason = 'needs_plan' | 'not_set_up' | 'month_limit'

export interface ProspectingReady {
  reason: NotReadyReason | null
  month_spent_dollars: number
  cap_dollars: number
  resets_at: string
  /** Runs this server: sees where to add credits and the key. */
  runs_server: boolean
  /** Searches run on their own ChatGPT plan and cost nothing here. */
  own_plan: boolean
  /** This person's last press, when it was refused before anything was found: what
   *  they typed goes back in the box. No reason when what stopped it is over, or
   *  is the page's own `reason`. */
  refused: { reason: 'no_credits' | 'key_refused' | 'no_ai' | null; request: PressRequest; find_people?: boolean } | null
}

/** A refusal is shown for a day, or until the next press. */
const REFUSED_FOR_MS = 24 * 60 * 60_000

export async function readReady(
  service: SupabaseClient,
  args: { workspaceId: string; userId: string; userEmail: string | null; now?: Date },
): Promise<ProspectingReady> {
  const now = args.now ?? new Date()
  const [noSeat, ownPlan, spent, last] = await Promise.all([
    lacksPaidSeat(args.userId),
    chatgptPlanFor(args.userId),
    readMonthlySpend(service, args.workspaceId, '', now),
    lastPressOf(service, args),
  ])
  const hasKey = !!process.env.EXA_API_KEY?.trim()
  const reason: NotReadyReason | null = noSeat
    ? 'needs_plan'
    : ownPlan
      ? null
      : !hasKey
        ? 'not_set_up'
        : monthlyCapVerdict(spent).remaining < ESTIMATED_DISCOVERY_CALL_DOLLARS
          ? 'month_limit'
          : null
  // Only a press that left nothing behind: one with a list says so on its list.
  const turnedAway =
    last !== null &&
    !last.list_id &&
    now.getTime() - Date.parse(last.created_at) < REFUSED_FOR_MS &&
    (last.status === 'no_credits' || last.status === 'not_set_up' || last.status === 'month_limit' || (last.status === 'failed' && planRefused(last.error)))
  return {
    reason,
    month_spent_dollars: spent,
    cap_dollars: PROSPECTING_MONTHLY_CAP_DOLLARS,
    resets_at: nextMonthStartIso(now),
    runs_server: isAdminEmail(args.userEmail),
    own_plan: ownPlan,
    refused: turnedAway ? { reason: refusedReason(last), request: last.request, find_people: last.find_people } : null,
  }
}

function refusedReason(press: Pick<ProspectingPressRow, 'status' | 'error'>): 'no_credits' | 'key_refused' | 'no_ai' | null {
  if (press.status === 'no_credits') return 'no_credits'
  if (press.status === 'not_set_up' && (press.error ?? '').includes(KEY_REFUSED_ERROR)) return 'key_refused'
  return press.error === NO_AI_FOR_RUN ? 'no_ai' : null
}

async function lastPressOf(service: SupabaseClient, args: { workspaceId: string; userId: string }): Promise<Pick<ProspectingPressRow, 'list_id' | 'status' | 'error' | 'request' | 'find_people' | 'created_at'> | null> {
  const { data, error } = await service
    .from('prospecting_press')
    .select('list_id, status, error, request, find_people, created_at')
    .eq('workspace_id', args.workspaceId)
    .eq('started_by', args.userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`prospecting_press read failed: ${error.message}`)
  return (data as unknown as ProspectingPressRow | null) ?? null
}

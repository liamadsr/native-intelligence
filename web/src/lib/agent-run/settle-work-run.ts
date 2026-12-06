/**
 * The terminal settle of a WORK run (result 'work_completed'), lifted out of
 * POST /api/internal/agent-run/outcome so a run handed to the person's own
 * coding agent (models-and-jobs phase 5: src/lib/agent-run/own-agent-run.ts)
 * settles through the very same writer when its background session finishes.
 * The route answers with what this returns; the own-agent path reads `body.ok`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { placeRunSuggestions } from '@/lib/suggestions/deliver'
import { resolveWorkItemIdForAgentRun } from '@/lib/work/touch'
import { mirrorAgentRunStatus, type AgentRunDeliverable } from '@/lib/work/agent-run-mirror'
import { emitChildSettled } from '@/lib/agent-run/delegation'
import { moveActionToReview } from '@/lib/actions/agent-finish'
import { statusChangeDepthForWorkRun } from '@/lib/agent-run/run-work-spec-rebuild'
import { requestMemorySummary } from '@/lib/work/agent-memory'
import { evaluateExpects, normalizeWorkExpects } from '@/lib/work/roles'
import type { WorkDeliverable } from '@/lib/agent-run/types'

/** What the outcome route answers (status + JSON body). */
export interface SettleWorkRunAnswer {
  status: number
  body: { ok?: boolean; alreadySettled?: boolean; error?: string; code?: string }
}

const answer = (status: number, body: SettleWorkRunAnswer['body']): SettleWorkRunAnswer => ({ status, body })

const TERMINAL = new Set(['pr_open', 'completed', 'failed', 'canceled'])
/** Clamp for the settle-time result summary written onto agent_run.result_summary. */
export const RESULT_SUMMARY_MAX_CHARS = 2000
/** Cap on the number of deliverables a work run may report. */
const MAX_DELIVERABLES = 24

const DELIVERABLE_TYPES = new Set(['email_draft', 'document', 'action', 'entity'])

/**
 * Validate + normalize the model-supplied deliverables. Drops malformed entries
 * (never fails the settle over them — a bad deliverable is a UI gap, not a stuck
 * run); caps the list; trims strings; keeps `entity_type` only for type 'entity'.
 */
export function sanitizeDeliverables(raw: unknown): WorkDeliverable[] {
  if (!Array.isArray(raw)) return []
  const out: WorkDeliverable[] = []
  for (const item of raw) {
    if (out.length >= MAX_DELIVERABLES) break
    if (!item || typeof item !== 'object') continue
    const d = item as Record<string, unknown>
    const type = typeof d.type === 'string' ? d.type : ''
    const id = typeof d.id === 'string' ? d.id.trim() : ''
    const label = typeof d.label === 'string' ? d.label.trim() : ''
    if (!DELIVERABLE_TYPES.has(type) || !id || !label) continue
    const deliverable: WorkDeliverable = { type: type as WorkDeliverable['type'], id, label }
    if (type === 'entity' && typeof d.entity_type === 'string' && d.entity_type.trim()) {
      deliverable.entity_type = d.entity_type.trim()
    }
    out.push(deliverable)
  }
  return out
}

/**
 * Terminal settle for a WORK run (result='work_completed'). The single writer of:
 *   - agent_run.status='completed' + finished_at + result_summary (clamped) +
 *     deliverables (validated),
 *   - the tracked action → REVIEW, not Done (moveActionToReview: a state named
 *     like review, else its started state; agent_run_status='idle'). The
 *     person's Reviewed on the job marks it Done (decision 9),
 *   - a `work_run_ready` notification (target_type='agent_run', target_id=run id)
 *     for the triggering user, deep-linking the run.
 *
 * Idempotent: a second finish_work against an already-terminal run is a no-op
 * success (200 alreadySettled). A canceling/canceled row is NOT resurrected — the
 * watcher owns settling that (409 RUN_CANCELED), exactly like the coding path.
 */
export async function settleWorkRun(
  supabase: SupabaseClient,
  claims: { agentRunId: string; workspaceId: string },
  body: { summary?: unknown; deliverables?: unknown },
): Promise<SettleWorkRunAnswer> {
  const summary = typeof body.summary === 'string' ? body.summary : ''
  if (!summary.trim()) {
    return answer(400, { error: 'summary is required', code: 'INVALID_SUMMARY' })
  }
  const resultSummary = summary.trim().slice(0, RESULT_SUMMARY_MAX_CHARS)
  const deliverables = sanitizeDeliverables(body.deliverables)

  // Load the run + its tracked action (team + title come off the action).
  const { data: run } = await supabase
    .from('agent_run')
    .select('id, status, kind, action_id, attention_item_id, triggered_by, expects, ai_team_member_id, origin, origin_depth')
    .eq('id', claims.agentRunId)
    .eq('workspace_id', claims.workspaceId)
    .maybeSingle()
  if (!run) {
    return answer(404, { error: 'agent run not found' })
  }
  if (run.kind !== 'workspace') {
    return answer(400, { error: 'run is not a workspace run', code: 'WRONG_KIND' })
  }

  const currentStatus = run.status as string

  // Canceled guard (FIRST): a canceling/canceled run is not resurrected by a late
  // finish_work. The watcher owns settling canceling → canceled.
  if (currentStatus === 'canceling' || currentStatus === 'canceled') {
    return answer(409, { error: 'run was canceled — outcome ignored', code: 'RUN_CANCELED' })
  }

  // needs_input guard (Loops v3 Phase 3): a run parked on an unanswered question
  // MUST NOT be clobbered into 'completed' by a stray finish_work. The park and any
  // finish_work happen on DIFFERENT turns (the agent parks the turn on the ask, then
  // finishes on a LATER resumed turn), so this should never race in practice — but a
  // finish_work landing while the row is parked would erase the open question and
  // strand the user's answer. Refuse it; the CAS below is a second line of defence.
  if (currentStatus === 'needs_input') {
    return answer(409, { error: 'run is waiting on user input — outcome ignored', code: 'RUN_NEEDS_INPUT' })
  }

  // Idempotency on an already-terminal row. A second finish_work from a follow-up
  // turn against an already-settled run is a no-op that NEVER rewrites
  // result_summary / deliverables — the first settle owns them.
  if (TERMINAL.has(currentStatus)) {
    if (currentStatus === 'completed') {
      // Same terminal outcome replayed — safe no-op. The row's existing summary +
      // deliverables are untouched (we return before any write).
      return answer(200, { ok: true, alreadySettled: true })
    }
    // Conflicting terminal outcome (failed) — refuse to overwrite.
    return answer(409, { error: `run already settled as '${currentStatus}'`, code: 'OUTCOME_CONFLICT' })
  }

  const nowIso = new Date().toISOString()
  const actionId = run.action_id as string | null

  // ── Terminal settle on agent_run (CAS-guarded on the observed status) ────────
  // Guard against a concurrent terminal write (watcher settling canceled) in the
  // gap since our SELECT: only transition a row STILL in the status we observed.
  const { data: settled } = await supabase
    .from('agent_run')
    .update({
      status: 'completed',
      result_summary: resultSummary,
      deliverables,
      finished_at: nowIso,
    })
    .eq('id', claims.agentRunId)
    .eq('status', currentStatus)
    .select('id')
  if (!settled || settled.length === 0) {
    // We lost the CAS: the row changed status in the SELECT→UPDATE gap. Do NOT blindly
    // report success — re-read the WINNER and answer honestly, so the agent isn't told
    // "already settled; stop now" when the run was actually canceled/parked with the
    // outcome dropped (see the pre-CAS guards, which check the SAME statuses).
    const { data: winner } = await supabase
      .from('agent_run')
      .select('status')
      .eq('id', claims.agentRunId)
      .maybeSingle()
    const winnerStatus = (winner?.status as string | null) ?? null
    if (winnerStatus === 'completed') {
      // A concurrent completed-settle won — genuine idempotent replay.
      return answer(200, { ok: true, alreadySettled: true })
    }
    if (winnerStatus === 'canceling' || winnerStatus === 'canceled') {
      return answer(409, { error: 'run was canceled — outcome ignored', code: 'RUN_CANCELED' })
    }
    if (winnerStatus === 'needs_input') {
      return answer(409, { error: 'run is waiting on user input — outcome ignored', code: 'RUN_NEEDS_INPUT' })
    }
    // Anything else (failed, or a status we can't classify) — a real conflict; the
    // outcome was NOT recorded, so don't claim it was.
    return answer(409, { error: `run settled as '${winnerStatus ?? 'unknown'}' — outcome ignored`, code: 'OUTCOME_CONFLICT' })
  }

  // What the run was asked to hand back (agent_run.expects: a delegated child's
  // brief, an attempt's card) against what it did. A shortfall never fails the
  // run: an honest short result is reviewable. It rides on the ledger row, and
  // the parent of a delegated child reads it off the child (delegation.ts).
  const { unmet } = evaluateExpects(normalizeWorkExpects((run as { expects?: unknown }).expects), deliverables)

  // The ledger row settles with the deliverables the user now reviews.
  await mirrorAgentRunStatus(
    supabase,
    { agentRunId: claims.agentRunId, workspaceId: claims.workspaceId },
    {
      status: 'completed',
      summary: resultSummary,
      deliverables: deliverables as AgentRunDeliverable[],
      ...(unmet.length > 0 ? { expectsUnmet: unmet } : {}),
    },
  )
  // Suggestions the run staged without a document_id land in the first
  // document it delivered (src/lib/suggestions/deliver.ts). With no document
  // they stay homeless and expire a day on.
  const firstDocument = (deliverables as AgentRunDeliverable[]).find((d) => d.type === 'document' && d.id)
  if (firstDocument) {
    const trackedJobId = await resolveWorkItemIdForAgentRun(supabase, claims.agentRunId)
    if (trackedJobId) await placeRunSuggestions(supabase, { trackedJobId, documentId: firstDocument.id })
  }
  // A delegated child's parent picks its work back up.
  await emitChildSettled(supabase, { childRunId: claims.agentRunId, workspaceId: claims.workspaceId })
  // A run done as a teammate teaches that teammate's memory (plan row 15).
  await requestMemorySummary({
    agentRunId: claims.agentRunId,
    workspaceId: claims.workspaceId,
    teammateId: ((run as { ai_team_member_id?: string | null }).ai_team_member_id as string | null) ?? null,
  })

  // ── Tracked action → REVIEW, never Done (decision 9, Liam 2026-10-14) ──────
  // The agent finished; the person marks it Done from the review (the ledger's
  // Reviewed, resolve.ts settleWorkReview). One helper for every finish path
  // (src/lib/actions/agent-finish.ts): a team state named like review, else
  // where it is when started, else the first started state; agent_run_status
  // back to idle. A delegated action and a For you Start settle the same way.
  if (actionId) {
    const triggeredBy = ((run as { triggered_by?: string | null }).triggered_by as string | null) ?? null
    await moveActionToReview(supabase, {
      actionId,
      workspaceId: claims.workspaceId,
      // The run's terminal settle: its run status goes back to idle.
      resetRunStatus: true,
      // The status write is an AGENT's, at the depth the run's row says (the
      // flow loop guard), the same depth its tool calls carry.
      actor: triggeredBy
        ? {
            userId: triggeredBy,
            origin: {
              actor: 'agent',
              depth: statusChangeDepthForWorkRun(run as { origin?: string | null; origin_depth?: number | null }),
              run_id: claims.agentRunId,
            },
          }
        : null,
    })
  }

  // The "ready for review" push is the ledger's (`work_needs_you`, sent by the
  // mirror's needs_review transition above) — the one notification for work.

  return answer(200, { ok: true, alreadySettled: false })
}

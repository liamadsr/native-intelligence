/**
 * Where a work run thinks, decided at its dispatch (work-run-execute, before
 * its eve session starts; docs/plans/models-and-jobs.md phase 4): on the
 * model on the person's computer, when they set the run's job to "A local
 * model on <computer>" and that computer is there, else by the job's rule:
 * wait for it, fall back to our models, or skip.
 *
 * Only a run the person started for themselves goes to their computer: no
 * teammate (an AI teammate's run, whose drafts other members see) and no flow
 * (a loop's skill run). Everything else runs as before.
 *
 * The run is stamped:
 *   - local: agent_run.local_model_device_id (733): the spec rebuild then
 *     gives the work agent `localModel`, the local-model route takes its
 *     calls, and the tool route holds its risky calls for the person's yes;
 *   - our models instead: agent_run.fell_back_from = 'local' (732): its
 *     usage rows and its page say so.
 * A wait records an ai_job_wait (subject 'agent_run') and ends this
 * invocation: the run stays queued, holding no slot, and the wait's end
 * dispatches it again (run-waits.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { workRunJobKey } from './run-work-spec-rebuild'
import { LOCAL_ENGINE_JOBS, type JobEngine } from '@/lib/ai/jobs/catalog'
import { resolveJob } from '@/lib/ai/jobs/resolve'
import { routeLocalJob, type LocalDecision } from '@/lib/ai/jobs/local-route'
import { startJobWait, waitLabel } from '@/lib/ai/jobs/waits'
import { mirrorAgentRunStatus } from '@/lib/work/agent-run-mirror'
import { emitChildSettled } from './delegation'

type Svc = SupabaseClient

export type WorkRunLocalRoute =
  | { kind: 'go'; where: 'local' | 'ours' | 'unchanged' }
  | { kind: 'waiting'; waitId: string | null }
  | { kind: 'skipped'; reason: string }

type RunRow = {
  status: string
  triggered_by: string | null
  ai_team_member_id: string | null
  flow_id: string | null
  server_helper: string | null
  origin: string | null
  task_prompt: string | null
  local_model_device_id?: string | null
  fell_back_from?: string | null
}

const isMissingColumn = (e: { code?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204')

/** Settle a run that never started, with a plain reason (a skip, a cancelled wait). Conditional on `queued`. */
export async function settleQueuedRun(
  svc: Svc,
  ref: { agentRunId: string; workspaceId: string },
  outcome: { status: 'failed' | 'canceled'; reason: string },
): Promise<boolean> {
  const { data } = await svc
    .from('agent_run')
    .update({ status: outcome.status, error_message: outcome.reason.slice(0, 1000), finished_at: new Date().toISOString() })
    .eq('id', ref.agentRunId)
    .eq('workspace_id', ref.workspaceId)
    .eq('status', 'queued')
    .select('id, action_id')
    .maybeSingle()
  if (!data) return false
  const actionId = (data as { action_id?: string | null }).action_id ?? null
  if (actionId) await svc.from('actions').update({ agent_run_status: outcome.status }).eq('id', actionId)
  await mirrorAgentRunStatus(
    svc,
    ref,
    outcome.status === 'failed' ? { status: 'failed', error: outcome.reason } : { status: 'canceled', reason: outcome.reason },
  )
  await emitChildSettled(svc, { childRunId: ref.agentRunId, workspaceId: ref.workspaceId })
  return true
}

/** Stamp where a run thinks: a computer, our models after it, or neither. */
export async function stampRunModelPlace(
  svc: Svc,
  ref: { agentRunId: string; workspaceId: string },
  where: { deviceId: string } | { fellBackFrom: JobEngine | null } | { clear: true },
): Promise<void> {
  const patch =
    'deviceId' in where
      ? { local_model_device_id: where.deviceId, fell_back_from: null }
      : 'fellBackFrom' in where
        ? { local_model_device_id: null, fell_back_from: where.fellBackFrom }
        : { local_model_device_id: null }
  const { error } = await svc.from('agent_run').update(patch).eq('id', ref.agentRunId).eq('workspace_id', ref.workspaceId)
  if (error && !isMissingColumn(error)) throw new Error(`run stamp failed: ${error.message}`)
}

async function readRun(svc: Svc, ref: { agentRunId: string; workspaceId: string }): Promise<RunRow | null> {
  const base = 'status, triggered_by, ai_team_member_id, flow_id, server_helper, origin, task_prompt'
  const read = (cols: string) => svc.from('agent_run').select(cols).eq('id', ref.agentRunId).eq('workspace_id', ref.workspaceId).maybeSingle()
  let { data, error } = await read(`${base}, local_model_device_id, fell_back_from`)
  // Before 733 (or 732): no computer to think with; the run goes as before.
  if (isMissingColumn(error)) return null
  if (error) throw new Error(`run read failed: ${error.message}`)
  return (data as RunRow | null) ?? null
}

/**
 * The decision for one dispatch. `afterWait`: this dispatch is the one a
 * wait's end sent: it never starts a second wait (the computer had its time).
 */
export async function routeWorkRunLocal(
  svc: Svc,
  ref: { agentRunId: string; workspaceId: string },
  opts: { afterWait?: boolean; now?: number } = {},
): Promise<WorkRunLocalRoute> {
  const run = await readRun(svc, ref)
  if (!run || !run.triggered_by) return { kind: 'go', where: 'unchanged' }
  // Fell back already (a wait's end, a step that lost the computer): stays on ours.
  if (run.fell_back_from === 'local') return { kind: 'go', where: 'ours' }
  if (run.ai_team_member_id || run.flow_id) return { kind: 'go', where: 'unchanged' }
  const jobKey = workRunJobKey(run.server_helper, run.origin)
  if (!LOCAL_ENGINE_JOBS.has(jobKey)) return { kind: 'go', where: 'unchanged' }
  const resolved = await resolveJob(jobKey, { userId: run.triggered_by, workspaceId: ref.workspaceId, supabase: svc })
  if (resolved.engine !== 'local') {
    if (run.local_model_device_id) await stampRunModelPlace(svc, ref, { clear: true })
    return { kind: 'go', where: 'unchanged' }
  }
  const decision: LocalDecision = await routeLocalJob(svc, { userId: run.triggered_by, resolved, canWait: !opts.afterWait, now: opts.now })
  switch (decision.kind) {
    case 'local':
      await stampRunModelPlace(svc, ref, { deviceId: decision.deviceId })
      return { kind: 'go', where: 'local' }
    case 'ours':
      await stampRunModelPlace(svc, ref, { fellBackFrom: 'local' })
      return { kind: 'go', where: 'ours' }
    case 'wait': {
      if (run.local_model_device_id) await stampRunModelPlace(svc, ref, { clear: true })
      const waitId = await startJobWait(svc, {
        userId: run.triggered_by,
        workspaceId: ref.workspaceId,
        jobKey,
        deviceId: decision.deviceId,
        subjectKind: 'agent_run',
        subjectId: ref.agentRunId,
        label: waitLabel(run.task_prompt ?? ''),
        waitMinutes: decision.waitMinutes,
        then: decision.then,
        engine: 'local',
      }, opts.now !== undefined ? { now: opts.now } : {})
      // No wait recorded (no table, a failed write): nothing would wake the
      // run, so it applies the rule's `then` now rather than sit queued.
      if (!waitId) {
        if (decision.then === 'fallback') {
          await stampRunModelPlace(svc, ref, { fellBackFrom: 'local' })
          return { kind: 'go', where: 'ours' }
        }
        const reason = `${decision.computer} isn’t connected, so this run was skipped`
        await settleQueuedRun(svc, ref, { status: 'failed', reason })
        return { kind: 'skipped', reason }
      }
      return { kind: 'waiting', waitId }
    }
    case 'skip':
      await settleQueuedRun(svc, ref, { status: 'failed', reason: decision.reason })
      return { kind: 'skipped', reason: decision.reason }
  }
}

/**
 * The tools of a background job (734, models-and-jobs phase 5): a work run
 * (the Dreamer, a helper) the person handed to their own coding agent on
 * their computer, which runs it restricted to our tools over our MCP server.
 *
 * GET /api/local-agent/agent/tools answers backgroundToolsAnswer: the run's
 * OWN ceiling (rebuildWorkRunSpec's ceilingTools, the very set the work-agent
 * is given), less the work-agent's eve-only tools and what no job off our
 * servers gets (off-server-tools.ts: the board's status changes, Google's URL
 * inspection; refused when called too), plus `get_job_brief` (the
 * run's whole system prompt and task). When they don't fit the adapter's 64,
 * the first ones are listed and `search_tools` / `call_tool` reach the rest.
 *
 * POST /api/local-agent/agent/tool answers backgroundToolCall: `get_job_brief`
 * here; `search_tools` with each match's schema (the coding agent has no
 * dynamic loading); every other name through runWorkRunToolCall, the same
 * execution as the work-agent's own tool route, with the run's ceiling, its
 * caller class (the run's own turns: unattended) and every risky call held
 * for the person (`ownAgent`: mustEnforce + alwaysHold). A run that is no
 * longer going (canceled, settled, reaped) gets nothing, and its session is
 * asked to stop.
 *
 * The claims are built from the session row, never from what the agent says.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BackgroundBody } from './agent-access'
import { rebuildWorkRunSpec } from '@/lib/agent-run/run-work-spec-rebuild'
import type { AgentRunTokenClaims } from '@/lib/agent-run/agent-run-token'
import { runWorkRunToolCall } from '@/lib/agent-run/work-run-tool-call'
import { workerLabel } from '@/lib/environments/types'
import { WORKER_CALL_TOOL, WORKER_LISTED_NAME_RE, WORKER_SEARCH_TOOL, WORKER_TOOLS_MAX, WORKER_TOOLS_VERSION, WORKER_INSTRUCTIONS_MAX, workerSearch, type WorkerToolEntry } from './worker-tools'
import type { ToolInputJsonSchema } from '@/lib/ai/tool-schemas'
import { actionReviewMode } from '@/lib/safety/review-mode'
import { AGENT_PAUSED_CODE, AGENT_PAUSED_REASON, checkAgentPaused } from '@/lib/work/agent-paused'
import { withheldOffServer } from './off-server-tools'
import { WRITE_BUDGET_CODE, WRITE_BUDGET_MESSAGE, countWorkerWrite } from './worker-write-budget'

/**
 * The bounds a work run has on our servers, for a background job too (its
 * model is the person's own coding agent, so eve's session limits can't
 * apply): at most BACKGROUND_TOOL_CALLS_MAX tool calls per job (here), the
 * worker write budget (worker-write-budget.ts: writes per window and per
 * job), a step bound on the agent itself (claude-stream.ts
 * BACKGROUND_MAX_TURNS, `--max-turns`) and a work run's wall time (the
 * reaper, agent-run-functions.ts runIsStale: 90 minutes from the session's
 * start). PROCESS-LOCAL, like the write budget: a restart or a second process
 * starts the count again, which only loosens it.
 */
export const BACKGROUND_TOOL_CALLS_MAX = 200
export const TOOL_CALL_LIMIT_CODE = 'TOOL_CALL_LIMIT'
export const TOOL_CALL_LIMIT_MESSAGE = `Nothing ran: this background job has reached its limit of ${BACKGROUND_TOOL_CALLS_MAX} tool calls. Stop calling tools, finish now, and say in your summary what was left undone.`
const MAX_TRACKED_SESSIONS = 5000
const callCounts = new Map<string, number>()

/** Count one call of a background job: allowed (and counted) while under the bound. */
function countBackgroundCall(sessionId: string): boolean {
  const used = callCounts.get(sessionId) ?? 0
  if (used >= BACKGROUND_TOOL_CALLS_MAX) return false
  if (!callCounts.has(sessionId) && callCounts.size >= MAX_TRACKED_SESSIONS) {
    const oldest = callCounts.keys().next().value
    if (oldest !== undefined) callCounts.delete(oldest)
  }
  callCounts.set(sessionId, used + 1)
  return true
}

/** Tests only. */
export function __resetBackgroundCallCounts(): void {
  callCounts.clear()
}

/** Test seams for the kill switch and the workspace's agent switch. */
export interface BackgroundToolDeps {
  reviewerMode?: () => string
  paused?: (svc: SupabaseClient, workspaceId: string) => Promise<boolean>
}

/**
 * The same two switches every unattended job on a computer obeys
 * (unattended.ts unattendedToolReview): the reviewer switched to log-only
 * (the kill switch) or the workspace's agents paused stop the job; nothing
 * runs. A paused read that fails counts as paused.
 */
async function backgroundSwitchRefusal(svc: SupabaseClient, body: BackgroundBody, deps: BackgroundToolDeps): Promise<Answer | null> {
  const shadow = (deps.reviewerMode ?? actionReviewMode)() === 'shadow'
  const paused = !shadow && (await (deps.paused ?? ((s, w) => checkAgentPaused(s, w, 'flow_step', { failClosed: true })))(svc, body.session.workspaceId))
  if (!shadow && !paused) return null
  const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
  await stopOwnAgentSession(svc, { userId: body.session.userId, sessionId: body.session.id }).catch(() => {})
  return shadow
    ? { status: 409, body: { error: "Nothing ran. Native Intelligence's safety reviewer was switched to log-only, so background jobs are stopped. Finish now; don't retry.", code: 'REVIEWER_NOT_BLOCKING' } }
    : { status: 409, body: { error: `Nothing ran. ${AGENT_PAUSED_REASON}, so background jobs are stopped. Finish now; don't retry.`, code: AGENT_PAUSED_CODE } }
}

/** The work-agent's own tools (agents/work-agent/tools): eve's, never a workspace tool. */
export const EVE_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'bash',
  'read_file',
  'write_file',
  'delegate_work',
  'finish_work',
  'request_user_input',
  'update_plan',
  'web_fetch',
  'web_search',
])

/** The tool that hands the agent the run's whole brief. */
export const JOB_BRIEF_TOOL = 'get_job_brief'

/** Statuses a run's background job may still call tools in. */
const RUN_GOING: ReadonlySet<string> = new Set(['queued', 'running'])

const JOB_BRIEF_ENTRY: WorkerToolEntry = {
  name: JOB_BRIEF_TOOL,
  description: 'The background job’s whole brief: who you work for, the workspace’s rules, and the task. Call it first, once.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false } as ToolInputJsonSchema,
}

const SEARCH_ENTRY: WorkerToolEntry = {
  name: WORKER_SEARCH_TOOL,
  description: 'Find more of this job’s Native Intelligence tools by what they do. Answers each match’s name, description and input schema; call one with call_tool.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 200 } }, required: ['query'], additionalProperties: false } as ToolInputJsonSchema,
}

const CALL_ENTRY: WorkerToolEntry = {
  name: WORKER_CALL_TOOL,
  description: 'Call one of this job’s Native Intelligence tools that search_tools found, by its name, with its input.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', maxLength: 128 }, input: { type: 'object' } },
    required: ['name'],
    additionalProperties: false,
  } as ToolInputJsonSchema,
}

/** The run's claims, from the session row (never a chat turn's). `exp`: the session's own token was checked just now. */
export function backgroundClaims(body: BackgroundBody, now = Date.now()): AgentRunTokenClaims {
  return { agentRunId: body.session.agentRunId, workspaceId: body.session.workspaceId, userId: body.session.userId, exp: now + 60_000 }
}

/** The ceiling as the adapter lists it (at most 64, names it accepts), get_job_brief first. Pure. */
export function backgroundToolEntries(ceilingTools: ReadonlyArray<{ name: string; description: string; inputSchema?: ToolInputJsonSchema }>): WorkerToolEntry[] {
  const usable = ceilingTools.filter((t) => !EVE_ONLY_TOOLS.has(t.name) && !withheldOffServer(t.name) && t.name !== JOB_BRIEF_TOOL && WORKER_LISTED_NAME_RE.test(t.name))
  const entry = (t: (typeof usable)[number]): WorkerToolEntry => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema && (t.inputSchema as { type?: unknown }).type === 'object' ? t.inputSchema : ({ type: 'object' } as ToolInputJsonSchema),
  })
  if (usable.length + 1 <= WORKER_TOOLS_MAX) return [JOB_BRIEF_ENTRY, ...usable.map(entry)]
  return [JOB_BRIEF_ENTRY, ...usable.slice(0, WORKER_TOOLS_MAX - 3).map(entry), SEARCH_ENTRY, CALL_ENTRY]
}

/** What a background job's coding agent reads about its tools. Pure. */
export function backgroundInstructions(args: { worker: string; tools: readonly string[] }): string {
  const agent = workerLabel(args.worker)
  const lines = [
    `You are ${agent}, running a background job for a person in Native Intelligence, on their computer, while nobody watches.`,
    `Call ${JOB_BRIEF_TOOL} first: it holds the whole brief. Work only through these tools: you have no shell and no files of theirs.`,
    'Anything that sends, deletes or changes something outside Native Intelligence is held for the person to approve: say so in your summary rather than trying another way.',
    'Use report for a short progress note. When the work is done, call finish with a summary of what you did and what you found: it is what the person reads.',
  ]
  if (args.tools.includes(WORKER_SEARCH_TOOL)) lines.push('More tools than are listed: find them with search_tools, call them with call_tool.')
  const text = lines.join('\n')
  return text.length > WORKER_INSTRUCTIONS_MAX ? text.slice(0, WORKER_INSTRUCTIONS_MAX) : text
}

type Answer = { status: number; body: Record<string, unknown> }

async function runState(svc: SupabaseClient, body: BackgroundBody): Promise<{ status: string; task: string | null } | null> {
  const { data, error } = await svc
    .from('agent_run')
    .select('status, task_prompt, own_agent_session_id')
    .eq('id', body.session.agentRunId)
    .eq('workspace_id', body.session.workspaceId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { status: string; task_prompt: string | null; own_agent_session_id: string | null } | null
  // Only the session the run is handed to.
  if (!row || row.own_agent_session_id !== body.session.id) return null
  return { status: row.status, task: row.task_prompt }
}

async function refuseStopped(svc: SupabaseClient, body: BackgroundBody): Promise<Answer> {
  const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
  await stopOwnAgentSession(svc, { userId: body.session.userId, sessionId: body.session.id })
  return { status: 409, body: { error: 'This background job’s run is no longer going. Stop now.', code: 'RUN_NOT_ACTIVE' } }
}

/** GET /api/local-agent/agent/tools for a background job. */
export async function backgroundToolsAnswer(svc: SupabaseClient, body: BackgroundBody): Promise<Answer> {
  const run = await runState(svc, body)
  if (!run) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
  if (!RUN_GOING.has(run.status)) return refuseStopped(svc, body)
  const spec = await rebuildWorkRunSpec(backgroundClaims(body))
  if (!spec) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
  const tools = backgroundToolEntries(spec.ceilingTools)
  return {
    status: 200,
    body: {
      version: WORKER_TOOLS_VERSION,
      instructions: backgroundInstructions({ worker: body.session.worker, tools: tools.map((t) => t.name) }),
      tools,
    },
  }
}

/** POST /api/local-agent/agent/tool for a background job. */
export async function backgroundToolCall(
  svc: SupabaseClient,
  body: BackgroundBody,
  outer: { toolName: string; input: unknown },
  deps: BackgroundToolDeps = {},
): Promise<Answer> {
  // call_tool names the tool it calls: that one is checked and run, as if called directly.
  let call = outer
  if (outer.toolName === WORKER_CALL_TOOL) {
    const inner = (outer.input ?? {}) as { name?: unknown; input?: unknown }
    if (typeof inner.name !== 'string' || !inner.name || inner.name === WORKER_CALL_TOOL) {
      return { status: 400, body: { error: 'call_tool needs the name of the tool to call', code: 'BAD_REQUEST' } }
    }
    call = { toolName: inner.name, input: inner.input ?? {} }
  }
  const run = await runState(svc, body)
  if (!run) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
  if (!RUN_GOING.has(run.status)) return refuseStopped(svc, body)
  const switched = await backgroundSwitchRefusal(svc, body, deps)
  if (switched) return switched
  // A work run's bounds (above): every call counts toward the job's tool calls.
  if (!countBackgroundCall(body.session.id)) return { status: 429, body: { error: TOOL_CALL_LIMIT_MESSAGE, code: TOOL_CALL_LIMIT_CODE } }
  const claims = backgroundClaims(body)
  if (call.toolName === JOB_BRIEF_TOOL) {
    const spec = await rebuildWorkRunSpec(claims)
    if (!spec) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
    return { status: 200, body: { output: { brief: spec.systemPrompt, task: run.task ?? '' } } }
  }
  // eve's own tools, and what no job off our servers gets (off-server-tools.ts, S2).
  if (EVE_ONLY_TOOLS.has(call.toolName) || withheldOffServer(call.toolName)) {
    return { status: 403, body: { error: `'${call.toolName}' isn't one of this background job's tools`, code: 'TOOL_OUT_OF_CEILING' } }
  }
  if (call.toolName === WORKER_SEARCH_TOOL) {
    const spec = await rebuildWorkRunSpec(claims)
    if (!spec) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
    const ceiling = new Set(spec.ceilingTools.map((t) => t.name).filter((n) => !EVE_ONLY_TOOLS.has(n) && !withheldOffServer(n)))
    const query = typeof (call.input as { query?: unknown } | null)?.query === 'string' ? ((call.input as { query: string }).query).slice(0, 200) : ''
    return { status: 200, body: { output: workerSearch(query, ceiling, {}) } }
  }
  if (!countWorkerWrite(body.session.id, call.toolName, call.input).allowed) {
    return { status: 429, body: { error: WRITE_BUDGET_MESSAGE, code: WRITE_BUDGET_CODE } }
  }
  return runWorkRunToolCall(claims, { toolName: call.toolName, input: call.input }, { ownAgent: true })
}

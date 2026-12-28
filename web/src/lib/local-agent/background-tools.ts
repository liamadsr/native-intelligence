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
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BackgroundBody, ChatTurnBackgroundBody, TaskBackgroundBody } from './agent-access'
import type { ChatRunSurface } from '@/lib/chat/chat-run-token'
import { rebuildWorkRunSpec } from '@/lib/agent-run/run-work-spec-rebuild'
import type { AgentRunTokenClaims } from '@/lib/agent-run/agent-run-token'
import { runWorkRunToolCall } from '@/lib/agent-run/work-run-tool-call'
import { workerLabel } from '@/lib/environments/types'
import { WORKER_CALL_TOOL, WORKER_LISTED_NAME_RE, WORKER_PINNED_TOOLS, WORKER_SEARCH_TOOL, WORKER_TOOLS_MAX, WORKER_TOOLS_VERSION, WORKER_INSTRUCTIONS_MAX, workerSearch, type WorkerToolEntry } from './worker-tools'
import type { ToolInputJsonSchema } from '@/lib/ai/tool-schemas'
import { actionReviewMode } from '@/lib/safety/review-mode'
import { AGENT_PAUSED_CODE, AGENT_PAUSED_REASON, checkAgentPaused } from '@/lib/work/agent-paused'
import { withheldOffServer } from './off-server-tools'
import { briefPart } from './brief-parts'
import { answerProblem, readOpenTask, recordTaskCall, storeAnswer, type OwnAgentTaskRow } from './own-agent-task'
import { getToolDefinition } from '@/lib/ai/tool-registry'
import { CORE_TOOL_NAMES } from '@/lib/ai/tool-ceiling-core'
import { registryToolInputSchemas } from '@/lib/ai/tool-schemas'
import { WRITE_BUDGET_CODE, WRITE_BUDGET_MESSAGE, countWorkerWrite } from './worker-write-budget'

/**
 * The bounds a work run has on our servers, for a background job too (its
 * model is the person's own coding agent, so eve's session limits can't
 * apply): at most BACKGROUND_TOOL_CALLS_MAX tool calls per job, or per turn of a main-agent session (here), the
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

/** Count one call of a background job (its session, or a main-agent session's turn): allowed (and counted) while under the bound. */
function countBackgroundCall(job: string): boolean {
  const used = callCounts.get(job) ?? 0
  if (used >= BACKGROUND_TOOL_CALLS_MAX) return false
  if (!callCounts.has(job) && callCounts.size >= MAX_TRACKED_SESSIONS) {
    const oldest = callCounts.keys().next().value
    if (oldest !== undefined) callCounts.delete(oldest)
  }
  callCounts.set(job, used + 1)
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
async function backgroundSwitchRefusal(svc: SupabaseClient, body: BackgroundBody | ChatTurnBackgroundBody | TaskBackgroundBody, deps: BackgroundToolDeps): Promise<Answer | null> {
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
  description: 'The background job’s whole brief: who you work for, the workspace’s rules, and the task. Call it first, once; when it says it has more parts, call it again for each.',
  inputSchema: { type: 'object', properties: { part: { type: 'integer', minimum: 1, maximum: 99 } }, additionalProperties: false } as ToolInputJsonSchema,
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
    const brief = await briefPart({ key: body.session.id, input: call.input, worker: body.session.worker, appVersion: body.session.appVersion }, async () => {
      const spec = await rebuildWorkRunSpec(claims)
      return spec ? { brief: spec.systemPrompt, task: run.task ?? '' } : null
    })
    if (!brief) return { status: 404, body: { error: 'This background job has no run.', code: 'RUN_NOT_FOUND' } }
    return { status: 200, body: { output: brief } }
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

// ── A main-agent turn on the person's own coding agent ──────────────────────
//
// The same restricted coding agent, answering one turn of the person's main
// agent (src/lib/chat/own-agent-turn.ts). Its tools are the main chat's for
// its caller class on a coding agent (agent-access.ts macWorkerCeiling: the
// Mac's exclusions and the attended-only tools its class is denied), less
// what no job off our servers gets (off-server-tools.ts). The list carries
// get_job_brief first, then the ceiling's registry tools (the board's
// first) up to the adapter's 64, with search_tools / call_tool when they
// don't fit. A call passes the background checks here (the kill switch and
// the workspace's pause stop the job, the job's turn still waiting for it,
// the 200-call bound, get_job_brief, the withheld tools), then the Mac body's
// worker path in the tool route: ceiling, caller policy, go-ahead refusal,
// write budget, the blocking reviewer on the person's stored words, every
// risky call held as the person's card in their home thread (at most five
// per job), an unattended scheduled turn's refused NEEDS_PERSON.

/** What the agent is told about answering a turn, by its job. Pure. */
export function chatTurnHowToAnswer(job: 'main_messages' | 'main_scheduled'): string {
  const common = [
    `Your finish summary IS your reply: it is posted to the person exactly as you write it (at most 8,000 characters). Write only the reply: no preamble, no notes about this job or its tools.`,
    'You cannot ask the person anything except in that reply: if you need something from them, ask it there and finish.',
    'Anything that sends, deletes or changes something outside Native Intelligence is held as a card in their home chat for them to approve: say so in your reply rather than trying another way.',
  ]
  if (job === 'main_scheduled') {
    return [
      'This turn was started by Native Intelligence, not by a message from the person: the update below is what came in.',
      ...common,
      'If nothing in it is worth telling them, finish with exactly [quiet] and nothing is posted.',
    ].join('\n')
  }
  return ['Answer the person’s message below as their main agent.', ...common].join('\n')
}

/** What a chat turn's coding agent reads about its tools. Pure. */
export function chatTurnInstructions(args: { worker: string; label: string; tools: readonly string[] }): string {
  const lines = [
    `You are ${workerLabel(args.worker)}, answering one turn of a person's main agent in Native Intelligence, on their computer (${args.label}).`,
    `Call ${JOB_BRIEF_TOOL} first: it holds the agent's instructions, the conversation so far, the new message and how to answer. Work only through these tools: you have no shell and no files of theirs.`,
    'When you are done, call finish: its summary is the reply the person reads.',
  ]
  if (args.tools.includes(WORKER_SEARCH_TOOL)) lines.push('More tools than are listed: find them with search_tools, call them with call_tool.')
  const text = lines.join('\n')
  return text.length > WORKER_INSTRUCTIONS_MAX ? text.slice(0, WORKER_INSTRUCTIONS_MAX) : text
}

/**
 * The list a chat turn's adapter takes: get_job_brief, then the ceiling's
 * registry tools, at most 64: the main agent's own core ones first (what our
 * models start with: `find`, the calendar, captures), then the board's, then
 * the rest by name. Pure.
 */
export function chatTurnToolEntries(ceiling: ReadonlySet<string>): WorkerToolEntry[] {
  const names = [...ceiling].filter((n) => !withheldOffServer(n) && WORKER_LISTED_NAME_RE.test(n) && n !== JOB_BRIEF_TOOL && !!getToolDefinition(n))
  const core = new Set(CORE_TOOL_NAMES)
  const pinned = new Set(WORKER_PINNED_TOOLS)
  const rank = (n: string) => (core.has(n) ? 0 : pinned.has(n) ? 1 : 2)
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const schemas = registryToolInputSchemas()
  const entry = (name: string): WorkerToolEntry => {
    const schema = schemas.get(name)
    return {
      name,
      description: getToolDefinition(name)!.description,
      inputSchema: schema && (schema as { type?: unknown }).type === 'object' ? schema : ({ type: 'object', additionalProperties: true } as ToolInputJsonSchema),
    }
  }
  if (names.length + 1 <= WORKER_TOOLS_MAX) return [JOB_BRIEF_ENTRY, ...names.map(entry)]
  return [JOB_BRIEF_ENTRY, ...names.slice(0, WORKER_TOOLS_MAX - 3).map(entry), SEARCH_ENTRY, CALL_ENTRY]
}

/** The chat turn's ceiling (see above): the main chat's for its class on a coding agent, less the withheld tools. */
export async function chatTurnCeiling(svc: SupabaseClient, body: ChatTurnBackgroundBody, externalMcpToolNames: readonly string[] = []): Promise<Set<string>> {
  const { resolveChatCeiling } = await import('@/lib/chat/chat-ceiling')
  const { chatTurnMacBody, macWorkerCeiling } = await import('./agent-access')
  const mac = chatTurnMacBody(body)
  const chat = await resolveChatCeiling(svc, { workspaceId: body.session.workspaceId, agentToolCeiling: null, externalMcpToolNames: [...externalMcpToolNames] })
  const ceiling = macWorkerCeiling(chat, externalMcpToolNames, { caller: mac.caller, localModel: false })
  for (const name of [...ceiling]) if (withheldOffServer(name)) ceiling.delete(name)
  return ceiling
}

/**
 * The job's turn while it still waits for this session (an ended one gets
 * nothing, and stops): its reason, which decides what it may call
 * (chatTurnMayCall). Null once it no longer waits.
 */
async function chatTurnGoing(svc: SupabaseClient, body: ChatTurnBackgroundBody): Promise<{ reason: string | null } | null> {
  const { data, error } = await svc.from('home_turn').select('status, reason').eq('id', body.session.turnId).eq('conversation_id', body.session.conversationId).maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { status?: string; reason?: unknown } | null
  if (row?.status !== 'claimed') return null
  return { reason: typeof row.reason === 'string' ? row.reason : null }
}

/**
 * Whether a handed turn may call `toolName`, exactly as the server's own turn
 * of the same reason would (chat-ceiling.ts serverTurnMayCall, with the
 * principal homeTurnToken mints): a channel's reason is the person speaking
 * (`channel_turn`); every other reason a `home_turn` with its token reason, so
 * the digest stays read-only, the check-in keeps its narrow set and only the
 * acting reasons write. A channel keeps its surface's own exclusions too, as
 * the tool route applies them to our models' turn there: a team chat's turn
 * carries other members' messages, so it reaches no connected app, sets up no
 * automation and deletes nothing. A reason it doesn't know is a home turn
 * naming none: read-only. Pure but for the import.
 */
export async function chatTurnMayCall(reason: string | null, toolName: string): Promise<boolean> {
  const { isToolExcludedForSurface, serverTurnMayCall } = await import('@/lib/chat/chat-ceiling')
  const { isHomeTurnTokenReason } = await import('@/lib/chat/chat-run-token')
  if (reason && CHANNEL_TURN_REASONS.has(reason)) return !isToolExcludedForSurface(toolName, CHANNEL_SURFACE[reason]) && serverTurnMayCall(toolName, 'channel_turn')
  return serverTurnMayCall(toolName, 'home_turn', reason && isHomeTurnTokenReason(reason) ? reason : undefined)
}

/**
 * The reasons whose turn is the person speaking from a channel
 * (home-turn-server.ts channelOfReason): its token is `channel_turn`. A
 * call's and another person's agent's never reach the person's own agent
 * (ownAgentTurnJob), and if one did it would read as a channel the same way.
 */
const CHANNEL_TURN_REASONS: ReadonlySet<string> = new Set(['slack', 'text', 'team_chat', 'agent_ask', 'call'])

/** The chat token's surface for a channel's reason (home-turn-server.ts channelOfReason). */
const CHANNEL_SURFACE: Readonly<Record<string, ChatRunSurface>> = { slack: 'slack', text: 'sms', team_chat: 'team_chat' }

async function refuseTurnOver(svc: SupabaseClient, body: ChatTurnBackgroundBody): Promise<Answer> {
  const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
  await stopOwnAgentSession(svc, { userId: body.session.userId, sessionId: body.session.id })
  return { status: 409, body: { error: 'This turn is no longer waiting for an answer. Stop now.', code: 'TURN_NOT_ACTIVE' } }
}

/** GET /api/local-agent/agent/tools for a chat turn. */
export async function chatTurnToolsAnswer(svc: SupabaseClient, body: ChatTurnBackgroundBody, deps: BackgroundToolDeps = {}): Promise<Answer> {
  const turn = await chatTurnGoing(svc, body)
  if (!turn) return refuseTurnOver(svc, body)
  const switched = await backgroundSwitchRefusal(svc, body, deps)
  if (switched) return switched
  // Only what the turn's reason may call is listed (the call is checked again).
  const ceiling = await chatTurnCeiling(svc, body)
  for (const name of [...ceiling]) if (!(await chatTurnMayCall(turn.reason, name))) ceiling.delete(name)
  const tools = chatTurnToolEntries(ceiling)
  return {
    status: 200,
    body: {
      version: WORKER_TOOLS_VERSION,
      instructions: chatTurnInstructions({ worker: body.session.worker, label: `${workerLabel(body.session.worker)} on ${body.session.deviceName}`, tools: tools.map((t) => t.name) }),
      tools,
    },
  }
}

/**
 * The background checks of a chat turn's call (see above), before the tool
 * route's worker path. An answer to return as is, or the call to run (a
 * call_tool's inner one) and the turn's reason, which bounds what it may find.
 */
export async function chatTurnToolPrecheck(
  svc: SupabaseClient,
  body: ChatTurnBackgroundBody,
  outer: { toolName: string; input: unknown },
  deps: BackgroundToolDeps & { brief?: (body: ChatTurnBackgroundBody) => Promise<Record<string, unknown> | null> } = {},
): Promise<{ answer: Answer } | { call: { toolName: string; input: unknown }; reason: string | null }> {
  let call = outer
  if (outer.toolName === WORKER_CALL_TOOL) {
    const inner = (outer.input ?? {}) as { name?: unknown; input?: unknown }
    if (typeof inner.name !== 'string' || !inner.name || inner.name === WORKER_CALL_TOOL) {
      return { answer: { status: 400, body: { error: 'call_tool needs the name of the tool to call', code: 'BAD_REQUEST' } } }
    }
    call = { toolName: inner.name, input: inner.input ?? {} }
  }
  const turn = await chatTurnGoing(svc, body)
  if (!turn) return { answer: await refuseTurnOver(svc, body) }
  const switched = await backgroundSwitchRefusal(svc, body, deps)
  if (switched) return { answer: switched }
  // Per turn: one session may answer many (store.ts continueChatTurnSession).
  if (!countBackgroundCall(`${body.session.id}:${body.session.turnId}`)) return { answer: { status: 429, body: { error: TOOL_CALL_LIMIT_MESSAGE, code: TOOL_CALL_LIMIT_CODE } } }
  if (call.toolName === JOB_BRIEF_TOOL) {
    const read = deps.brief ?? (async (b) => (await import('@/lib/chat/own-agent-turn-brief')).chatTurnBrief(svc, b))
    const brief = await briefPart({ key: `${body.session.id}:${body.session.turnId}`, input: call.input, worker: body.session.worker, appVersion: body.session.appVersion }, () => read(body))
    if (!brief) return { answer: { status: 404, body: { error: 'This turn can’t be read.', code: 'TURN_NOT_FOUND' } } }
    return { answer: { status: 200, body: { output: brief } } }
  }
  if (withheldOffServer(call.toolName)) {
    return { answer: { status: 403, body: { error: `'${call.toolName}' isn't one of this turn's tools`, code: 'TOOL_OUT_OF_CEILING' } } }
  }
  // The turn's own reason bounds it as on our models (a digest reads, a
  // check-in keeps its set): no more on the person's own agent than there.
  if (!(await chatTurnMayCall(turn.reason, call.toolName))) {
    return {
      answer: {
        status: 403,
        body: { error: `'${call.toolName}' isn't available in this update. Tell the person what you would do instead in your reply.`, code: 'SERVER_TURN_READ_ONLY' },
      },
    }
  }
  return { call, reason: turn.reason }
}

// ── One short task on the person's own coding agent ─────────────────────────
//
// A title, a draft, a memory pass, the look-ahead, or one turn of the meeting
// copilot (own-agent-task.ts, migration 741). A one-shot has two tools:
// get_job_brief, and submit_answer, whose input is the answer's own schema and
// is checked here so a wrong shape can be put right at once. A meeting turn
// has get_job_brief and the turn's own ceiling, run by live-tool-call.ts under
// the claims kept with its task: the same rules as on our models. Nothing else
// is served, and nothing once the task is over.

/** The tool that hands in a one-shot's answer. */
export const SUBMIT_ANSWER_TOOL = 'submit_answer'

/** `answer`'s schema as the tool's input, its shared definitions at the top where their references point. Pure. */
export function submitAnswerEntry(schema: Readonly<Record<string, unknown>>): WorkerToolEntry {
  const { $defs, ...answer } = schema
  return {
    name: SUBMIT_ANSWER_TOOL,
    description: 'Hand in your answer, once. It is the only thing kept. When it says something is wrong with the answer, correct that and call it again; when it is taken, call finish.',
    inputSchema: { type: 'object', properties: { answer }, required: ['answer'], additionalProperties: false, ...($defs ? { $defs } : {}) } as unknown as ToolInputJsonSchema,
  }
}

/** What a task's coding agent reads about its tools. Pure. */
export function taskInstructions(args: { worker: string; live: boolean }): string {
  const agent = workerLabel(args.worker)
  return (
    args.live
      ? [
          `You are ${agent}, doing one turn of a person's meeting copilot in Native Intelligence, on their computer. The meeting may still be going on: be quick.`,
          `Call ${JOB_BRIEF_TOOL} first: it holds your instructions and what was said. Work only through these tools: you have no shell and no files of theirs.`,
          'What you want to record or tell the person goes through the tools, not in your words. When you are done, or nothing is worth doing, call finish with one short sentence.',
        ]
      : [
          `You are ${agent}, doing one short piece of writing work for a person in Native Intelligence, on their computer, while nobody watches.`,
          `Call ${JOB_BRIEF_TOOL} first: it holds the instructions and the material. Then call ${SUBMIT_ANSWER_TOOL} with your answer, then finish with one short sentence.`,
          'Work only from the brief: you have no shell, no files and no other tools, and nobody can answer a question.',
        ]
  ).join('\n')
}

async function refuseTaskOver(svc: SupabaseClient, body: TaskBackgroundBody): Promise<Answer> {
  const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
  await stopOwnAgentSession(svc, { userId: body.session.userId, sessionId: body.session.id })
  return { status: 409, body: { error: 'This work is no longer waited for. Stop now.', code: 'TASK_NOT_ACTIVE' } }
}

/** A task's workspace is its session's: the row was written with it. */
async function openTask(svc: SupabaseClient, body: TaskBackgroundBody): Promise<OwnAgentTaskRow | null> {
  const task = await readOpenTask(svc, { taskId: body.session.taskId, userId: body.session.userId })
  return task && task.workspace_id === body.session.workspaceId ? task : null
}

/** GET /api/local-agent/agent/tools for a task. */
export async function taskToolsAnswer(svc: SupabaseClient, body: TaskBackgroundBody, deps: BackgroundToolDeps = {}): Promise<Answer> {
  const task = await openTask(svc, body)
  if (!task) return refuseTaskOver(svc, body)
  const switched = await backgroundSwitchRefusal(svc, body, deps)
  if (switched) return switched
  let tools: WorkerToolEntry[]
  if (task.live) {
    const { rebuildLiveAgentSpec } = await import('@/lib/live-agent/live-agent-spec')
    const spec = await rebuildLiveAgentSpec(task.live, { schemas: true })
    if (!spec) return refuseTaskOver(svc, body)
    tools = liveTaskToolEntries(spec.ceilingTools)
  } else {
    tools = [JOB_BRIEF_ENTRY, submitAnswerEntry(task.answer_schema ?? { type: 'string', minLength: 1 })]
  }
  return { status: 200, body: { version: WORKER_TOOLS_VERSION, instructions: taskInstructions({ worker: body.session.worker, live: !!task.live }), tools } }
}

/** A meeting turn's list: get_job_brief, then what fits of its ceiling. Pure. */
export function liveTaskToolEntries(ceilingTools: ReadonlyArray<{ name: string; description: string; inputSchema?: ToolInputJsonSchema }>): WorkerToolEntry[] {
  const usable = ceilingTools.filter((t) => !withheldOffServer(t.name) && !EVE_ONLY_TOOLS.has(t.name) && WORKER_LISTED_NAME_RE.test(t.name))
  return [
    JOB_BRIEF_ENTRY,
    ...usable.slice(0, WORKER_TOOLS_MAX - 1).map((t) => ({
      name: t.name,
      description: t.description.slice(0, 4_000),
      inputSchema: t.inputSchema && (t.inputSchema as { type?: unknown }).type === 'object' ? t.inputSchema : ({ type: 'object' } as ToolInputJsonSchema),
    })),
  ]
}

/** POST /api/local-agent/agent/tool for a task. */
export async function taskToolCall(svc: SupabaseClient, body: TaskBackgroundBody, call: { toolName: string; input: unknown }, deps: BackgroundToolDeps = {}): Promise<Answer> {
  const task = await openTask(svc, body)
  if (!task) return refuseTaskOver(svc, body)
  const switched = await backgroundSwitchRefusal(svc, body, deps)
  if (switched) return switched
  if (!countBackgroundCall(body.session.id)) return { status: 429, body: { error: TOOL_CALL_LIMIT_MESSAGE, code: TOOL_CALL_LIMIT_CODE } }

  if (call.toolName === JOB_BRIEF_TOOL) {
    const brief = await briefPart({ key: body.session.id, input: call.input, worker: body.session.worker, appVersion: body.session.appVersion }, async () => (task.brief ? { ...task.brief } : null))
    if (!brief) return refuseTaskOver(svc, body)
    return { status: 200, body: { output: brief } }
  }
  if (!task.live) {
    if (call.toolName !== SUBMIT_ANSWER_TOOL) return notATaskTool(call.toolName)
    const answer = (call.input as { answer?: unknown } | null | undefined)?.answer
    const problem = answerProblem(task.answer_schema, answer)
    if (problem) return { status: 400, body: { error: `The answer was not taken. ${problem}`, code: 'INPUT_INVALID' } }
    if (!(await storeAnswer(svc, { taskId: task.id, userId: body.session.userId, answer }))) {
      return { status: 409, body: { error: 'An answer was already taken. Call finish now.', code: 'ALREADY_ANSWERED' } }
    }
    return { status: 200, body: { output: { taken: true, next: 'Call finish now.' } } }
  }

  // A meeting turn's own tool. Its ceiling is checked again inside, from the claims.
  if (withheldOffServer(call.toolName) || EVE_ONLY_TOOLS.has(call.toolName)) return notATaskTool(call.toolName)
  const { runLiveToolCall } = await import('@/lib/live-agent/live-tool-call')
  const answered = await runLiveToolCall(task.live, `task:${task.id}`, call)
  const failed = answered.status !== 200
  await recordTaskCall(svc, task.id, {
    callId: randomUUID(),
    toolName: call.toolName,
    input: call.input ?? {},
    output: failed ? answered.body : (answered.body.output ?? null),
    ...(failed ? { isError: true as const } : {}),
  })
  return answered
}

function notATaskTool(name: string): Answer {
  return { status: 403, body: { error: `'${name}' isn't one of this job's tools`, code: 'TOOL_OUT_OF_CEILING' } }
}

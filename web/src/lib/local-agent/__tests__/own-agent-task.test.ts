/**
 * One short task on the person's own coding agent (migration 742): handed over
 * as a restricted background session, waited for, and its private text gone
 * whatever became of it. Plus its tools: a one-shot can only read its brief and
 * hand in an answer of the right shape; a meeting turn's calls run under the
 * claims kept with its task, and are kept in order for whoever waits.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const h = vi.hoisted(() => ({
  stop: vi.fn(async (..._a: unknown[]) => undefined),
  live: vi.fn(async (..._a: unknown[]): Promise<{ status: number; body: Record<string, unknown> }> => ({ status: 200, body: { output: { ok: true } } })),
  spec: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
}))
vi.mock('@/lib/agent-run/own-agent-run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent-run/own-agent-run')>()),
  stopOwnAgentSession: h.stop,
}))
vi.mock('@/lib/live-agent/live-tool-call', () => ({ runLiveToolCall: h.live }))
vi.mock('@/lib/live-agent/live-agent-spec', () => ({ rebuildLiveAgentSpec: h.spec }))

import { SUBMIT_ANSWER_TOOL, __resetBackgroundCallCounts, submitAnswerEntry, taskToolCall, taskToolsAnswer } from '../background-tools'
import {
  answerJsonSchema,
  answerProblem,
  ownAgentTaskProblem,
  purgeOwnAgentTasks,
  readOpenTask,
  runOwnAgentTask,
  settleOwnAgentTask,
  type OwnAgentTaskCall,
  type RunOwnAgentTaskArgs,
} from '../own-agent-task'
import { ownAgentTaskKey, ownAgentTaskOfKey } from '../own-agent-task-key'
import type { TaskBackgroundBody } from '../agent-access'
import { DEVICE, USER, WS, seeded, type FakeDb, type Row } from './fake-db'

const FAST = { pollMs: 2 }
const TARGET = { engine: 'claude_code' as const, deviceId: DEVICE, model: 'opus', effort: null }
const TITLE = z.object({ title: z.string().min(1) })
const on = { paused: async () => false, reviewerMode: () => 'enforce' as const }

function args(over: Partial<RunOwnAgentTaskArgs> = {}): RunOwnAgentTaskArgs {
  return {
    userId: USER,
    workspaceId: WS,
    target: TARGET,
    jobKey: 'drafts',
    kind: 'capture_title',
    brief: { how_to_answer: 'Hand in the title.', instructions: 'You write titles.', task: 'Notes about the Maple launch' },
    answerSchema: answerJsonSchema(TITLE),
    request: 'Drafts: one short job from Native Intelligence.',
    deadline: Date.now() + 5_000,
    ...over,
  }
}

let db: FakeDb
const task = () => db.tables.own_agent_task![0]
const session = () => db.tables.local_agent_session![0]
const svc = () => db as never

/** Wait until the task was handed over. */
async function handed(): Promise<void> {
  await vi.waitFor(() => {
    if (!db.tables.local_agent_session?.length) throw new Error('not yet')
  })
}
const claim = () => Object.assign(session(), { status: 'running', claimed_at: new Date().toISOString() })
const body = (): TaskBackgroundBody => ({
  background: true,
  subject: 'task',
  claims: {} as never,
  session: { id: session().id as string, userId: USER, workspaceId: WS, worker: 'claude-code', taskId: task().id as string, deviceName: 'Maple Mac' },
})

beforeEach(() => {
  db = seeded()
  __resetBackgroundCallCounts()
  h.stop.mockClear()
  h.live.mockClear()
  h.spec.mockReset()
})

describe('runOwnAgentTask', () => {
  it('starts one restricted background session named after the task, and brings back the answer the agent handed in', async () => {
    const run = runOwnAgentTask(svc(), args(), FAST)
    await handed()
    expect(session()).toMatchObject({ mode: 'background', folder_id: null, conversation_id: null, worker: 'claude-code', requested_model: 'opus', idempotency_key: ownAgentTaskKey(task().id as string) })
    claim()
    const listed = await taskToolsAnswer(svc(), body(), on)
    expect((listed.body.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(['get_job_brief', SUBMIT_ANSWER_TOOL])
    const brief = await taskToolCall(svc(), body(), { toolName: 'get_job_brief', input: {} }, on)
    expect(JSON.stringify(brief.body)).toContain('Notes about the Maple launch')
    // A wrong shape is said, and nothing is taken; the right one is.
    const wrong = await taskToolCall(svc(), body(), { toolName: SUBMIT_ANSWER_TOOL, input: { answer: { title: 7 } } }, on)
    expect(wrong).toMatchObject({ status: 400, body: { code: 'INPUT_INVALID' } })
    expect((await taskToolCall(svc(), body(), { toolName: SUBMIT_ANSWER_TOOL, input: { answer: { title: 'Maple launch' } } }, on)).status).toBe(200)
    expect(await run).toEqual({ kind: 'done', answer: { title: 'Maple launch' }, text: '', calls: [], sessionId: session().id })
  })

  it('leaves none of the person’s text behind, and refuses the agent once it is over', async () => {
    const run = runOwnAgentTask(svc(), args(), FAST)
    await handed()
    claim()
    const late = body()
    Object.assign(task(), { answer: { title: 'x' }, answered_at: new Date().toISOString() })
    await run
    expect(task()).toMatchObject({ brief: null, answer: null, live: null, answer_schema: null, calls: [], closed_at: expect.any(String) })
    expect(await taskToolCall(svc(), late, { toolName: 'get_job_brief', input: {} }, on)).toMatchObject({ status: 409, body: { code: 'TASK_NOT_ACTIVE' } })
    expect(h.stop).toHaveBeenCalled()
  })

  it('not picked up in time: ended where it stands, and nothing had begun', async () => {
    const out = await runOwnAgentTask(svc(), args({ claimMs: 10 }), FAST)
    expect(out).toMatchObject({ kind: 'lost', began: false })
    expect(session()).toMatchObject({ status: 'cancelled' })
  })

  it('picked up and still working when the time is up: stopped, and it says it had begun', async () => {
    const run = runOwnAgentTask(svc(), args({ deadline: Date.now() + 60 }), FAST)
    await handed()
    claim()
    expect(await run).toMatchObject({ kind: 'lost', began: true, timedOut: true })
    expect(session().stop_requested_at).toBeTruthy()
  })

  it('finished without an answer: its words; failed: why', async () => {
    let run = runOwnAgentTask(svc(), args(), FAST)
    await handed()
    Object.assign(claim(), { status: 'completed', last_signal: 'finish', last_signal_text: 'Maple launch' })
    expect(await run).toMatchObject({ kind: 'done', answer: null, text: 'Maple launch' })
    db = seeded()
    run = runOwnAgentTask(svc(), args(), FAST)
    await handed()
    Object.assign(claim(), { status: 'failed', error: 'You’ve hit your plan’s limit' })
    expect(await run).toMatchObject({ kind: 'lost', began: true, reason: 'Claude Code: You’ve hit your plan’s limit' })
  })

  it('the caller going away stops it', async () => {
    const gone = new AbortController()
    const run = runOwnAgentTask(svc(), args({ signal: gone.signal }), FAST)
    await handed()
    claim()
    gone.abort()
    expect(await run).toMatchObject({ kind: 'lost' })
    expect(session().stop_requested_at).toBeTruthy()
  })

  it('a database without migration 742 says it isn’t ready, and starts nothing', async () => {
    const none = { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: 'PGRST205', message: 'no table' } }) }) }) }) }
    expect(await runOwnAgentTask(none as never, args(), FAST)).toMatchObject({ kind: 'lost', notReady: true, began: false })
  })
})

describe('a meeting turn’s tools', () => {
  const claims = { turnType: 'copilot', captureId: 'cap' } as never

  it('lists the turn’s own ceiling, runs calls under the task’s claims, and hands them over in order', async () => {
    h.spec.mockResolvedValue({
      systemPrompt: 'x',
      ceilingTools: ['say_to_user', 'web_search', 'update_action'].map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
    })
    const seen: OwnAgentTaskCall[] = []
    const run = runOwnAgentTask(svc(), args({ jobKey: 'meetings', kind: 'live_tick', answerSchema: null, live: claims, onCall: (c) => seen.push(c) }), FAST)
    await handed()
    claim()
    const names = ((await taskToolsAnswer(svc(), body(), on)).body.tools as Array<{ name: string }>).map((t) => t.name)
    expect(names).toEqual(['get_job_brief', 'say_to_user'])
    expect(h.spec).toHaveBeenCalledWith(claims, { schemas: true })

    await taskToolCall(svc(), body(), { toolName: 'say_to_user', input: { message: 'Ask about the date' } }, on)
    expect(h.live).toHaveBeenCalledWith(claims, `task:${task().id}`, { toolName: 'say_to_user', input: { message: 'Ask about the date' } })
    h.live.mockResolvedValueOnce({ status: 403, body: { error: 'no', code: 'TOOL_OUT_OF_CEILING' } })
    await taskToolCall(svc(), body(), { toolName: 'write_summary', input: {} }, on)
    // What no coding agent is given never reaches the live tools; nor is there an answer to hand in.
    h.live.mockClear()
    expect((await taskToolCall(svc(), body(), { toolName: 'web_search', input: {} }, on)).status).toBe(403)
    expect(h.live).not.toHaveBeenCalled()
    Object.assign(session(), { status: 'completed', last_signal: 'finish', last_signal_text: 'Done.' })
    const out = await run
    expect(out).toMatchObject({ kind: 'done', text: 'Done.' })
    expect(seen.map((c) => [c.toolName, c.isError ?? false])).toEqual([['say_to_user', false], ['write_summary', true]])
    expect(out.calls).toEqual(seen)
  })
})

describe('the task tools’ refusals', () => {
  it('a one-shot has no tool but its two; a second answer isn’t taken; the kill switch stops it', async () => {
    const run = runOwnAgentTask(svc(), args({ deadline: Date.now() + 400 }), { pollMs: 200 })
    await handed()
    claim()
    expect(await taskToolCall(svc(), body(), { toolName: 'send_email', input: {} }, on)).toMatchObject({ status: 403, body: { code: 'TOOL_OUT_OF_CEILING' } })
    expect((await taskToolCall(svc(), body(), { toolName: SUBMIT_ANSWER_TOOL, input: { answer: { title: 'x' } } }, { ...on, paused: async () => true })).status).not.toBe(200)
    expect(task().answered_at).toBeNull()
    await taskToolCall(svc(), body(), { toolName: SUBMIT_ANSWER_TOOL, input: { answer: { title: 'one' } } }, on)
    expect(await taskToolCall(svc(), body(), { toolName: SUBMIT_ANSWER_TOOL, input: { answer: { title: 'two' } } }, on)).toMatchObject({ status: 409, body: { code: 'ALREADY_ANSWERED' } })
    expect(await run).toMatchObject({ kind: 'done', answer: { title: 'one' } })
  })

  it('another person’s, another workspace’s, or an expired task is no task', async () => {
    const run = runOwnAgentTask(svc(), args({ deadline: Date.now() + 100 }), FAST)
    await handed()
    const id = task().id as string
    expect(await readOpenTask(svc(), { taskId: id, userId: USER })).not.toBeNull()
    expect(await readOpenTask(svc(), { taskId: id, userId: 'someone-else' })).toBeNull()
    expect(await readOpenTask(svc(), { taskId: id, userId: USER }, Date.now() + 10 * 60_000)).toBeNull()
    const other = body()
    other.session.workspaceId = 'another-workspace'
    expect((await taskToolCall(svc(), other, { toolName: 'get_job_brief', input: {} }, on)).status).toBe(409)
    await run
  })
})

describe('pure parts', () => {
  it('a key names its task, and only a uuid', () => {
    expect(ownAgentTaskOfKey(ownAgentTaskKey(DEVICE))).toBe(DEVICE)
    for (const k of ['own-agent-task:x', `chat-turn:${DEVICE}`, null, undefined]) expect(ownAgentTaskOfKey(k)).toBeNull()
  })

  it('the answer’s schema travels as submit_answer’s input, its definitions where their references point', () => {
    const node: z.ZodType = z.lazy(() => z.object({ name: z.string(), children: z.array(node) }))
    const entry = submitAnswerEntry(answerJsonSchema(z.object({ root: node })))
    const input = entry.inputSchema as unknown as Record<string, unknown>
    expect(input).toMatchObject({ type: 'object', required: ['answer'], additionalProperties: false })
    if (JSON.stringify(input).includes('#/$defs/')) expect(input.$defs).toBeTruthy()
    expect(answerProblem(answerJsonSchema(TITLE), { title: 'ok' })).toBeNull()
    expect(answerProblem(answerJsonSchema(TITLE), {})).toContain('answer.title')
    expect(answerProblem(null, undefined)).toBe('submit_answer needs `answer`')
  })

  it('no computer, or one that is off or full, is said', () => {
    expect(ownAgentTaskProblem(null, 'claude_code', 0)).toBeTruthy()
  })

  it('an agent left waiting gives up its place; one that ended or was stopped is left alone', async () => {
    const s = { id: 's', user_id: USER }
    await settleOwnAgentTask(svc(), { ...s, status: 'completed' })
    await settleOwnAgentTask(svc(), { ...s, status: 'waiting', stop_requested_at: 'now' })
    expect(h.stop).not.toHaveBeenCalled()
    await settleOwnAgentTask(svc(), { ...s, status: 'waiting' })
    expect(h.stop).toHaveBeenCalledWith(expect.anything(), { userId: USER, sessionId: 's' })
  })

  it('the daily purge takes rows older than a day', async () => {
    const at = (h: number): Row => ({ id: String(h), created_at: new Date(Date.now() - h * 3600_000).toISOString() })
    db = seeded({ own_agent_task: [at(1), at(25), at(30)] })
    expect(await purgeOwnAgentTasks(svc())).toEqual({ ok: true, deleted: 2 })
    expect(db.tables.own_agent_task!.map((r) => r.id)).toEqual(['1'])
  })
})

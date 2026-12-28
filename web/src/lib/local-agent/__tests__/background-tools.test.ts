/**
 * A background job's tools (models-and-jobs phase 5): the run's own ceiling
 * plus get_job_brief, never the work-agent's eve-only tools; every call
 * through the work run's own execution with every risky call held
 * (`ownAgent`); nothing once the run has stopped.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({
  rebuildWorkRunSpec: vi.fn(),
  runWorkRunToolCall: vi.fn(),
  stopOwnAgentSession: vi.fn(async () => undefined),
}))
vi.mock('@/lib/agent-run/run-work-spec-rebuild', () => ({ rebuildWorkRunSpec: h.rebuildWorkRunSpec }))
vi.mock('@/lib/agent-run/work-run-tool-call', () => ({ runWorkRunToolCall: h.runWorkRunToolCall }))
vi.mock('@/lib/agent-run/own-agent-run', () => ({ stopOwnAgentSession: h.stopOwnAgentSession }))
vi.mock('@/lib/work/agent-paused', () => ({ AGENT_PAUSED_CODE: 'AGENT_PAUSED', AGENT_PAUSED_REASON: 'The workspace’s agents are paused', checkAgentPaused: async () => false }))

import { BACKGROUND_TOOL_CALLS_MAX, EVE_ONLY_TOOLS, JOB_BRIEF_TOOL, __resetBackgroundCallCounts, backgroundInstructions, backgroundToolCall, backgroundToolEntries, backgroundToolsAnswer, chatTurnHowToAnswer, chatTurnInstructions, chatTurnMayCall, chatTurnToolEntries, chatTurnToolPrecheck } from '../background-tools'
import { WORKER_TOOLS_MAX } from '../worker-tools'
import { WORKER_WRITES_PER_WINDOW, __resetWorkerWriteBudget } from '../worker-write-budget'
import type { BackgroundBody, ChatTurnBackgroundBody } from '../agent-access'

const USER = '0a000000-0000-4000-8000-00000000000a'
const WS = 'b0000000-0000-4000-8000-0000000000b0'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'
const SESSION = 'd1000000-0000-4000-8000-0000000000d1'

const BODY: BackgroundBody = {
  background: true,
  claims: {} as never,
  session: { id: SESSION, userId: USER, workspaceId: WS, agentRunId: RUN, worker: 'claude-code' },
}

const tool = (name: string) => ({ name, description: `${name} does a thing`, inputSchema: { type: 'object' } as never })

function svcWith(run: Record<string, unknown> | null) {
  const b: Record<string, unknown> = {
    select: () => b,
    eq: () => b,
    maybeSingle: async () => ({ data: run, error: null }),
  }
  return { from: () => b } as never
}

const GOING = { status: 'running', task_prompt: 'Find the three slowest pages', own_agent_session_id: SESSION }

beforeEach(() => {
  __resetBackgroundCallCounts()
  __resetWorkerWriteBudget()
  for (const f of Object.values(h)) f.mockReset()
  h.rebuildWorkRunSpec.mockResolvedValue({ systemPrompt: 'You are the helper. Rules…', ceilingTools: [tool('read_file'), tool('list_contacts'), tool('finish_work'), tool('send_email')] })
  h.runWorkRunToolCall.mockResolvedValue({ status: 200, body: { output: 'ok' } })
})

describe('backgroundToolEntries', () => {
  it('get_job_brief first, then the run’s ceiling less the eve-only tools', () => {
    const names = backgroundToolEntries([tool('bash'), tool('list_contacts'), tool('web_search'), tool('send_email'), tool('Bad-Name')]).map((t) => t.name)
    expect(names).toEqual([JOB_BRIEF_TOOL, 'list_contacts', 'send_email'])
    for (const n of EVE_ONLY_TOOLS) expect(names).not.toContain(n)
  })

  it('never lists what no job off our servers gets (S2): the board’s status changes, Google’s URL inspection', () => {
    const names = backgroundToolEntries([tool('list_actions'), tool('update_action'), tool('complete_action'), tool('create_actions_batch'), tool('get_url_inspection')]).map((t) => t.name)
    expect(names).toEqual([JOB_BRIEF_TOOL, 'list_actions'])
  })

  it('too many for the adapter: the first ones, then search_tools and call_tool, never more than 64', () => {
    const many = Array.from({ length: 100 }, (_, i) => tool(`tool_${i}`))
    const out = backgroundToolEntries(many)
    expect(out).toHaveLength(WORKER_TOOLS_MAX)
    expect(out.slice(-2).map((t) => t.name)).toEqual(['search_tools', 'call_tool'])
  })
})

describe('backgroundInstructions', () => {
  it('names the agent, the brief and the hold', () => {
    const text = backgroundInstructions({ worker: 'claude-code', tools: [JOB_BRIEF_TOOL, 'search_tools'] })
    expect(text).toContain('Call get_job_brief first')
    expect(text).toContain('held for the person to approve')
    expect(text).toContain('search_tools')
  })
})

describe('backgroundToolsAnswer', () => {
  it('lists the run’s tools to the session it is handed to', async () => {
    const out = await backgroundToolsAnswer(svcWith(GOING), BODY)
    expect(out.status).toBe(200)
    expect((out.body.tools as Array<{ name: string }>).map((t) => t.name)).toEqual([JOB_BRIEF_TOOL, 'list_contacts', 'send_email'])
    expect(h.rebuildWorkRunSpec).toHaveBeenCalledWith(expect.objectContaining({ agentRunId: RUN, workspaceId: WS, userId: USER }))
  })

  it('a session the run isn’t handed to gets nothing; a run that stopped asks it to stop', async () => {
    expect((await backgroundToolsAnswer(svcWith({ ...GOING, own_agent_session_id: 'another' }), BODY)).status).toBe(404)
    const stopped = await backgroundToolsAnswer(svcWith({ ...GOING, status: 'canceled' }), BODY)
    expect(stopped).toMatchObject({ status: 409, body: { code: 'RUN_NOT_ACTIVE' } })
    expect(h.stopOwnAgentSession).toHaveBeenCalledWith(expect.anything(), { userId: USER, sessionId: SESSION })
    expect(h.rebuildWorkRunSpec).not.toHaveBeenCalled()
  })
})

describe('backgroundToolCall', () => {
  it('get_job_brief: the run’s whole system prompt and its task', async () => {
    const out = await backgroundToolCall(svcWith(GOING), BODY, { toolName: JOB_BRIEF_TOOL, input: {} })
    expect(out).toEqual({ status: 200, body: { output: { brief: 'You are the helper. Rules…', task: 'Find the three slowest pages' } } })
  })

  it('an eve-only tool is refused; every other call runs through the work run’s execution with ownAgent', async () => {
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'bash', input: { command: 'ls' } })).status).toBe(403)
    const out = await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'send_email', input: { to: 'a@example.com' } })
    expect(out).toEqual({ status: 200, body: { output: 'ok' } })
    expect(h.runWorkRunToolCall).toHaveBeenCalledWith(expect.objectContaining({ agentRunId: RUN, workspaceId: WS, userId: USER }), { toolName: 'send_email', input: { to: 'a@example.com' } }, { ownAgent: true })
  })

  it('call_tool unwraps to the tool it names (an eve-only one stays refused)', async () => {
    await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'call_tool', input: { name: 'list_contacts', input: { q: 'x' } } })
    expect(h.runWorkRunToolCall).toHaveBeenCalledWith(expect.anything(), { toolName: 'list_contacts', input: { q: 'x' } }, { ownAgent: true })
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'call_tool', input: { name: 'write_file' } })).status).toBe(403)
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'call_tool', input: {} })).status).toBe(400)
  })

  it('a withheld tool is refused, called directly or through call_tool, and search_tools never finds it (S2)', async () => {
    h.rebuildWorkRunSpec.mockResolvedValue({ systemPrompt: 'x', ceilingTools: [tool('list_actions'), tool('update_action')] })
    expect(await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'update_action', input: { id: 'a' } })).toMatchObject({ status: 403, body: { code: 'TOOL_OUT_OF_CEILING' } })
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'call_tool', input: { name: 'complete_action' } })).status).toBe(403)
    const found = await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'search_tools', input: { query: 'update action' } })
    expect(JSON.stringify(found.body)).not.toContain('update_action')
    expect(h.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a run that stopped: no call runs', async () => {
    const out = await backgroundToolCall(svcWith({ ...GOING, status: 'completed' }), BODY, { toolName: 'send_email', input: {} })
    expect(out.status).toBe(409)
    expect(h.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('the kill switch (reviewer log-only) or a paused workspace stops the job: nothing runs', async () => {
    const shadow = await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'send_email', input: {} }, { reviewerMode: () => 'shadow' })
    expect(shadow).toMatchObject({ status: 409, body: { code: 'REVIEWER_NOT_BLOCKING' } })
    const paused = await backgroundToolCall(svcWith(GOING), BODY, { toolName: JOB_BRIEF_TOOL, input: {} }, { reviewerMode: () => 'default', paused: async () => true })
    expect(paused).toMatchObject({ status: 409, body: { code: 'AGENT_PAUSED' } })
    expect(h.runWorkRunToolCall).not.toHaveBeenCalled()
    expect(h.stopOwnAgentSession).toHaveBeenCalledTimes(2)
  })

  it('a work run’s bounds: at most BACKGROUND_TOOL_CALLS_MAX calls per job, then nothing runs (another job is not affected)', async () => {
    for (let i = 0; i < BACKGROUND_TOOL_CALLS_MAX; i++) {
      expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'list_contacts', input: {} })).status).toBe(200)
    }
    h.runWorkRunToolCall.mockClear()
    const over = await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'list_contacts', input: {} })
    expect(over).toMatchObject({ status: 429, body: { code: 'TOOL_CALL_LIMIT' } })
    expect(String(over.body.error)).toMatch(/^Nothing ran/)
    // Its brief is a call too.
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: JOB_BRIEF_TOOL, input: {} })).status).toBe(429)
    expect(h.runWorkRunToolCall).not.toHaveBeenCalled()
    const other = { ...BODY, session: { ...BODY.session, id: 'e1000000-0000-4000-8000-0000000000e1' } }
    const otherRun = { ...GOING, own_agent_session_id: other.session.id }
    expect((await backgroundToolCall(svcWith(otherRun), other, { toolName: 'list_contacts', input: {} })).status).toBe(200)
  })

  it('a work run’s bounds: the write budget a job on the person’s coding agent has (reads never count)', async () => {
    for (let i = 0; i < WORKER_WRITES_PER_WINDOW; i++) {
      expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'create_document', input: { title: `Note ${i}` } })).status).toBe(200)
    }
    const over = await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'create_document', input: { title: 'One more' } })
    expect(over).toMatchObject({ status: 429, body: { code: 'WRITE_BUDGET' } })
    expect(h.runWorkRunToolCall).toHaveBeenCalledTimes(WORKER_WRITES_PER_WINDOW)
    // A read still runs.
    expect((await backgroundToolCall(svcWith(GOING), BODY, { toolName: 'list_contacts', input: {} })).status).toBe(200)
  })
})

// ── A chat turn's tools (the main agent on the person's Claude Code) ─────────

describe('a chat turn', () => {
  const TURN = 'e1000000-0000-4000-8000-0000000000e1'
  const CONV = 'f1000000-0000-4000-8000-0000000000f1'
  const CHAT_BODY: ChatTurnBackgroundBody = {
    background: true,
    subject: 'chat_turn',
    claims: {} as never,
    session: {
      id: SESSION,
      userId: USER,
      workspaceId: WS,
      worker: 'claude-code',
      job: 'main_messages',
      conversationId: CONV,
      turnId: TURN,
      startedBy: 'person',
      request: 'Can you move Tuesday’s call?',
      createdAt: '2026-12-06T10:00:00.000Z',
      startWords: ['Can you move Tuesday’s call?'],
      deviceName: 'Studio Mac',
    },
  }
  const claimed = svcWith({ status: 'claimed', reason: 'slack' })
  const ok = { reviewerMode: () => 'default', paused: async () => false }

  it('lists get_job_brief first, never a withheld tool, and stays within 64', () => {
    const names = chatTurnToolEntries(new Set(['list_contacts', 'web_search', 'update_action', 'not_a_registry_tool'])).map((t) => t.name)
    expect(names[0]).toBe(JOB_BRIEF_TOOL)
    expect(names).toContain('list_contacts')
    expect(names).not.toContain('web_search')
    expect(names).not.toContain('update_action')
    expect(names).not.toContain('not_a_registry_tool')
  })

  it('lists what our models start with first, then the board’s, then the rest', () => {
    const names = chatTurnToolEntries(new Set(['add_calendar_note', 'list_contacts', 'list_actions', 'find', 'get_calendar_events'])).map((t) => t.name)
    expect(names.slice(0, 3)).toEqual([JOB_BRIEF_TOOL, 'find', 'get_calendar_events'])
    expect(names.indexOf('list_actions')).toBeLessThan(names.indexOf('list_contacts'))
  })

  it('hands Codex on today’s app a long brief in parts', async () => {
    const brief = vi.fn(async () => ({ instructions: 'line\n'.repeat(6_000), message: 'hi' }))
    const codex = { ...CHAT_BODY, session: { ...CHAT_BODY.session, worker: 'codex', appVersion: '0.2.126' } }
    const first = (await chatTurnToolPrecheck(claimed, codex, { toolName: JOB_BRIEF_TOOL, input: {} }, { ...ok, brief })) as unknown as { answer: { body: { output: { part: number; parts: number } } } }
    expect(first.answer.body.output).toMatchObject({ part: 1, parts: 4 })
    const last = (await chatTurnToolPrecheck(claimed, codex, { toolName: JOB_BRIEF_TOOL, input: { part: 4 } }, { ...ok, brief })) as unknown as { answer: { body: { output: { text: string } } } }
    expect(last.answer.body.output.text).toContain('# message\nhi')
    expect(brief).toHaveBeenCalledTimes(1)
  })

  it('tells the agent its finish is the reply, and a scheduled turn how to stay quiet', () => {
    expect(chatTurnHowToAnswer('main_messages')).toContain('Your finish summary IS your reply')
    expect(chatTurnHowToAnswer('main_messages')).not.toContain('[quiet]')
    expect(chatTurnHowToAnswer('main_scheduled')).toContain('[quiet]')
    expect(chatTurnInstructions({ worker: 'claude-code', label: 'Claude Code on Studio Mac', tools: [JOB_BRIEF_TOOL] })).toContain('Call get_job_brief first')
  })

  it('answers get_job_brief from the turn', async () => {
    const brief = vi.fn(async () => ({ instructions: 'You are the main agent', message: 'hi' }))
    const out = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: JOB_BRIEF_TOOL, input: {} }, { ...ok, brief })
    expect(out).toEqual({ answer: { status: 200, body: { output: { instructions: 'You are the main agent', message: 'hi' } } } })
  })

  it('unwraps call_tool and hands the inner call to the worker path', async () => {
    const out = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'call_tool', input: { name: 'list_contacts', input: { q: 'a' } } }, ok)
    expect(out).toEqual({ call: { toolName: 'list_contacts', input: { q: 'a' } }, reason: 'slack' })
  })

  it('refuses a withheld tool', async () => {
    const out = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'web_fetch', input: {} }, ok)
    expect(out).toEqual({ answer: { status: 403, body: expect.objectContaining({ code: 'TOOL_OUT_OF_CEILING' }) } })
  })

  it('stops the agent once its turn no longer waits for it', async () => {
    const out = await chatTurnToolPrecheck(svcWith({ status: 'done' }), CHAT_BODY, { toolName: 'list_contacts', input: {} }, ok)
    expect(out).toEqual({ answer: { status: 409, body: expect.objectContaining({ code: 'TURN_NOT_ACTIVE' }) } })
    expect(h.stopOwnAgentSession).toHaveBeenCalledWith(expect.anything(), { userId: USER, sessionId: SESSION })
  })

  it('obeys the kill switch and the agents’ pause', async () => {
    const shadow = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'list_contacts', input: {} }, { reviewerMode: () => 'shadow' })
    expect(shadow).toEqual({ answer: { status: 409, body: expect.objectContaining({ code: 'REVIEWER_NOT_BLOCKING' }) } })
    const paused = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'list_contacts', input: {} }, { reviewerMode: () => 'default', paused: async () => true })
    expect(paused).toEqual({ answer: { status: 409, body: expect.objectContaining({ code: 'AGENT_PAUSED' }) } })
  })

  describe('its reason bounds it exactly as the server’s own turn of that reason (serverTurnMayCall)', () => {
    const turn = (reason: string) => svcWith({ status: 'claimed', reason })
    const refused = { answer: { status: 403, body: expect.objectContaining({ code: 'SERVER_TURN_READ_ONLY' }) } }

    it('the digest stays read-only: a read runs, a write is refused', async () => {
      expect(await chatTurnToolPrecheck(turn('digest'), CHAT_BODY, { toolName: 'list_contacts', input: {} }, ok)).toEqual({ call: { toolName: 'list_contacts', input: {} }, reason: 'digest' })
      for (const toolName of ['create_action', 'send_email', 'delete_action', 'update_contact']) {
        expect(await chatTurnToolPrecheck(turn('digest'), CHAT_BODY, { toolName, input: {} }, ok), toolName).toEqual(refused)
      }
      // call_tool can't route around it.
      expect(await chatTurnToolPrecheck(turn('digest'), CHAT_BODY, { toolName: 'call_tool', input: { name: 'create_action', input: {} } }, ok)).toEqual(refused)
    })

    it('the check-in keeps its narrow set: an internal-text read runs; outside text, mail and writes do not', async () => {
      expect('call' in (await chatTurnToolPrecheck(turn('check_in'), CHAT_BODY, { toolName: 'list_actions', input: {} }, ok))).toBe(true)
      for (const toolName of ['get_document', 'send_email', 'create_action', 'answer_guest']) {
        expect(await chatTurnToolPrecheck(turn('check_in'), CHAT_BODY, { toolName, input: {} }, ok), toolName).toEqual(refused)
      }
    })

    it('a guest’s ask, were one ever handed over, would be read-only too', async () => {
      expect(await chatTurnToolPrecheck(turn('guest_ask'), CHAT_BODY, { toolName: 'create_action', input: {} }, ok)).toEqual(refused)
      expect('call' in (await chatTurnToolPrecheck(turn('guest_ask'), CHAT_BODY, { toolName: 'list_contacts', input: {} }, ok))).toBe(true)
    })

    it('an acting update writes (its outward calls are held downstream); the person’s own message is not held to reads', async () => {
      for (const reason of ['event', 'dreamer', 'app_message', 'slack', 'text', 'team_chat']) {
        expect('call' in (await chatTurnToolPrecheck(turn(reason), CHAT_BODY, { toolName: 'create_action', input: {} }, ok)), reason).toBe(true)
      }
    })

    it('a turn whose reason can’t be read is read-only', async () => {
      expect(await chatTurnToolPrecheck(svcWith({ status: 'claimed' }), CHAT_BODY, { toolName: 'create_action', input: {} }, ok)).toEqual(refused)
    })

    it('chatTurnMayCall matches serverTurnMayCall reason by reason', async () => {
      const { serverTurnMayCall } = await import('@/lib/chat/chat-ceiling')
      for (const reason of ['digest', 'check_in', 'event', 'helper_report', 'dreamer', 'app_message', 'agent_answer']) {
        for (const tool of ['create_action', 'list_contacts', 'start_helper', 'update_now', 'send_email']) {
          expect(await chatTurnMayCall(reason, tool), `${reason} ${tool}`).toBe(serverTurnMayCall(tool, 'home_turn', reason as never))
        }
      }
    })
  })

  it('caps a turn at 200 calls', async () => {
    for (let i = 0; i < BACKGROUND_TOOL_CALLS_MAX; i++) {
      expect('call' in (await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'list_contacts', input: {} }, ok))).toBe(true)
    }
    const over = await chatTurnToolPrecheck(claimed, CHAT_BODY, { toolName: 'list_contacts', input: {} }, ok)
    expect(over).toEqual({ answer: { status: 429, body: expect.objectContaining({ code: 'TOOL_CALL_LIMIT' }) } })
  })
})

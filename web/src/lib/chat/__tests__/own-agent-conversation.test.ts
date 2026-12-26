/**
 * The person's messages typed in the app, answered by their own coding agent
 * (each of OWN_AGENT_JOB_ENGINES: a new one is held to all of this too)
 * in ONE session (own-agent-turn.ts, store.ts continueChatTurnSession): the
 * real turn, store and device code over an in-memory database, with a
 * stand-in for the computer that claims, reports and takes messages through
 * the same functions its routes call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const resolve = vi.hoisted(() => ({ resolveJob: vi.fn() }))
vi.mock('@/lib/ai/jobs/resolve', () => resolve)
const devices = vi.hoisted(() => ({ readOwnAgentDevices: vi.fn() }))
vi.mock('@/lib/local-agent/own-agent-devices', () => devices)
vi.mock('@/lib/ai/jobs/conversation-setting', () => ({ readConversationJobSetting: vi.fn(async () => ({ engine: 'claude_code' })) }))
vi.mock('../app-message-ready', () => ({ appMessageTurnsReady: vi.fn(async () => true) }))
const auth = vi.hoisted(() => ({ logUsage: vi.fn(async (..._args: unknown[]) => undefined) }))
vi.mock('@/lib/ai/auth', () => auth)
const inngest = vi.hoisted(() => ({ send: vi.fn(async (_event: { id?: string }) => undefined) }))
vi.mock('@/lib/inngest/client', () => ({ inngest }))

import { ackMessage, claimSession, ingestEvents, pendingFor, updateState } from '@/lib/local-agent/device'
import { CHAT_SESSION_IDLE_MS, CHAT_SESSION_MAX_AGE_MS, chatTurnSessionKey, createBackgroundSession, isOwnAgentFull, staleness, type DbSession } from '@/lib/local-agent/store'
import { liveBackgroundJobs } from '@/lib/agent-run/own-agent-run'
import { CONV, DEVICE, USER, WS, seeded, type FakeDb, type Row } from '@/lib/local-agent/__tests__/fake-db'
import { ownAgentHomeTurnResult, runOwnAgentHomeTurn, startOwnAgentHomeTurn, type OwnAgentHomeTurn } from '../own-agent-turn'
import { homeTurnMessageId } from '../home-turn'
import { OWN_AGENT_JOB_ENGINES, OWN_AGENT_WORKER, type OwnAgentJobEngine } from '@/lib/ai/jobs/catalog'
import { OWN_AGENT_LABELS } from '@/lib/ai/jobs/own-agent'

const turnId = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`
let engine: OwnAgentJobEngine = 'claude_code'
let LABEL = ''
let db: FakeDb
let clock = 0
const tick = () => new Date(Date.now() - 600_000 + ++clock * 1000).toISOString()
const sessions = () => db.tables.local_agent_session as unknown as DbSession[]
const messages = () => db.tables.local_agent_message ?? []

const setup = (model: string | null = null) =>
  resolve.resolveJob.mockResolvedValue({
    engine, deviceId: DEVICE, ruleSource: 'default', rule: { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }, ownAgent: { worker: OWN_AGENT_WORKER[engine], model, effort: null },
  })

/** The main agent's messages on this one of the person's agents. */
function use(which: OwnAgentJobEngine) {
  engine = which
  LABEL = `${OWN_AGENT_LABELS[which]} on Studio Mac`
  setup()
  devices.readOwnAgentDevices.mockResolvedValue([
    { deviceId: DEVICE, name: 'Studio Mac', online: true, platform: 'macos', capabilities: ['backgroundJobs'], appVersion: '9.9.9', backgroundAgents: [OWN_AGENT_WORKER[engine]], offers: [{ id: OWN_AGENT_WORKER[engine] }] },
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
  clock = 0
  db = seeded({ home_turn: [], chat_messages: [], local_agent_session: [], local_agent_message: [], local_agent_event: [] })
  use('claude_code')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

/** The computer: claims what is queued, takes messages, and answers each turn with `answer`. */
function computer(answer: (text: string) => Array<Record<string, unknown>>, opts: { refuseMessages?: boolean; ignoreMessages?: boolean } = {}) {
  let seq = 0
  let starts = 0
  const runId = 'run-1'
  const turn = async (sessionId: string, text: string) => {
    const events = [{ kind: 'status', status: 'running' }, ...answer(text), { kind: 'status', status: 'waiting' }]
    await ingestEvents(db as never, USER, sessionId, { runId, events: events.map((event) => ({ seq: ++seq, event: event as never })) })
  }
  return {
    starts: () => starts,
    async work() {
      const pending = await pendingFor(db as never, USER, DEVICE)
      for (const s of pending.stops) await updateState(db as never, USER, s.sessionId, { runId, status: 'cancelled' } as never)
      for (const s of pending.start) {
        if (!(await claimSession(db as never, USER, s.sessionId, { deviceId: DEVICE, runId, workers: true, models: true }))) continue
        starts++
        await updateState(db as never, USER, s.sessionId, { runId, eveSessionId: 'c0000000-0000-4000-8000-0000000000c1', streamIndex: 0 } as never)
        await turn(s.sessionId, 'start')
      }
      if (opts.ignoreMessages) return
      for (const m of pending.messages) {
        if (opts.refuseMessages) {
          await ackMessage(db as never, USER, m.id, { ok: false, error: 'gone' })
          await updateState(db as never, USER, m.sessionId, { runId, status: 'interrupted', error: 'Your Mac no longer has this local agent' } as never)
          continue
        }
        await ackMessage(db as never, USER, m.id, { ok: true })
        await turn(m.sessionId, m.text)
      }
    },
  }
}

const data = { userId: USER, workspaceId: WS, conversationId: CONV, reason: 'app_message', workItemIds: [] } as never

/** One message of the person's, start to reply, as app-message-turn.ts runs it. */
async function say(n: number, text: string, mac: { work: () => Promise<void> }, opts: { startTwice?: boolean } = {}) {
  const row = { id: turnId(n) }
  const messageId = `msg-${n}`
  db.tables.chat_messages.push({ conversation_id: CONV, workspace_id: WS, user_id: USER, role: 'user', created_at: tick(), ui_message: { id: messageId, parts: [{ type: 'text', text }] } })
  db.tables.home_turn.push({ id: row.id, conversation_id: CONV, user_id: USER, workspace_id: WS, reason: 'app_message', status: 'claimed', message_written: false, text_message_ids: [messageId], created_at: tick() })
  const plan = { fromIndex: 0, sessionId: 'eve-1', reports: [], channelMessages: [{ messageId, text }] } as never
  const steps: string[] = []
  const start = async () => {
    const first = await startOwnAgentHomeTurn(db as never, data, plan, row)
    return opts.startTwice ? startOwnAgentHomeTurn(db as never, data, plan, row) : first
  }
  const own = await runOwnAgentHomeTurn(
    { run: async (id, fn) => (steps.push(id), fn()), waitForEvent: async () => mac.work() },
    data, row, start, () => db as never,
  )
  if (own.kind !== 'answered') return { own, reply: null, steps }
  const read = (await ownAgentHomeTurnResult(db as never, data, plan, row, own as Extract<OwnAgentHomeTurn, { kind: 'answered' }>)) as { result: { state: { parts: { parts: Array<{ text?: string }> } } } }
  const reply = read.result.state.parts.parts.map((p) => p.text ?? '').join('')
  db.tables.chat_messages.push({ conversation_id: CONV, workspace_id: WS, user_id: USER, role: 'assistant', created_at: tick(), ui_message: { id: homeTurnMessageId(row.id), parts: [{ type: 'text', text: reply }] } })
  Object.assign(db.tables.home_turn.find((r) => r.id === row.id) as Row, { status: 'done', message_written: true })
  return { own, reply, steps }
}

const finish = (summary: string) => [{ kind: 'finish', summary }]
const speak = (text: string) => [{ kind: 'message', text }]

describe.each(OWN_AGENT_JOB_ENGINES)('a conversation with the person’s own agent: %s', (each) => {
  beforeEach(() => {
    use(each)
  })

  it('starts the agent once: the next messages go into the session it has open', async () => {
    const heard: string[] = []
    const mac = computer((text) => (heard.push(text), text === 'start' ? finish('Hello.') : speak(`Answer ${heard.length}`)))
    expect((await say(1, 'hi', mac)).reply).toBe('Hello.')
    // Left open, not stopped.
    expect(sessions()[0]).toMatchObject({ status: 'waiting', last_signal: 'finish', stop_requested_at: null })
    expect((await say(2, 'what’s on today?', mac)).reply).toBe('Answer 2')
    expect((await say(3, 'and tomorrow?', mac)).reply).toBe('Answer 3')
    expect(mac.starts()).toBe(1)
    expect(sessions()).toHaveLength(1)
    // The row is the newest turn's: what the tool route, a stop and the brief read.
    expect(sessions()[0]).toMatchObject({ idempotency_key: chatTurnSessionKey('main_messages', CONV, turnId(3)), start_words: ['and tomorrow?'] })
    expect(sessions()[0].request).toContain('and tomorrow?')
    expect(heard[1]).toContain('what’s on today?')
    // Its own exchange isn't told to it again.
    expect(heard[1]).not.toContain('since-your-last-reply')
    // One usage row and one wake-up per turn, though the session is one.
    expect(new Set(auth.logUsage.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey)).size).toBe(3)
    expect(new Set(inngest.send.mock.calls.map((c) => c[0].id)).size).toBe(3)
  })

  it('a turn’s reply is its own words: one that says nothing never repeats the last answer', async () => {
    const mac = computer((text) => (text === 'start' ? finish('Hello.') : text.includes('second') ? speak('Second answer') : []))
    await say(1, 'first', mac)
    expect((await say(2, 'second', mac)).reply).toBe('Second answer')
    expect((await say(3, 'third', mac)).reply).toBe(`${LABEL} finished without a reply.`)
  })

  it('a turn that failed says why, not the half sentence before it', async () => {
    const mac = computer((text) => (text === 'start' ? finish('Hello.') : [...speak('Let me look at your'), { kind: 'error', message: 'Claude Code hit its usage limit' }]))
    await say(1, 'hi', mac)
    expect((await say(2, 'today?', mac)).reply).toBe(`${LABEL} stopped before it answered. Claude Code hit its usage limit. Nothing was done, so you can ask again.`)
  })

  it('takes a finish over the words around it', async () => {
    const mac = computer((text) => (text === 'start' ? finish('Hello.') : [...speak('Let me look.'), ...finish('Three meetings.')]))
    await say(1, 'hi', mac)
    expect((await say(2, 'today?', mac)).reply).toBe('Three meetings.')
  })

  it('tells the open session what else was said in the thread meanwhile', async () => {
    const heard: string[] = []
    const mac = computer((text) => (heard.push(text), finish('ok')))
    await say(1, 'hi', mac)
    db.tables.chat_messages.push({ conversation_id: CONV, workspace_id: WS, user_id: USER, role: 'assistant', created_at: tick(), ui_message: { id: 'digest-1', parts: [{ type: 'text', text: 'Morning: two things wait on you.' }] } })
    await say(2, 'which two?', mac)
    expect(heard[1]).toContain('Assistant: Morning: two things wait on you.')
    expect(heard[1].match(/which two\?/g)).toHaveLength(1)
  })

  it('asks for the reply as the last message while the process runs, and for a finish once the app has parked it', async () => {
    const heard: string[] = []
    const mac = computer((text) => (heard.push(text), finish('ok')))
    await say(1, 'hi', mac)
    await say(2, 'soon', mac)
    sessions()[0].updated_at = new Date(Date.now() - 20 * 60_000).toISOString()
    await say(3, 'later', mac)
    expect(mac.starts()).toBe(1)
    expect(heard[1]).toContain('You don’t need to call finish')
    expect(heard[2]).toContain('by calling finish')
  })

  it('starts a new session, and ends the old one, when the open one no longer fits', async () => {
    const cases: Array<[string, () => void]> = [
      ['another model was picked', () => setup('opus')],
      ['idle too long', () => (sessions()[0].updated_at = new Date(Date.now() - CHAT_SESSION_IDLE_MS - 1000).toISOString())],
      ['too old', () => (sessions()[0].created_at = new Date(Date.now() - CHAT_SESSION_MAX_AGE_MS - 1000).toISOString())],
      ['the last reply never reached the thread', () => Object.assign(db.tables.home_turn[0], { message_written: false })],
      ['more was said than a message holds', () => {
        for (let i = 0; i < 21; i++) db.tables.chat_messages.push({ conversation_id: CONV, workspace_id: WS, role: 'assistant', created_at: tick(), ui_message: { id: `x${i}`, parts: [{ type: 'text', text: 'note' }] } })
      }],
    ]
    for (const [why, change] of cases) {
      db = seeded({ home_turn: [], chat_messages: [], local_agent_session: [], local_agent_message: [], local_agent_event: [] })
      setup()
      const mac = computer(() => finish('ok'))
      await say(1, 'hi', mac)
      change()
      expect((await say(2, 'again', mac)).reply, why).toBe('ok')
      expect(mac.starts(), why).toBe(2)
      expect(sessions().filter((s) => s.status === 'waiting'), why).toHaveLength(1)
    }
  })

  it('a computer that lost the job: the turn starts over in a new session, and is answered once', async () => {
    await say(1, 'hi', computer(() => finish('Hello.')))
    const mac = computer(() => finish('From a new one.'), { refuseMessages: true })
    const out = await say(2, 'again', mac)
    expect(out.reply).toBe('From a new one.')
    expect(out.steps).toContain('own-agent-start-over')
    expect(sessions()).toHaveLength(2)
    expect(sessions()[0]).toMatchObject({ status: 'cancelled', idempotency_key: null })
  })

  it('a retried start sends the message once, in the one session', async () => {
    const heard: string[] = []
    const mac = computer((text) => (heard.push(text), finish('ok')))
    await say(1, 'hi', mac)
    await say(2, 'again', mac, { startTwice: true })
    expect(messages()).toHaveLength(1)
    expect(heard).toHaveLength(2)
    expect(sessions()).toHaveLength(1)
  })

  it('a stop right behind the answer doesn’t lose it', async () => {
    const mac = computer(() => [...finish('Booked.')])
    const row = { id: turnId(1) }
    await say(1, 'book it', mac)
    Object.assign(sessions()[0], { status: 'cancelled', stop_requested_at: tick() })
    const read = (await ownAgentHomeTurnResult(db as never, data, { sessionId: '', fromIndex: 0, reports: [] } as never, row, { kind: 'answered', sessionId: sessions()[0].id, label: LABEL, job: 'main_messages', model: null })) as { result: { state: { parts: { parts: Array<{ text?: string }> } } } }
    expect(read.result.state.parts.parts[0].text).toBe('Booked.')
  })
})

describe('the open session and the computer’s two places', () => {
  const RUN = 'c1000000-0000-4000-8000-0000000000c1'

  /** 734's trigger, on the in-memory database. */
  function capped() {
    const from = db.from as (t: string) => Record<string, unknown>
    db.from = (t: string) => {
      const b = from(t)
      const insert = b.insert as (v: Row) => unknown
      b.insert = (v: Row) => {
        const live = sessions().filter((s) => ['queued', 'starting', 'running', 'waiting', 'interrupted'].includes(s.status)).length
        if (t !== 'local_agent_session' || live < 2) return insert(v)
        return { select: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'P0001', message: 'OWN_AGENT_FULL: this computer is already running 2 background jobs' } }) }) }
      }
      return b
    }
  }
  const job = (agentRunId: string) => createBackgroundSession(db as never, { userId: USER, workspaceId: WS, deviceId: DEVICE, worker: 'claude-code', model: null, effort: null, agentRunId, request: 'x' })

  it('gives up its place to a background job, and is never counted as one', async () => {
    await say(1, 'hi', computer(() => finish('Hello.')))
    expect(await liveBackgroundJobs(db as never, USER, DEVICE)).toBe(0)
    capped()
    await job(RUN)
    expect(sessions()[0].status).toBe('waiting')
    await job(RUN.replace('c1000000', 'c2000000'))
    expect(sessions()[0].status).toBe('cancelled')
    expect(await liveBackgroundJobs(db as never, USER, DEVICE)).toBe(2)
    // Two real jobs: the third is refused, as before.
    expect(isOwnAgentFull(await job(RUN.replace('c1000000', 'c3000000')).catch((e: unknown) => e))).toBe(true)
  })

  it('is reaped soon after it could last be used, not a day later', async () => {
    await say(1, 'hi', computer(() => finish('Hello.')))
    const row = sessions()[0]
    const idle = (ms: number) => staleness({ ...row, updated_at: new Date(Date.now() - ms).toISOString() })
    expect(idle(CHAT_SESSION_IDLE_MS)).toBeNull()
    expect(idle(2 * CHAT_SESSION_IDLE_MS)).toBe('idle')
    expect(staleness({ ...row, idempotency_key: 'own-agent-run:x', updated_at: new Date(Date.now() - 2 * CHAT_SESSION_IDLE_MS).toISOString() })).toBeNull()
  })
})

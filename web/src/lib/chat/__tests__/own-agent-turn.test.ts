import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  createChatTurnSession: vi.fn(),
  isOwnAgentFull: vi.fn((err: unknown) => (err as { code?: string })?.code === 'OWN_AGENT_FULL'),
  ringBackgroundSession: vi.fn(async () => undefined),
  loadSession: vi.fn(),
  endQueuedSession: vi.fn(),
  requestStop: vi.fn(async () => undefined),
  chatTurnMessageState: vi.fn(),
  dropChatTurnMessage: vi.fn(),
}))
vi.mock('@/lib/local-agent/store', () => store)

const resolve = vi.hoisted(() => ({ resolveJob: vi.fn() }))
vi.mock('@/lib/ai/jobs/resolve', () => resolve)

const devices = vi.hoisted(() => ({ readOwnAgentDevices: vi.fn() }))
vi.mock('@/lib/local-agent/own-agent-devices', () => devices)

const ownRun = vi.hoisted(() => ({ liveBackgroundJobs: vi.fn(async () => 0), stopOwnAgentSession: vi.fn(async () => undefined) }))
vi.mock('@/lib/agent-run/own-agent-run', () => ownRun)

const auth = vi.hoisted(() => ({ logUsage: vi.fn(async () => undefined) }))
vi.mock('@/lib/ai/auth', () => auth)

const server = vi.hoisted(() => ({ touchHomeTurn: vi.fn(async () => undefined), sendHomeTurn: vi.fn(async () => ({ kind: 'sent' })) }))
const readyMod = vi.hoisted(() => ({ appMessageTurnsReady: vi.fn(async () => true) }))
vi.mock('../app-message-ready', () => readyMod)

const jobSetting = vi.hoisted(() => ({ readConversationJobSetting: vi.fn() }))
vi.mock('@/lib/ai/jobs/conversation-setting', () => jobSetting)

vi.mock('../home-turn-server', async (importOriginal) => {
  const real = await importOriginal<typeof import('../home-turn-server')>()
  return { ...real, touchHomeTurn: server.touchHomeTurn, sendHomeTurn: server.sendHomeTurn }
})

import {
  OWN_AGENT_FOLLOW_UP_DEADLINE_MS,
  OWN_AGENT_REPLY_MAX_CHARS,
  OWN_AGENT_TURN_CEILING_MS,
  OWN_AGENT_TURN_CLAIM_DEADLINE_MS,
  OWN_AGENT_TURN_SETTLED_EVENT,
  checkOwnAgentTurn,
  decideOwnAgentTurn,
  ownAgentHomeTurnResult,
  ownAgentReplyText,
  ownAgentSend,
  ownAgentTakesAppMessages,
  ownAgentTurnEnd,
  ownAgentTurnJob,
  ownAgentTurnRequest,
  runOwnAgentHomeTurn,
  settleOwnAgentChatTurn,
  startOwnAgentHomeTurn,
  type OwnAgentTurnSteps,
} from '../own-agent-turn'
import { HOME_TURN_QUIET } from '../home-turn'
import { chatTurnSessionKey } from '@/lib/local-agent/chat-turn-key'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'

const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const CONV = '33333333-3333-4333-8333-333333333333'
const ROW = '44444444-4444-4444-8444-444444444444'
const SESSION = '55555555-5555-4555-8555-555555555555'
const DEVICE = '66666666-6666-4666-8666-666666666666'
const svc = {} as never

const readyDevice = (over: Partial<OwnAgentDevice> = {}): OwnAgentDevice => ({
  deviceId: DEVICE,
  name: 'Studio Mac',
  online: true,
  platform: 'macos',
  capabilities: ['backgroundJobs'],
  backgroundAgents: ['claude-code'],
  offers: [{ id: 'claude-code' } as never],
  ...over,
})

const data = (over: Record<string, unknown> = {}) =>
  ({ userId: USER, workspaceId: WS, conversationId: CONV, reason: 'slack', ...over }) as never

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ownAgentTurnJob', () => {
  it('maps the person’s channel messages and the scheduled turns', () => {
    expect(ownAgentTurnJob({ reason: 'slack' } as never)).toBe('main_messages')
    expect(ownAgentTurnJob({ reason: 'text' } as never)).toBe('main_messages')
    expect(ownAgentTurnJob({ reason: 'team_chat' } as never)).toBe('main_messages')
    expect(ownAgentTurnJob({ reason: 'digest' } as never)).toBe('main_scheduled')
    expect(ownAgentTurnJob({ reason: 'dreamer' } as never)).toBe('main_scheduled')
    expect(ownAgentTurnJob({ reason: 'app_message' } as never)).toBe('main_messages')
  })
  it('never hands over a yes on a card, a call or a guest’s turn', () => {
    expect(ownAgentTurnJob({ reason: 'approval' } as never)).toBeNull()
    expect(ownAgentTurnJob({ reason: 'call' } as never)).toBeNull()
    expect(ownAgentTurnJob({ reason: 'slack', guestId: 'g1' } as never)).toBeNull()
  })
  it('never hands over another person’s words: a guest’s ask, another agent asking or answering (they stay on our models)', () => {
    for (const reason of ['guest_ask', 'agent_ask', 'agent_answer']) expect(ownAgentTurnJob({ reason } as never), reason).toBeNull()
    // The person's own scheduled turns still go.
    for (const reason of ['digest', 'check_in', 'helper_report', 'event', 'dreamer']) expect(ownAgentTurnJob({ reason } as never), reason).toBe('main_scheduled')
  })
})

describe('decideOwnAgentTurn', () => {
  const base = { engine: 'claude_code' as const, deviceId: DEVICE, liveOnDevice: 0, saved: null }
  it('hands over to a ready computer with room', () => {
    expect(decideOwnAgentTurn({ ...base, job: 'main_messages', device: readyDevice() })).toEqual({ kind: 'hand_over', deviceId: DEVICE, computer: 'Studio Mac' })
  })
  it('answers the person’s messages on our models at once when the computer is offline', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_messages', device: readyDevice({ online: false }) })
    expect(d).toEqual({ kind: 'ours', reason: 'Studio Mac isn’t connected, so our models answered' })
  })
  it('never skips the person’s messages, even with a skip rule saved', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_messages', device: null, saved: { ifUnavailable: 'skip', waitMinutes: null, waitThen: null } })
    expect(d.kind).toBe('ours')
  })
  it('skips a scheduled turn whose rule skips', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_scheduled', device: readyDevice({ online: false }), saved: { ifUnavailable: 'skip', waitMinutes: null, waitThen: null } })
    expect(d).toEqual({ kind: 'skip', reason: 'Studio Mac isn’t connected, so this turn was skipped' })
  })
  it('runs a scheduled turn whose rule waits on our models now (a wait would hold the thread)', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_scheduled', device: readyDevice({ online: false }), saved: { ifUnavailable: 'wait', waitMinutes: 30, waitThen: 'skip' } })
    expect(d.kind).toBe('ours')
  })
  it('falls back when the computer already runs two background jobs', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_messages', device: readyDevice(), liveOnDevice: 2 })
    expect(d).toEqual({ kind: 'ours', reason: 'Claude Code on Studio Mac is already running 2 background jobs, so our models answered' })
  })
  it('says why a computer that hasn’t allowed Claude Code can’t take it', () => {
    const d = decideOwnAgentTurn({ ...base, job: 'main_messages', device: readyDevice({ backgroundAgents: [] }) })
    expect(d.kind).toBe('ours')
    expect((d as { reason: string }).reason).toMatch(/hasn’t allowed Claude Code/)
  })
})

describe('the reply', () => {
  const who = 'Claude Code on Studio Mac'
  it('reads the end from the session row', () => {
    expect(ownAgentTurnEnd({ status: 'running', last_signal: null, last_signal_text: null, error: null })).toEqual({ kind: 'open' })
    expect(ownAgentTurnEnd({ status: 'waiting', last_signal: 'finish', last_signal_text: ' Done. ', error: null })).toEqual({ kind: 'finished', summary: 'Done.' })
    // Open for the next message, which hasn't been answered.
    expect(ownAgentTurnEnd({ status: 'waiting', last_signal: null, last_signal_text: null, error: null })).toEqual({ kind: 'open' })
    expect(ownAgentTurnEnd({ status: 'interrupted', last_signal: null, last_signal_text: null, error: null }).kind).toBe('failed')
    expect(ownAgentTurnEnd({ status: 'failed', last_signal: null, last_signal_text: null, error: 'boom' })).toEqual({ kind: 'failed', reason: 'boom' })
  })
  it('an answer stands whatever became of the session behind it', () => {
    for (const status of ['cancelled', 'interrupted', 'expired', 'failed']) {
      expect(ownAgentTurnEnd({ status, last_signal: 'finish', last_signal_text: 'Done.', error: 'stopped' }), status).toEqual({ kind: 'finished', summary: 'Done.' })
    }
    // Still working: the end hasn't come yet.
    expect(ownAgentTurnEnd({ status: 'running', last_signal: 'finish', last_signal_text: 'Done.', error: null })).toEqual({ kind: 'open' })
    // No words, and something went wrong: that is what the person is told.
    expect(ownAgentTurnEnd({ status: 'waiting', last_signal: 'finish', last_signal_text: '', error: 'Claude Code hit its limit' })).toEqual({ kind: 'failed', reason: 'Claude Code hit its limit' })
  })
  it('says nothing was done when the agent never got to a tool (it isn’t signed in)', () => {
    const text = ownAgentReplyText({ kind: 'failed', reason: 'Claude Code isn’t signed in' }, 'main_messages', who, false)
    expect(text).toBe(`${who} stopped before it answered. Claude Code isn’t signed in. Nothing was done, so you can ask again.`)
  })
  it('writes the finish summary as the reply, at most 8,000 characters', () => {
    expect(ownAgentReplyText({ kind: 'finished', summary: 'Booked it.' }, 'main_messages', who)).toBe('Booked it.')
    expect(ownAgentReplyText({ kind: 'finished', summary: 'x'.repeat(9000) }, 'main_messages', who)).toHaveLength(OWN_AGENT_REPLY_MAX_CHARS)
  })
  it('keeps a scheduled turn quiet, but always answers the person', () => {
    expect(ownAgentReplyText({ kind: 'finished', summary: HOME_TURN_QUIET }, 'main_scheduled', who)).toBe(HOME_TURN_QUIET)
    expect(ownAgentReplyText({ kind: 'finished', summary: HOME_TURN_QUIET }, 'main_messages', who)).toBe(`${who} finished without a reply.`)
  })
  it('tells the person a failed turn was not run again', () => {
    const text = ownAgentReplyText({ kind: 'failed', reason: 'Claude Code failed' }, 'main_messages', who)
    expect(text).toContain('Claude Code failed.')
    expect(text).toContain('nothing was run again on our models')
    expect(ownAgentReplyText({ kind: 'open' }, 'main_messages', who)).toContain('still working when its time ran out')
  })
  it('keeps the request within the store’s limit', () => {
    expect(new TextEncoder().encode(ownAgentTurnRequest('é'.repeat(20_000))).length).toBeLessThanOrEqual(15_000)
    expect(ownAgentTurnRequest('hi')).toBe('hi')
  })
})

describe('ownAgentTakesAppMessages (the chat mint’s handOver)', () => {
  const resolved = { engine: 'claude_code', deviceId: DEVICE, ruleSource: 'default', rule: { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }, ownAgent: { worker: 'claude-code', model: null, effort: null } }
  const reader = { reader: true } as never
  const service = { service: true } as never
  const ids = { userId: USER, workspaceId: WS }

  it('yes: the main agent’s messages on Claude Code and the computer ready, read on the service client', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'claude_code' })
    resolve.resolveJob.mockResolvedValue(resolved)
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(true)
    expect(jobSetting.readConversationJobSetting).toHaveBeenCalledWith(reader, USER, 'main_messages')
    expect(resolve.resolveJob).toHaveBeenCalledWith('main_messages', expect.objectContaining({ supabase: service }))
  })

  it('no, with nothing else read, when the setting is not Claude Code', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'ours' })
    const svcFn = vi.fn(() => service)
    expect(await ownAgentTakesAppMessages(reader, ids, { service: svcFn })).toBe(false)
    expect(svcFn).not.toHaveBeenCalled()
    expect(resolve.resolveJob).not.toHaveBeenCalled()
  })

  it('no when the computer is offline or full (the browser’s own turn answers)', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'claude_code' })
    resolve.resolveJob.mockResolvedValue(resolved)
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice({ online: false })])
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(false)
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    ownRun.liveBackgroundJobs.mockResolvedValueOnce(2 as never)
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(false)
  })

  it('no before migration 735 (the marker says not ready), asked on the service client only once the setting is Claude Code', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'claude_code' })
    resolve.resolveJob.mockResolvedValue(resolved)
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    readyMod.appMessageTurnsReady.mockResolvedValueOnce(false)
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(false)
    expect(readyMod.appMessageTurnsReady).toHaveBeenCalledWith(service)
    expect(resolve.resolveJob).not.toHaveBeenCalled()
    readyMod.appMessageTurnsReady.mockClear()
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'ours' })
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(false)
    expect(readyMod.appMessageTurnsReady).not.toHaveBeenCalled()
  })

  it('no when a read fails: it never throws', async () => {
    jobSetting.readConversationJobSetting.mockRejectedValue(new Error('db down'))
    expect(await ownAgentTakesAppMessages(reader, ids, { service: () => service })).toBe(false)
  })
})

describe('startOwnAgentHomeTurn', () => {
  const plan = { fromIndex: 0, sessionId: 'eve-1', reports: [], channelMessages: [{ text: 'Can you move Tuesday’s call?' }] } as never
  const resolved = (over: Record<string, unknown> = {}) => ({
    engine: 'claude_code',
    deviceId: DEVICE,
    ruleSource: 'default',
    rule: { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null },
    ownAgent: { worker: 'claude-code', model: 'opus', effort: 'high' },
    ...over,
  })
  beforeEach(() => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ jobKey: 'main_messages', engine: 'claude_code', deviceId: DEVICE })
  })
  it('does nothing for a job not on Claude Code', async () => {
    resolve.resolveJob.mockResolvedValue({ engine: 'gateway', ownAgent: null })
    expect(await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })).toEqual({ kind: 'none' })
    expect(store.createChatTurnSession).not.toHaveBeenCalled()
  })
  it('a person who changed nothing: the one setting read, and nothing else (no resolve, no computer, no plan)', async () => {
    for (const setting of [null, { jobKey: 'main_messages', engine: 'ours', model: 'anthropic/claude-sonnet-4.6' }, { jobKey: 'main_messages', engine: 'local', deviceId: DEVICE }]) {
      vi.clearAllMocks()
      jobSetting.readConversationJobSetting.mockResolvedValue(setting)
      const hydrate = vi.fn(async () => plan)
      expect(await startOwnAgentHomeTurn(svc, data(), hydrate, { id: ROW })).toEqual({ kind: 'none' })
      expect(jobSetting.readConversationJobSetting).toHaveBeenCalledTimes(1)
      expect(jobSetting.readConversationJobSetting).toHaveBeenCalledWith(svc, USER, 'main_messages')
      expect(resolve.resolveJob).not.toHaveBeenCalled()
      expect(devices.readOwnAgentDevices).not.toHaveBeenCalled()
      expect(ownRun.liveBackgroundJobs).not.toHaveBeenCalled()
      expect(hydrate).not.toHaveBeenCalled()
    }
  })
  it('a turn Claude Code never takes reads nothing at all', async () => {
    for (const reason of ['guest_ask', 'agent_answer', 'approval', 'call']) {
      expect(await startOwnAgentHomeTurn(svc, data({ reason }), plan, { id: ROW }), reason).toEqual({ kind: 'none' })
    }
    expect(jobSetting.readConversationJobSetting).not.toHaveBeenCalled()
    expect(resolve.resolveJob).not.toHaveBeenCalled()
  })
  it('hydrates a channel turn’s plan only once it is handed over', async () => {
    resolve.resolveJob.mockResolvedValue(resolved())
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice({ online: false })])
    const hydrate = vi.fn(async () => plan)
    expect((await startOwnAgentHomeTurn(svc, data(), hydrate, { id: ROW })).kind).toBe('ours')
    expect(hydrate).not.toHaveBeenCalled()
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    store.createChatTurnSession.mockResolvedValue({ created: true, session: { id: SESSION, status: 'queued', createdAt: '2026-12-06T10:00:00.000Z' } })
    expect((await startOwnAgentHomeTurn(svc, data(), hydrate, { id: ROW })).kind).toBe('handed')
    expect(hydrate).toHaveBeenCalledTimes(1)
    expect(store.createChatTurnSession.mock.calls[0][1].personWords).toEqual(['Can you move Tuesday’s call?'])
  })
  it('makes the session with the turn’s words and the person’s own, then rings the computer', async () => {
    resolve.resolveJob.mockResolvedValue(resolved())
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    store.createChatTurnSession.mockResolvedValue({ created: true, session: { id: SESSION, status: 'queued', createdAt: '2026-12-06T10:00:00.000Z' } })
    const out = await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })
    expect(out).toEqual({ kind: 'handed', sessionId: SESSION, label: 'Claude Code on Studio Mac', job: 'main_messages', handedAt: Date.parse('2026-12-06T10:00:00.000Z'), model: 'opus', engine: 'claude_code' })
    const args = store.createChatTurnSession.mock.calls[0][1]
    expect(args).toMatchObject({ userId: USER, deviceId: DEVICE, worker: 'claude-code', job: 'main_messages', conversationId: CONV, turnId: ROW, model: 'opus', effort: 'high' })
    expect(args.personWords).toEqual(['Can you move Tuesday’s call?'])
    expect(args.request).toContain('Can you move Tuesday’s call?')
    expect(store.ringBackgroundSession).toHaveBeenCalledWith(svc, USER, SESSION)
  })
  it('a turn set to Codex on a computer on 0.2.123 that said yes: the session names the codex worker', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ jobKey: 'main_messages', engine: 'codex', deviceId: DEVICE })
    resolve.resolveJob.mockResolvedValue(resolved({ engine: 'codex', ownAgent: { worker: 'codex', model: null, effort: 'high' } }))
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice({ appVersion: '0.2.123', backgroundAgents: ['codex'], offers: [{ id: 'codex' } as never] })])
    store.createChatTurnSession.mockResolvedValue({ created: true, session: { id: SESSION, status: 'queued', createdAt: '2026-12-06T10:00:00.000Z' } })
    const out = await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })
    expect(out).toMatchObject({ kind: 'handed', label: 'Codex on Studio Mac', engine: 'codex' })
    expect(store.createChatTurnSession.mock.calls[0][1]).toMatchObject({ worker: 'codex', job: 'main_messages' })
  })
  it('a turn set to Codex on an older app never starts it there: it runs on our models', async () => {
    jobSetting.readConversationJobSetting.mockResolvedValue({ jobKey: 'main_messages', engine: 'codex', deviceId: DEVICE })
    resolve.resolveJob.mockResolvedValue(resolved({ engine: 'codex', ownAgent: { worker: 'codex', model: null, effort: null } }))
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice({ appVersion: '0.2.122', backgroundAgents: ['codex'], offers: [{ id: 'codex' } as never] })])
    const out = await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })
    expect(out.kind).toBe('ours')
    expect(store.createChatTurnSession).not.toHaveBeenCalled()
  })
  it('never rings a session a retried step finds already taken', async () => {
    resolve.resolveJob.mockResolvedValue(resolved())
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    store.createChatTurnSession.mockResolvedValue({ created: false, session: { id: SESSION, status: 'running', createdAt: '2026-12-06T10:00:00.000Z' } })
    expect((await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })).kind).toBe('handed')
    expect(store.ringBackgroundSession).not.toHaveBeenCalled()
  })
  it('falls back when the computer fills up at the same moment', async () => {
    resolve.resolveJob.mockResolvedValue(resolved())
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    store.createChatTurnSession.mockRejectedValue(Object.assign(new Error('full'), { code: 'OWN_AGENT_FULL' }))
    const out = await startOwnAgentHomeTurn(svc, data(), plan, { id: ROW })
    expect(out.kind).toBe('ours')
  })
  it('skips a scheduled turn by its saved rule when the computer is away', async () => {
    resolve.resolveJob.mockResolvedValue(resolved({ ruleSource: 'setting', rule: { ifUnavailable: 'skip', waitMinutes: null, waitThen: null } }))
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice({ online: false })])
    const out = await startOwnAgentHomeTurn(svc, data({ reason: 'digest' }), plan, { id: ROW })
    expect(out.kind).toBe('skip')
    expect(store.createChatTurnSession).not.toHaveBeenCalled()
  })
})

describe('Slack, texts, team chat and scheduled turns do not wait for migration 735', () => {
  it('each hands over with the marker saying not ready, and never asks it', async () => {
    readyMod.appMessageTurnsReady.mockResolvedValue(false)
    jobSetting.readConversationJobSetting.mockResolvedValue({ engine: 'claude_code', deviceId: DEVICE })
    resolve.resolveJob.mockResolvedValue({ engine: 'claude_code', deviceId: DEVICE, ruleSource: 'default', rule: { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }, ownAgent: { worker: 'claude-code', model: 'opus', effort: 'high' } })
    devices.readOwnAgentDevices.mockResolvedValue([readyDevice()])
    store.createChatTurnSession.mockResolvedValue({ created: true, session: { id: SESSION, status: 'queued', createdAt: '2026-12-06T10:00:00.000Z' } })
    const plan = {
      fromIndex: 0,
      sessionId: 'eve-1',
      reports: [],
      channelMessages: [{ text: 'Can you move Tuesday’s call?' }],
      digest: { date: '2026-12-06', timeZone: 'UTC', counts: ['2 waiting on you'], lines: ['- 2026-12-06 07:10 Ready for your review: the Q4 plan'] },
    } as never
    for (const reason of ['slack', 'text', 'team_chat', 'digest']) {
      const start = await startOwnAgentHomeTurn(svc, data({ reason }), plan, { id: ROW })
      expect([reason, start.kind]).toEqual([reason, 'handed'])
    }
    expect(readyMod.appMessageTurnsReady).not.toHaveBeenCalled()
    readyMod.appMessageTurnsReady.mockResolvedValue(true)
  })
})

describe('checkOwnAgentTurn', () => {
  const handedAt = Date.parse('2026-12-06T10:00:00.000Z')
  const args = { userId: USER, sessionId: SESSION, label: 'Claude Code on Studio Mac', handedAt, rowId: ROW }
  const row = (over: Record<string, unknown>) => ({ status: 'running', last_signal: null, last_signal_text: null, error: null, claimed_at: '2026-12-06T10:00:05.000Z', stop_requested_at: null, ...over })

  it('touches the turn’s lease every time', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'queued', claimed_at: null }))
    await checkOwnAgentTurn(svc, args, { now: handedAt + 1000 })
    expect(server.touchHomeTurn).toHaveBeenCalledWith(svc, ROW)
  })
  it('waits for a queued session within the claim deadline', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'queued', claimed_at: null }))
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_TURN_CLAIM_DEADLINE_MS - 1 })).toEqual({ kind: 'working' })
    expect(store.endQueuedSession).not.toHaveBeenCalled()
  })
  it('ends an unclaimed session at the deadline and falls back', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'queued', claimed_at: null }))
    store.endQueuedSession.mockResolvedValue(true)
    const out = await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_TURN_CLAIM_DEADLINE_MS })
    expect(out.kind).toBe('fallback')
    expect(store.endQueuedSession).toHaveBeenCalledWith(svc, expect.objectContaining({ sessionId: SESSION, status: 'cancelled' }))
  })
  it('keeps waiting when the computer took it at the deadline', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'queued', claimed_at: null }))
    store.endQueuedSession.mockResolvedValue(false)
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_TURN_CLAIM_DEADLINE_MS })).toEqual({ kind: 'working' })
  })
  it('asks the computer to stop at the ceiling, once', async () => {
    store.loadSession.mockResolvedValue(row({}))
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_TURN_CEILING_MS })).toEqual({ kind: 'working' })
    expect(store.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
    store.requestStop.mockClear()
    store.loadSession.mockResolvedValue(row({ stop_requested_at: '2026-12-06T10:10:00.000Z' }))
    await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_TURN_CEILING_MS + 15_000 })
    expect(store.requestStop).not.toHaveBeenCalled()
  })
  it('never falls back once the computer started it, even when it failed (no fallback after a write)', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'failed', error: 'Claude Code crashed' }))
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + 60_000 })).toEqual({ kind: 'ended' })
    store.loadSession.mockResolvedValue(row({ status: 'interrupted' }))
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + 60_000 })).toEqual({ kind: 'ended' })
  })
  it('falls back when the session ended before any computer took it', async () => {
    store.loadSession.mockResolvedValue(row({ status: 'expired', claimed_at: null }))
    expect((await checkOwnAgentTurn(svc, args, { now: handedAt + 60_000 })).kind).toBe('fallback')
  })
})

describe('checkOwnAgentTurn, a message into the session the computer has open', () => {
  const handedAt = Date.parse('2026-12-06T10:00:00.000Z')
  const args = { userId: USER, sessionId: SESSION, label: 'Claude Code on Studio Mac', handedAt, rowId: ROW, messageId: 'm1' }
  const open = (over: Record<string, unknown> = {}) => ({ status: 'waiting', last_signal: null, last_signal_text: null, error: null, claimed_at: '2026-12-06T10:00:00.000Z', stop_requested_at: null, ...over })
  beforeEach(() => {
    store.dropChatTurnMessage.mockResolvedValue(true)
  })

  it('waits while the message is on its way, and starts over past the deadline', async () => {
    store.loadSession.mockResolvedValue(open())
    store.chatTurnMessageState.mockResolvedValue('pending')
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_FOLLOW_UP_DEADLINE_MS - 1 })).toEqual({ kind: 'working' })
    expect(store.dropChatTurnMessage).not.toHaveBeenCalled()
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_FOLLOW_UP_DEADLINE_MS })).toEqual({ kind: 'start_over' })
  })
  it('goes on there when the computer took it at the last moment', async () => {
    store.loadSession.mockResolvedValue(open())
    store.chatTurnMessageState.mockResolvedValue('pending')
    store.dropChatTurnMessage.mockResolvedValue(false)
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + OWN_AGENT_FOLLOW_UP_DEADLINE_MS })).toEqual({ kind: 'working' })
  })
  it('starts over at once when the computer refused it', async () => {
    store.loadSession.mockResolvedValue(open({ status: 'cancelled', error: 'Your Mac no longer has this local agent', stop_requested_at: '2026-12-06T10:00:01.000Z' }))
    store.chatTurnMessageState.mockResolvedValue('failed')
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + 1000 })).toEqual({ kind: 'start_over' })
  })
  it('never starts over once the agent has the message, or after the person’s stop', async () => {
    store.loadSession.mockResolvedValue(open({ status: 'failed', error: 'Claude Code crashed' }))
    store.chatTurnMessageState.mockResolvedValue('delivered')
    expect(await checkOwnAgentTurn(svc, args, { now: handedAt + 60_000 })).toEqual({ kind: 'ended' })
    store.loadSession.mockResolvedValue(open({ status: 'cancelled', stop_requested_at: '2026-12-06T10:00:01.000Z' }))
    for (const state of ['pending', 'failed']) {
      store.chatTurnMessageState.mockResolvedValue(state)
      expect(await checkOwnAgentTurn(svc, args, { now: handedAt + 60_000 }), state).toEqual({ kind: 'ended' })
    }
    expect(store.dropChatTurnMessage).not.toHaveBeenCalled()
  })
})

describe('runOwnAgentHomeTurn', () => {
  function steps(): OwnAgentTurnSteps & { ids: string[]; waits: Array<{ id: string; if?: string }> } {
    const ids: string[] = []
    const waits: Array<{ id: string; if?: string }> = []
    return {
      ids,
      waits,
      run: async (id, fn) => {
        ids.push(id)
        return fn()
      },
      waitForEvent: async (id, opts) => {
        waits.push({ id, if: opts.if })
        return null
      },
    }
  }
  const handed = { kind: 'handed' as const, sessionId: SESSION, label: 'Claude Code on Studio Mac', job: 'main_messages' as const, handedAt: Date.now(), model: null }

  it('passes a turn that wasn’t handed over straight through', async () => {
    const s = steps()
    expect(await runOwnAgentHomeTurn(s, data(), { id: ROW }, async () => ({ kind: 'ours', reason: 'offline' }), () => svc)).toEqual({ kind: 'ours', reason: 'offline' })
    expect(s.ids).toEqual(['own-agent-start'])
  })
  it('waits on the session’s own end event, then answers', async () => {
    store.loadSession
      .mockResolvedValueOnce({ status: 'running', last_signal: null, last_signal_text: null, error: null, claimed_at: 'x', stop_requested_at: null })
      .mockResolvedValueOnce({ status: 'waiting', last_signal: 'finish', last_signal_text: 'Done', error: null, claimed_at: 'x', stop_requested_at: null })
    const s = steps()
    const out = await runOwnAgentHomeTurn(s, data(), { id: ROW }, async () => handed, () => svc)
    // `handed` carries no engine, as a turn handed before Codex could answer one: it was Claude Code's.
    expect(out).toEqual({ kind: 'answered', sessionId: SESSION, label: handed.label, job: 'main_messages', model: null, engine: 'claude_code' })
    expect(s.ids).toEqual(['own-agent-start', 'own-agent-check-1', 'own-agent-check-2'])
    expect(s.waits).toEqual([{ id: 'own-agent-wait-1', if: `async.data.sessionId == '${SESSION}'` }])
  })
  it('turns an unclaimed session into our models', async () => {
    store.loadSession.mockResolvedValue({ status: 'queued', last_signal: null, last_signal_text: null, error: null, claimed_at: null, stop_requested_at: null })
    store.endQueuedSession.mockResolvedValue(true)
    const s = steps()
    const out = await runOwnAgentHomeTurn(s, data(), { id: ROW }, async () => ({ ...handed, handedAt: Date.now() - OWN_AGENT_TURN_CLAIM_DEADLINE_MS }), () => svc)
    expect(out.kind).toBe('ours')
  })
})

describe('ownAgentHomeTurnResult and ownAgentSend', () => {
  const answered = { kind: 'answered' as const, sessionId: SESSION, label: 'Claude Code on Studio Mac', job: 'main_messages' as const, model: 'opus' }
  const plan = { fromIndex: 3, sessionId: 'eve-1', reports: [] } as never

  it('builds the read result from the finish, marked as Claude Code’s', async () => {
    store.loadSession.mockResolvedValue({ status: 'waiting', last_signal: 'finish', last_signal_text: 'Moved it to Wednesday.', error: null, stop_requested_at: null })
    const out = (await ownAgentHomeTurnResult(svc, data(), plan, { id: ROW }, answered)) as { kind: 'read'; result: { state: { parts: { parts: Array<{ type: string; text?: string }> }; ownAgent: unknown } } }
    expect(out.kind).toBe('read')
    expect(out.result.state.parts.parts.filter((p) => p.type === 'text').map((p) => p.text)).toEqual(['Moved it to Wednesday.'])
    expect(out.result.state.ownAgent).toEqual({ answeredBy: 'claude_code', label: answered.label, sessionId: SESSION, model: 'opus', threadSessionId: 'eve-1' })
    expect(store.requestStop).not.toHaveBeenCalled()
  })

  it('marks a Codex answer as Codex’s', async () => {
    store.loadSession.mockResolvedValue({ status: 'waiting', last_signal: 'finish', last_signal_text: 'Done.', error: null, stop_requested_at: null })
    const out = (await ownAgentHomeTurnResult(svc, data(), plan, { id: ROW }, { ...answered, label: 'Codex on Studio Mac', engine: 'codex' } as never)) as { kind: 'read'; result: { state: { ownAgent: unknown } } }
    expect(out.result.state.ownAgent).toMatchObject({ answeredBy: 'codex', label: 'Codex on Studio Mac' })
  })
  it('stops a session still open at the answer, and says it ran out of time', async () => {
    store.loadSession.mockResolvedValue({ status: 'running', last_signal: null, last_signal_text: null, error: null, stop_requested_at: null })
    const out = (await ownAgentHomeTurnResult(svc, data(), plan, { id: ROW }, answered)) as { result: { state: { parts: { parts: Array<{ text?: string }> } } } }
    expect(out.result.state.parts.parts.map((p) => p.text).join('')).toContain('still working')
    expect(store.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
  })
  it('runs our models with the fall-back reason, and untouched for a job not on Claude Code', async () => {
    const row = { id: ROW } as never
    await ownAgentSend(svc, data(), plan, row, { kind: 'ours', reason: 'Studio Mac isn’t connected, so our models answered' })
    expect(server.sendHomeTurn).toHaveBeenLastCalledWith(svc, expect.anything(), expect.objectContaining({ ownAgentFellBack: 'Studio Mac isn’t connected, so our models answered' }), row)
    await ownAgentSend(svc, data(), plan, row, { kind: 'none' })
    expect(server.sendHomeTurn).toHaveBeenLastCalledWith(svc, expect.anything(), plan, row)
  })
})

describe('settleOwnAgentChatTurn', () => {
  const session = (over: Record<string, unknown> = {}) => ({
    id: SESSION,
    user_id: USER,
    workspace_id: WS,
    device_id: DEVICE,
    status: 'waiting',
    last_signal: 'finish' as const,
    last_signal_text: 'Done',
    error: null,
    idempotency_key: chatTurnSessionKey('main_messages', CONV, ROW),
    requested_model: 'opus',
    created_at: new Date(Date.now() - 5000).toISOString(),
    claimed_at: new Date().toISOString(),
    stop_requested_at: null,
    ...over,
  })

  it('records one free usage row, ends the agent and wakes the turn', async () => {
    const send = vi.fn(async () => undefined)
    await settleOwnAgentChatTurn(svc, session(), { send })
    expect(auth.logUsage).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        feature: 'ai_chat',
        costUsd: 0,
        idempotencyKey: `own-agent-session:${SESSION}:${ROW}`,
        ledger: { jobKey: 'main_messages', engine: 'claude_code', place: 'device', deviceId: DEVICE, payer: 'own_agent' },
      }),
    )
    expect(ownRun.stopOwnAgentSession).toHaveBeenCalledWith(svc, { userId: USER, sessionId: SESSION })
    expect(send).toHaveBeenCalledWith({ name: OWN_AGENT_TURN_SETTLED_EVENT, id: `own-agent-turn-settled:${SESSION}:${ROW}:waiting`, data: { sessionId: SESSION } })
  })
  it('records nothing for a session no computer took, but still wakes the turn', async () => {
    const send = vi.fn(async () => undefined)
    await settleOwnAgentChatTurn(svc, session({ status: 'cancelled', claimed_at: null }), { send })
    expect(auth.logUsage).not.toHaveBeenCalled()
    expect(ownRun.stopOwnAgentSession).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalled()
  })
  it('ignores a session that is not a chat turn’s, or still open', async () => {
    const send = vi.fn(async () => undefined)
    await settleOwnAgentChatTurn(svc, session({ idempotency_key: 'own-agent-run:abc' }), { send })
    await settleOwnAgentChatTurn(svc, session({ status: 'running' }), { send })
    expect(send).not.toHaveBeenCalled()
  })
})

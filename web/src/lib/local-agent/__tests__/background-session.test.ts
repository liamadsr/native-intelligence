/**
 * Background sessions (models-and-jobs phase 5, migration 734): a work run
 * handed to the person's own Claude Code. createBackgroundSession makes the
 * row (no folder, no conversation, mode 'background'); the computer sees it
 * in its pending work and claims it as a background job (grant 'background',
 * no folder), only through a page that hands the worker on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ledger = vi.hoisted(() => ({
  moveTurn: vi.fn(async (_svc: unknown, s: unknown) => s),
  startTurnRow: vi.fn(async () => 'job-1'),
}))
vi.mock('../ledger', async (orig) => ({ ...(await orig<typeof import('../ledger')>()), ...ledger }))
const settle = vi.hoisted(() => ({ settleOwnAgentSession: vi.fn(async () => undefined) }))
vi.mock('@/lib/agent-run/own-agent-run', () => settle)
const chatTurn = vi.hoisted(() => ({ settleOwnAgentChatTurn: vi.fn(async () => undefined) }))
vi.mock('@/lib/chat/own-agent-turn', () => chatTurn)

import { claimSession, pendingFor } from '../device'
import { BACKGROUND_FOLDER_LABEL, CHAT_TURN_QUEUED_TTL_MS, backgroundSessionKey, chatTurnOfKey, chatTurnSessionKey, createBackgroundSession, createChatTurnSession, getSession, isOwnAgentFull } from '../store'
import { DEVICE, USER, WS, seeded, type FakeDb } from './fake-db'
import { BACKGROUND_GRANT } from '@/lib/environments/types'

const RUN = 'c1000000-0000-4000-8000-0000000000c1'

let db: FakeDb
beforeEach(() => {
  db = seeded()
  settle.settleOwnAgentSession.mockClear()
  chatTurn.settleOwnAgentChatTurn.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

const make = (over: Partial<Parameters<typeof createBackgroundSession>[1]> = {}) =>
  createBackgroundSession(db as never, {
    userId: USER, workspaceId: WS, deviceId: DEVICE, worker: 'claude-code', model: 'sonnet', effort: null, agentRunId: RUN,
    request: 'Background job from Native Intelligence. Call get_job_brief first.',
    ...over,
  })

describe('createBackgroundSession', () => {
  it('a queued background job: no folder, no conversation, started by an agent, Claude Code, the run’s key', async () => {
    const { session, created } = await make()
    expect(created).toBe(true)
    const row = db.tables.local_agent_session[0]
    expect(row).toMatchObject({
      mode: 'background', folder_id: null, conversation_id: null, started_by: 'agent', worker: 'claude-code',
      requested_model: 'sonnet', agent_run_id: RUN, status: 'queued', idempotency_key: backgroundSessionKey(RUN),
    })
    // A short queue: a computer that doesn't take it soon lets it expire.
    expect(Date.parse(row.expires_at as string) - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 1000)
    expect(session).toMatchObject({ background: true, folderId: '', folderLabel: BACKGROUND_FOLDER_LABEL })
  })

  it('734’s trigger refusing a third live job is a plain "full" the hand-over can read (S5)', async () => {
    const svc = {
      from: (t: string) => {
        const b = (db.from as (t: string) => Record<string, unknown>)(t)
        if (t !== 'local_agent_session') return b
        b.insert = () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: { code: 'P0001', message: 'OWN_AGENT_FULL: this computer is already running 2 background jobs' } }) }) })
        return b
      },
    }
    const err = await createBackgroundSession(svc as never, {
      userId: USER, workspaceId: WS, deviceId: DEVICE, worker: 'claude-code', model: null, effort: null, agentRunId: RUN, request: 'x',
    }).catch((e: unknown) => e)
    expect(isOwnAgentFull(err)).toBe(true)
    expect(isOwnAgentFull(new Error('other'))).toBe(false)
  })

  it('one per run: a retry gets the same session back', async () => {
    const first = await make()
    const again = await make()
    expect(again).toMatchObject({ created: false })
    expect(again.session.id).toBe(first.session.id)
    expect(db.tables.local_agent_session).toHaveLength(1)
  })

  it('refuses anything but Claude Code, Codex and GitHub Copilot, and ids that aren’t uuids', async () => {
    await expect(make({ worker: 'gemini' as never })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(make({ agentRunId: 'not-a-run' })).rejects.toMatchObject({ code: 'bad_request' })
    expect(db.tables.local_agent_session ?? []).toHaveLength(0)
  })
})

describe('Codex', () => {
  it('a Codex job’s session names the codex worker, and a computer on 0.2.123 or later claims it as a background job', async () => {
    const { session } = await make({ worker: 'codex' })
    expect(db.tables.local_agent_session[0]).toMatchObject({ worker: 'codex', mode: 'background' })
    const claimed = await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })
    expect(claimed).toMatchObject({ background: true, worker: 'codex' })
  })

  it('a computer on an app older than 0.2.123, or of no known version, fails it with the update sentence', async () => {
    for (const version of ['0.2.122', null]) {
      db = seeded()
      db.tables.user_device[0].app_version = version
      const { session } = await make({ worker: 'codex' })
      expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })).toBeNull()
      expect(getSessionRow(session.id)).toMatchObject({ status: 'failed' })
      expect(settle.settleOwnAgentSession).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ id: session.id, status: 'failed', error: 'Update the Native Intelligence app on Liam’s MacBook to use Codex for these jobs.' }),
      )
    }
  })

  it('Claude Code on that older app is unaffected', async () => {
    db.tables.user_device[0].app_version = '0.2.122'
    const { session } = await make()
    expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })).toMatchObject({ worker: 'claude-code' })
  })
})

describe('GitHub Copilot', () => {
  it('a GitHub Copilot job’s session names the copilot worker, and a computer on 0.2.125 or later claims it', async () => {
    db.tables.user_device[0].app_version = '0.2.125'
    const { session } = await make({ worker: 'copilot' })
    expect(db.tables.local_agent_session[0]).toMatchObject({ worker: 'copilot', mode: 'background' })
    expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })).toMatchObject({ background: true, worker: 'copilot' })
  })

  it('a computer on an app older than 0.2.125, or of no known version, fails it with the update sentence', async () => {
    for (const version of ['0.2.124', '0.2.123', null]) {
      db = seeded()
      db.tables.user_device[0].app_version = version
      const { session } = await make({ worker: 'copilot' })
      expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })).toBeNull()
      expect(getSessionRow(session.id)).toMatchObject({ status: 'failed' })
      expect(settle.settleOwnAgentSession).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ id: session.id, status: 'failed', error: 'Update the Native Intelligence app on Liam’s MacBook to use GitHub Copilot for these jobs.' }),
      )
    }
  })
})

const getSessionRow = (id: string) => db.tables.local_agent_session.find((r) => r.id === id)

describe('the computer’s side', () => {
  it('pendingFor hands it on as a background job with no folder', async () => {
    const { session } = await make()
    const out = await pendingFor(db as never, USER, DEVICE)
    expect(out.start).toEqual([expect.objectContaining({ sessionId: session.id, grantId: BACKGROUND_GRANT, mode: 'read', background: true })])
  })

  it('a claim through a page that hands the worker on starts it as a background job', async () => {
    const { session } = await make()
    const claimed = await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true, models: true })
    expect(claimed).toMatchObject({ grantId: BACKGROUND_GRANT, mode: 'read', background: true, worker: 'claude-code' })
  })

  it('an older page (no workers) fails it rather than run our agent in its place', async () => {
    const { session } = await make()
    expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1' })).toBeNull()
    expect(db.tables.local_agent_session[0].status).toBe('failed')
    // Its end reaches the run (settleActionRunStatus → settleOwnAgentSession).
    expect(settle.settleOwnAgentSession).toHaveBeenCalled()
  })

  it('a session’s end settles its run through the background path', async () => {
    const { session } = await make()
    const row = (await getSession(db as never, USER, session.id))!
    expect(row.background).toBe(true)
    // A page that can't hand the model on: failed, and the run hears of it.
    expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true })).toBeNull()
    expect(settle.settleOwnAgentSession).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: session.id, status: 'failed', agent_run_id: RUN }))
  })
})

// ── A main-agent turn answered by the person's own Claude Code ──────────────

const CONV_ID = 'f1000000-0000-4000-8000-0000000000f1'
const TURN = 'e1000000-0000-4000-8000-0000000000e1'
const makeTurn = (over: Partial<Parameters<typeof createChatTurnSession>[1]> = {}) =>
  createChatTurnSession(db as never, {
    userId: USER, workspaceId: WS, deviceId: DEVICE, worker: 'claude-code', model: 'opus', effort: 'high', job: 'main_messages',
    conversationId: CONV_ID, turnId: TURN, request: 'Can you move Tuesday’s call?', personWords: ['Can you move Tuesday’s call?'],
    ...over,
  })

describe('createChatTurnSession', () => {
  it('the turn in its key: no run, no folder, no conversation, the person’s own words, a short queue', async () => {
    const { created } = await makeTurn()
    expect(created).toBe(true)
    const row = db.tables.local_agent_session[0]
    expect(row).toMatchObject({
      mode: 'background', folder_id: null, conversation_id: null, started_by: 'person', worker: 'claude-code',
      requested_model: 'opus', status: 'queued', idempotency_key: chatTurnSessionKey('main_messages', CONV_ID, TURN),
      start_words: ['Can you move Tuesday’s call?'],
    })
    expect(row.agent_run_id ?? null).toBeNull()
    expect(Date.parse(row.expires_at as string) - Date.now()).toBeLessThanOrEqual(CHAT_TURN_QUEUED_TTL_MS + 1000)
    expect(chatTurnOfKey(row.idempotency_key as string)).toEqual({ job: 'main_messages', conversationId: CONV_ID, turnId: TURN })
  })

  it('a scheduled turn is the agent’s own, not the person’s', async () => {
    await makeTurn({ job: 'main_scheduled', personWords: [] })
    expect(db.tables.local_agent_session[0]).toMatchObject({ started_by: 'agent' })
  })

  it('one per turn: a retried step gets the same session back', async () => {
    const first = await makeTurn()
    const again = await makeTurn()
    expect(again).toMatchObject({ created: false })
    expect(again.session.id).toBe(first.session.id)
    expect(db.tables.local_agent_session).toHaveLength(1)
  })

  it('refuses anything but Claude Code and Codex, and ids that aren’t uuids', async () => {
    await expect(makeTurn({ worker: 'gemini' as never })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(makeTurn({ turnId: 'nope' })).rejects.toMatchObject({ code: 'bad_request' })
    expect(db.tables.local_agent_session ?? []).toHaveLength(0)
  })

  it('its end goes to the turn, never to a run', async () => {
    const { session } = await makeTurn()
    expect(await claimSession(db as never, USER, session.id, { deviceId: DEVICE, runId: 'p1', workers: true })).toBeNull()
    expect(chatTurn.settleOwnAgentChatTurn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: session.id, status: 'failed' }))
    expect(settle.settleOwnAgentSession).not.toHaveBeenCalled()
  })
})

describe('chatTurnOfKey', () => {
  it('reads only a well-formed turn key', () => {
    expect(chatTurnOfKey(chatTurnSessionKey('main_scheduled', CONV_ID, TURN))).toEqual({ job: 'main_scheduled', conversationId: CONV_ID, turnId: TURN })
    expect(chatTurnOfKey(backgroundSessionKey(RUN))).toBeNull()
    expect(chatTurnOfKey(`own-agent-turn:x:${CONV_ID}:${TURN}`)).toBeNull()
    expect(chatTurnOfKey(null)).toBeNull()
  })
})

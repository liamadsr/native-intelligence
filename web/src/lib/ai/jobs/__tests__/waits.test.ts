/**
 * Waiting for a computer (waits.ts): a wait is recorded once and started
 * once; it ends exactly one way, however Run now, Cancel, the computer's
 * return and the wait's own end race; a missing table (before migration 732)
 * means no wait is recorded and nothing breaks.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ledger = vi.hoisted(() => ({
  moveTurn: vi.fn(async (_svc: unknown, s: unknown, _move?: unknown) => s),
  startTurnRow: vi.fn(async () => 'job-1'),
  turnStatus: vi.fn(async (): Promise<string | null> => 'queued'),
}))
vi.mock('@/lib/local-agent/ledger', async (orig) => ({ ...(await orig<typeof import('@/lib/local-agent/ledger')>()), ...ledger }))

import { createSession, endQueuedSession } from '@/lib/local-agent/store'
import { CONV, DEVICE, FOLDER, OTHER, USER, WS, seeded, type FakeDb } from '@/lib/local-agent/__tests__/fake-db'
import { WAIT_RESOLVED_EVENT, WAIT_STARTED_EVENT, cancelWait, checkWaitNow, finishWait, listWaitingJobs, runWaitNow, startJobWait, waitEndFor, waitOverReason } from '../waits'

const HOUR = 3600_000
const FALLBACK = { projectId: 'p-1', project: 'Website', environmentId: 'e-1', environment: 'Cloud box', repo: 'example-org/site', networkAccess: 'trusted' as const }

async function queuedOffline(): Promise<{ db: FakeDb; sessionId: string }> {
  const db = seeded()
  db.tables.user_device[0].last_seen_at = new Date(Date.now() - 2 * HOUR).toISOString()
  // A made-up computer name (the shared fake-db seeds an older one).
  db.tables.user_device[0].name = 'Studio Box'
  const out = await createSession(db as never, { userId: USER, workspaceId: WS, folderId: FOLDER, conversationId: CONV, request: 'Fix the footer links', mode: 'edit', startedBy: 'agent' })
  return { db, sessionId: out.session.id }
}

async function withWait(then: 'fallback' | 'skip' = 'skip') {
  const { db, sessionId } = await queuedOffline()
  const send = vi.fn(async () => undefined)
  const waitId = await startJobWait(
    db as never,
    { userId: USER, workspaceId: WS, jobKey: 'computer_coding', deviceId: DEVICE, subjectKind: 'local_agent_session', subjectId: sessionId, label: 'Fix the footer links', waitMinutes: 60, then },
    { send },
  )
  return { db, sessionId, waitId: waitId!, send }
}

const wait = (db: FakeDb) => db.tables.ai_job_wait[0]
const sessionRow = (db: FakeDb) => db.tables.local_agent_session[0]

beforeEach(() => {
  for (const f of Object.values(ledger)) f.mockClear()
})

describe('startJobWait', () => {
  it('records the wait and starts its run once; a second start for the same job returns the wait already there (C5)', async () => {
    const { db, sessionId, waitId, send } = await withWait()
    expect(waitId).toBeTruthy()
    expect(wait(db)).toMatchObject({ status: 'waiting', subject_id: sessionId, then_action: 'skip', device_id: DEVICE })
    expect(Date.parse(wait(db).expires_at as string) - Date.parse(wait(db).started_at as string)).toBe(HOUR)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: WAIT_STARTED_EVENT, id: `ai-job-wait:${waitId}` }))
    const again = await startJobWait(
      db as never,
      { userId: USER, workspaceId: WS, jobKey: 'computer_coding', deviceId: DEVICE, subjectKind: 'local_agent_session', subjectId: sessionId, label: 'x', waitMinutes: 60, then: 'skip' },
      { send },
    )
    expect(again).toBe(waitId)
    expect(db.tables.ai_job_wait).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('before migration 732 (no table) records nothing and never throws', async () => {
    const { db, sessionId } = await queuedOffline()
    const svc = { from: (t: string) => (t === 'ai_job_wait' ? missingTable() : (db.from as (t: string) => unknown)(t)) }
    const send = vi.fn()
    const out = await startJobWait(
      svc as never,
      { userId: USER, workspaceId: WS, jobKey: 'computer_coding', deviceId: DEVICE, subjectKind: 'local_agent_session', subjectId: sessionId, label: 'x', waitMinutes: 60, then: 'skip' },
      { send },
    )
    expect(out).toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(await listWaitingJobs(svc as never, USER)).toEqual([])
  })
})

function missingTable() {
  const err = { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } }
  const chain: Record<string, unknown> = {}
  for (const m of ['insert', 'update', 'select', 'eq', 'order', 'limit', 'in']) chain[m] = () => chain
  chain.maybeSingle = async () => err
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve(err).then(res)
  return chain
}

describe('endQueuedSession', () => {
  it('ends a queued job once, saying why in its chat; a job a computer took is left alone', async () => {
    const { db, sessionId } = await queuedOffline()
    const ended = await endQueuedSession(db as never, { userId: USER, sessionId, status: 'expired', reason: 'why' })
    expect(ended).toMatchObject({ id: sessionId, status: 'expired' })
    expect(ledger.moveTurn).toHaveBeenCalledWith(db, expect.anything(), { type: 'fail', message: 'why' })
    expect(await endQueuedSession(db as never, { userId: USER, sessionId, status: 'expired', reason: 'why' })).toBeNull()
    expect(await endQueuedSession(db as never, { userId: OTHER, sessionId, status: 'expired', reason: 'why' })).toBeNull()
  })
})

describe('the Inngest run’s steps', () => {
  it('check-now: a computer online now takes the job, so the wait is over', async () => {
    const { db, waitId } = await withWait()
    expect(await checkWaitNow(db as never, waitId)).toBe('open')
    db.tables.user_device[0].last_seen_at = new Date().toISOString()
    expect(await checkWaitNow(db as never, waitId)).toBe('done')
    expect(wait(db).status).toBe('ran')
  })

  it('the computer came back: ran, and the job stays queued for it', async () => {
    const { db, waitId } = await withWait()
    expect(await finishWait(db as never, waitId, true)).toBe('ran')
    expect(sessionRow(db).status).toBe('queued')
  })

  it('the wait ran out: skipped, the job ends with the reason in its chat', async () => {
    const { db, waitId } = await withWait('skip')
    expect(await finishWait(db as never, waitId, false)).toBe('skipped')
    expect(sessionRow(db)).toMatchObject({ status: 'expired', error: "your computer didn't connect within 1 hour, so this run was skipped" })
    // Run twice (an Inngest retry): the same answer, nothing more.
    expect(await finishWait(db as never, waitId, false)).toBe('skipped')
    expect(ledger.moveTurn).toHaveBeenCalledTimes(1)
  })

  it('coding’s fall back is offered, never run, when the wait runs out', async () => {
    const { db, waitId } = await withWait('fallback')
    expect(await finishWait(db as never, waitId, false)).toBe('skipped')
    expect(wait(db).reason).toBe('needs_yes')
    expect(sessionRow(db).error).toMatch(/It can run in the cloud instead/)
  })

  it('the computer took the job between the read and the write: it runs after all', async () => {
    const { db, waitId } = await withWait()
    db.interleave(
      (q) => q.table === 'local_agent_session' && q.op === 'update',
      async () => {
        sessionRow(db).status = 'starting'
      },
    )
    expect(await finishWait(db as never, waitId, false)).toBe('ran')
    expect(wait(db).status).toBe('ran')
    expect(sessionRow(db).status).toBe('starting')
  })

  it('at the wait’s end the computer is back after all (its wake-up was missed): it takes the job, not the rule (C3)', async () => {
    const { db, waitId } = await withWait('skip')
    db.tables.user_device[0].last_seen_at = new Date().toISOString()
    expect(await finishWait(db as never, waitId, false)).toBe('ran')
    expect(wait(db)).toMatchObject({ status: 'ran', reason: 'computer_online' })
    expect(sessionRow(db).status).toBe('queued')
  })

  it('a job stopped before the computer took it is labelled cancelled, never ran (C4)', async () => {
    const { db, waitId } = await withWait()
    sessionRow(db).status = 'cancelled'
    expect(await checkWaitNow(db as never, waitId)).toBe('done')
    expect(wait(db)).toMatchObject({ status: 'cancelled', reason: 'job_cancelled' })
    expect(waitEndFor('expired')).toEqual({ status: 'cancelled', reason: 'job_ended' })
    expect(waitEndFor('failed')).toEqual({ status: 'cancelled', reason: 'job_ended' })
    expect(waitEndFor(null)).toEqual({ status: 'cancelled', reason: 'job_gone' })
    expect(waitEndFor('running')).toEqual({ status: 'ran', reason: null })
    expect(waitEndFor('starting')).toEqual({ status: 'ran', reason: null })
  })

  it('records the engine the job was set to (C13)', async () => {
    const { db, sessionId } = await queuedOffline()
    await startJobWait(
      db as never,
      { userId: USER, workspaceId: WS, jobKey: 'computer_coding', deviceId: DEVICE, subjectKind: 'local_agent_session', subjectId: sessionId, label: 'x', waitMinutes: 60, then: 'skip', engine: 'codex' },
      { send: vi.fn(async () => undefined) },
    )
    expect(wait(db).engine).toBe('codex')
  })

  it('says how long it waited', () => {
    expect(waitOverReason({ job_key: 'computer_coding', then_action: 'skip', started_at: '2026-12-01T10:00:00Z', expires_at: '2026-12-01T10:15:00Z' })).toBe(
      "your computer didn't connect within 15 minutes, so this run was skipped",
    )
  })
})

describe('Cancel', () => {
  it('ends the wait and its job; a double click is a 409; someone else’s wait is a 404', async () => {
    const { db, waitId } = await withWait()
    const send = vi.fn(async () => undefined)
    expect(await cancelWait(db as never, { userId: OTHER, waitId }, { send })).toMatchObject({ ok: false, status: 404 })
    expect(await cancelWait(db as never, { userId: USER, waitId }, { send })).toMatchObject({ ok: true })
    expect(wait(db).status).toBe('cancelled')
    expect(sessionRow(db).status).toBe('cancelled')
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: WAIT_RESOLVED_EVENT, data: { waitId } }))
    expect(await cancelWait(db as never, { userId: USER, waitId }, { send })).toMatchObject({ ok: false, status: 409, code: 'NOT_WAITING' })
  })

  it('a computer that takes the job at that moment keeps it', async () => {
    const { db, waitId } = await withWait()
    db.interleave(
      (q) => q.table === 'local_agent_session' && q.op === 'update',
      async () => {
        sessionRow(db).status = 'running'
      },
    )
    expect(await cancelWait(db as never, { userId: USER, waitId }, { send: vi.fn() })).toMatchObject({ ok: false, status: 409, code: 'COMPUTER_TOOK_IT' })
    expect(wait(db).status).toBe('ran')
    expect(sessionRow(db).status).toBe('running')
  })
})

describe('Run now on our models', () => {
  it('starts one cloud run, recording where it fell back from', async () => {
    const { db, waitId } = await withWait()
    const startRun = vi.fn(async () => ({ status: 'started', agent_run_id: 'run-1' }))
    const out = await runWaitNow(db as never, { userId: USER, waitId }, { send: vi.fn(), fallbackFor: async () => FALLBACK, startRun })
    expect(out).toMatchObject({ ok: true, agentRunId: 'run-1' })
    expect(startRun).toHaveBeenCalledWith(db, { userId: USER, workspaceId: WS }, expect.objectContaining({ projectId: 'p-1', environmentId: 'e-1', waitId, fellBackFrom: 'ours', request: 'Fix the footer links' }))
    expect(wait(db).status).toBe('fell_back')
    expect(sessionRow(db).status).toBe('cancelled')
    // A double click: nothing more starts.
    expect(await runWaitNow(db as never, { userId: USER, waitId }, { send: vi.fn(), fallbackFor: async () => FALLBACK, startRun })).toMatchObject({ ok: false, code: 'NOT_WAITING' })
    expect(startRun).toHaveBeenCalledTimes(1)
  })

  it('with no cloud environment linked: a 409, nothing changed', async () => {
    const { db, waitId } = await withWait()
    const startRun = vi.fn()
    expect(await runWaitNow(db as never, { userId: USER, waitId }, { fallbackFor: async () => null, startRun })).toMatchObject({ ok: false, status: 409, code: 'NO_FALLBACK' })
    expect(wait(db).status).toBe('waiting')
    expect(sessionRow(db).status).toBe('queued')
    expect(startRun).not.toHaveBeenCalled()
  })

  it('a computer that takes the job at that moment keeps it, and no cloud run starts', async () => {
    const { db, waitId } = await withWait()
    db.interleave(
      (q) => q.table === 'local_agent_session' && q.op === 'update',
      async () => {
        sessionRow(db).status = 'starting'
      },
    )
    const startRun = vi.fn()
    expect(await runWaitNow(db as never, { userId: USER, waitId }, { send: vi.fn(), fallbackFor: async () => FALLBACK, startRun })).toMatchObject({ code: 'COMPUTER_TOOK_IT' })
    expect(wait(db).status).toBe('ran')
    expect(startRun).not.toHaveBeenCalled()
  })

  it('Run now and the wait running out at once: one wins', async () => {
    const { db, waitId } = await withWait()
    const startRun = vi.fn(async () => ({ status: 'started', agent_run_id: 'run-1' }))
    const [a, b] = await Promise.all([
      runWaitNow(db as never, { userId: USER, waitId }, { send: vi.fn(), fallbackFor: async () => FALLBACK, startRun }),
      finishWait(db as never, waitId, false),
    ])
    const ranNow = a.ok === true
    expect(ranNow ? b : 'skipped').toBe(ranNow ? 'fell_back' : 'skipped')
    expect(startRun).toHaveBeenCalledTimes(ranNow ? 1 : 0)
    expect(ledger.moveTurn).toHaveBeenCalledTimes(1)
  })
})

describe('the Activity tab’s list', () => {
  it('lists what waits, with its computer; settles one a computer took', async () => {
    const { db, waitId } = await withWait('fallback')
    const items = await listWaitingJobs(db as never, USER, { fallbackFor: async () => FALLBACK })
    expect(items).toEqual([
      expect.objectContaining({ id: waitId, jobKey: 'computer_coding', jobLabel: expect.any(String), label: 'Fix the footer links', deviceName: 'Studio Box', then: 'fallback', canRunNow: true }),
    ])
    expect(await listWaitingJobs(db as never, OTHER, { fallbackFor: async () => FALLBACK })).toEqual([])
    sessionRow(db).status = 'running'
    expect(await listWaitingJobs(db as never, USER, { fallbackFor: async () => FALLBACK })).toEqual([])
    expect(wait(db).status).toBe('ran')
  })
})

describe('a person’s start, offline (computer-rule.ts)', () => {
  it('nothing saved: today’s 6-hour wait, now listed; a saved skip ends it at once; only a saved wait changes the queue life', async () => {
    const { applyPersonOffline, decideForComputer, queuedTtlFor, waitingWords } = await import('@/lib/local-agent/computer-rule')
    const { db } = await queuedOffline()
    const send = vi.fn(async () => undefined)
    const none = await decideForComputer(db as never, { userId: USER, origin: 'person', reason: 'offline' }, { savedRule: async () => null })
    expect(queuedTtlFor(none)).toBeUndefined()
    const session = { id: sessionRow(db).id as string, deviceId: DEVICE } as never
    expect(await applyPersonOffline(db as never, { userId: USER, workspaceId: WS, session, request: 'Fix the footer links', decision: none }, { send })).toMatchObject({ kind: 'waiting', waitMinutes: 360, then: 'skip' })
    expect(waitingWords({ waitMinutes: 360, then: 'skip' })).toBe('waits up to 6 hours for it to come online, then expires')
    expect(wait(db)).toMatchObject({ status: 'waiting', then_action: 'skip' })

    const other = await queuedOffline()
    const skip = await decideForComputer(other.db as never, { userId: USER, origin: 'person', reason: 'offline' }, { savedRule: async () => ({ ifUnavailable: 'skip', waitMinutes: null, waitThen: null }) })
    const out = await applyPersonOffline(other.db as never, { userId: USER, workspaceId: WS, session: { id: other.sessionId, deviceId: DEVICE } as never, request: 'x', decision: skip })
    expect(out.kind).toBe('skipped')
    expect(sessionRow(other.db).status).toBe('expired')
    expect(other.db.tables.ai_job_wait ?? []).toHaveLength(0)

    const saved = await decideForComputer(db as never, { userId: USER, origin: 'person', reason: 'offline' }, { savedRule: async () => ({ ifUnavailable: 'wait', waitMinutes: 15, waitThen: 'fallback' }) })
    expect(queuedTtlFor(saved)).toBe(20 * 60_000)
  })
})

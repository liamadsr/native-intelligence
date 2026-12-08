import { describe, it, expect } from 'vitest'
import { fakeDb, type Row } from './fake-db'
import {
  answerLocalCall,
  awaitLocalCall,
  claimLocalCall,
  deviceReady,
  enqueueLocalCall,
  outcomeReason,
  pendingLocalCallIds,
  pendingLocalCalls,
  readDeviceModel,
  readLocalComputers,
  sweepLocalCalls,
  heldDuringMeeting,
  jobHeldByMeeting,
  localCallPriority,
  meetingHoldOn,
  MEETING_START_HOLD_MS,
  BUSY_REASON,
  MEETING_BUSY_REASON,
  LOCAL_CALL_KEEP_MS,
  LOCAL_CALL_PICKUP_MS,
  LOCAL_CALL_QUEUE_MS,
  MEETING_HOLD_MS,
} from '../local-model-calls'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A server job's model call through the queue (733's local_model_call):
 * written pending, claimed once by the person's own computer, answered once,
 * read once and cleared; and the time-outs that keep a job from hanging.
 * Made-up people and computers.
 */
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'

const MODELS = {
  canRunLocal: true,
  servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }],
  chosen: { server: 'ollama', model: 'qwen3:32b' },
}
function device(over: Row = {}): Row {
  return { user_id: ANA, id: ANA_MAC, name: 'Ana’s Studio', last_seen_at: new Date().toISOString(), local_models: MODELS, capabilities: ['localModels', 'localModelCalls'], ...over }
}
function db(dev: Row = device()) {
  const d = fakeDb({ user_device: [dev, { user_id: BEN, id: BEN_PC, name: 'Ben’s PC', last_seen_at: new Date().toISOString(), local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] }] })
  return { d, svc: d as unknown as SupabaseClient }
}
const REQUEST = { messages: [{ role: 'user', content: 'What is due?' }] }
const enqueue = (svc: SupabaseClient, now?: number) =>
  enqueueLocalCall(svc, { userId: ANA, deviceId: ANA_MAC, jobKey: 'dreamer', subject: { kind: 'utility' }, request: REQUEST, modelLabel: 'qwen3:32b' }, now)
const noSleep = async () => {}

describe('readDeviceModel', () => {
  it('ready: online, an app that answers model calls, a model picked', async () => {
    const { svc } = db()
    const m = await readDeviceModel(svc, ANA, ANA_MAC)
    expect(m).toMatchObject({ name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b' })
    expect(deviceReady(m)).toBe(true)
  })

  it('not ready: an older app (no localModelCalls), no model picked, offline; another person’s computer is nothing', async () => {
    expect(deviceReady(await readDeviceModel(db(device({ capabilities: ['localModels'] })).svc, ANA, ANA_MAC))).toBe(false)
    expect(deviceReady(await readDeviceModel(db(device({ local_models: { ...MODELS, chosen: { server: null, model: null } } })).svc, ANA, ANA_MAC))).toBe(false)
    const offline = await readDeviceModel(db(device({ last_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() })).svc, ANA, ANA_MAC)
    expect(offline?.online).toBe(false)
    expect(deviceReady(offline)).toBe(false)
    expect(await readDeviceModel(db().svc, ANA, BEN_PC)).toBeNull()
    // A computer the person removed is gone, as readLocalComputers has it.
    expect(await readDeviceModel(db(device({ removed_at: new Date().toISOString() })).svc, ANA, ANA_MAC)).toBeNull()
  })

  it('a model picked on another machine on the network is not one a job may call (S1)', async () => {
    const LAN = 'http://192.168.1.20:11434'
    const lan = (onThisComputer?: boolean) => ({
      canRunLocal: true,
      servers: [{ id: LAN, kind: 'ollama', url: LAN, running: true, models: ['qwen3:32b'], addedByYou: true, ...(onThisComputer === undefined ? {} : { onThisComputer }) }],
      chosen: { server: LAN, model: 'qwen3:32b' },
    })
    const m = await readDeviceModel(db(device({ local_models: lan() })).svc, ANA, ANA_MAC)
    expect(m).toMatchObject({ capable: false, modelLabel: null, networkServer: true })
    expect(deviceReady(m)).toBe(false)
    expect(await readLocalComputers(db(device({ local_models: lan(false) })).svc, ANA)).toEqual([])
    // An added server the computer says is on itself (a loopback name) is.
    expect(deviceReady(await readDeviceModel(db(device({ local_models: lan(true) })).svc, ANA, ANA_MAC))).toBe(true)
    expect(await readLocalComputers(db(device({ local_models: lan(true) })).svc, ANA)).toHaveLength(1)
  })
})

describe('one per job: the job’s own model on a computer', () => {
  const PER_JOB = ['localModels', 'localModelCalls', 'localModelPerJob']
  const found = (allowed: boolean, extra: Row = {}) => ({
    canRunLocal: true,
    servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: false, models: [], installed: true, diskModels: ['qwen3:1.7b'], allowed, contextWindows: { 'qwen3:1.7b': 40960 }, ...extra }],
    chosen: { server: null, model: null },
  })

  it('ready with no model picked on the computer: a server it allowed has the model (here installed, started for the call)', async () => {
    const m = await readDeviceModel(db(device({ capabilities: PER_JOB, local_models: found(true) })).svc, ANA, ANA_MAC, Date.now(), 'qwen3:1.7b')
    expect(m).toMatchObject({ capable: true, modelLabel: 'qwen3:1.7b', perJob: true, contextWindow: 40960, modelProblem: null })
    expect(deviceReady(m)).toBe(true)
    expect(await readLocalComputers(db(device({ capabilities: PER_JOB, local_models: found(true) })).svc, ANA)).toMatchObject([{ deviceId: ANA_MAC, modelLabel: '', perJob: true }])
  })

  it('not ready, with the plain sentence: no yes for its server, the model gone, a window too small, an older app', async () => {
    const read = (caps: string[], models: unknown, model = 'qwen3:1.7b') => readDeviceModel(db(device({ capabilities: caps, local_models: models })).svc, ANA, ANA_MAC, Date.now(), model)
    expect((await read(PER_JOB, found(false)))?.modelProblem).toBe('Ollama on Ana’s Studio doesn’t have your yes for jobs any more. Allow it again, or pick another model.')
    expect((await read(PER_JOB, found(true), 'gone:7b'))?.modelProblem).toBe('gone:7b isn’t on Ana’s Studio any more. Pick another model for this job.')
    expect((await read(PER_JOB, found(true, { contextWindows: { 'qwen3:1.7b': 4096 } })))?.modelProblem).toMatch(/4,096 tokens/)
    const old = await read(['localModels', 'localModelCalls'], { ...MODELS })
    expect(old).toMatchObject({ capable: false, perJob: false })
    expect(old?.modelProblem).toBe('Update the Native Intelligence app on Ana’s Studio to run qwen3:1.7b for this job.')
    // A server not on the computer itself never takes a job's model (S1), allowed or not.
    const LAN = 'http://192.168.1.20:11434'
    const lan = { canRunLocal: true, servers: [{ id: LAN, kind: 'ollama', url: LAN, running: true, models: ['qwen3:1.7b'], addedByYou: true, allowed: true }], chosen: null }
    expect(deviceReady(await read(PER_JOB, lan))).toBe(false)
    // No computer has the job's model picked for it: the computer's own pick, unchanged, for a job with none.
    expect(await readLocalComputers(db(device({ capabilities: PER_JOB, local_models: found(false) })).svc, ANA)).toEqual([])
  })
})

describe('one per job: a person whose app had a model chosen before (no yes for jobs on its server)', () => {
  const PER_JOB = ['localModels', 'localModelCalls', 'localModelPerJob']
  // The app reports the server's own yes only: the chosen model alone doesn't make it allowed.
  const chosenOnly = {
    canRunLocal: true,
    servers: [
      { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'qwen3:1.7b'], allowed: false },
      { id: 'lmstudio', kind: 'lmstudio', url: 'http://127.0.0.1:1234', running: true, models: ['qwen3:32b'], allowed: false },
    ],
    chosen: { server: 'lmstudio', model: 'qwen3:32b' },
  }
  const read = (model: string) => readDeviceModel(db(device({ capabilities: PER_JOB, local_models: chosenOnly })).svc, ANA, ANA_MAC, Date.now(), model)

  it('the chosen model stays usable (on its own server); the server’s other models need the yes', async () => {
    expect(deviceReady(await read('qwen3:32b'))).toBe(true)
    expect((await read('qwen3:1.7b'))?.modelProblem).toBe('Ollama on Ana’s Studio doesn’t have your yes for jobs any more. Allow it again, or pick another model.')
    const [computer] = await readLocalComputers(db(device({ capabilities: PER_JOB, local_models: chosenOnly })).svc, ANA)
    // The same name on Ollama first: the chosen one is LM Studio's (where the app sends it), allowed.
    expect(computer.models?.find((m) => m.model === 'qwen3:32b')).toMatchObject({ server: 'lmstudio', allowed: true })
    expect(computer.models?.find((m) => m.model === 'qwen3:1.7b')).toMatchObject({ server: 'ollama', allowed: false })
  })
})

describe('readLocalComputers (the settings page’s picker)', () => {
  it('only the person’s own computers that answer model calls with a model picked; offline ones too', async () => {
    const { svc } = db(device({ last_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() }))
    expect(await readLocalComputers(svc, ANA)).toEqual([{ deviceId: ANA_MAC, name: 'Ana’s Studio', modelLabel: 'qwen3:32b', online: false }])
    expect(await readLocalComputers(db(device({ capabilities: ['localModels'] })).svc, ANA)).toEqual([])
    expect(await readLocalComputers(db(device({ local_models: { ...MODELS, chosen: { server: null, model: null } } })).svc, ANA)).toEqual([])
    expect(await readLocalComputers(db(device({ removed_at: new Date().toISOString() })).svc, ANA)).toEqual([])
  })

  it('never throws: none when the reads fail', async () => {
    const broken = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    expect(await readLocalComputers(broken, ANA)).toEqual([])
  })
})

describe('the queue', () => {
  it('pending → claimed once by its own computer → answered once → read once and cleared', async () => {
    const { d, svc } = db()
    const id = await enqueue(svc)
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC)).toEqual([id])
    // Ben's computer sees none of Ana's calls and can't claim them.
    expect(await pendingLocalCallIds(svc, BEN, BEN_PC)).toEqual([])
    expect(await claimLocalCall(svc, BEN, BEN_PC, id)).toBeNull()
    expect(await claimLocalCall(svc, ANA, ANA_MAC, id)).toEqual({ request: REQUEST, modelLabel: 'qwen3:32b' })
    // A second claim finds nothing.
    expect(await claimLocalCall(svc, ANA, ANA_MAC, id)).toBeNull()
    const reply = { choices: [{ message: { content: 'Two things.' } }], usage: { prompt_tokens: 9, completion_tokens: 3 } }
    expect(await answerLocalCall(svc, ANA, ANA_MAC, id, { reply })).toBe(true)
    // A double post finds nothing.
    expect(await answerLocalCall(svc, ANA, ANA_MAC, id, { reply })).toBe(false)
    const row = d.tables.local_model_call.find((r) => r.id === id)!
    expect(row).toMatchObject({ status: 'answered', input_tokens: 9, output_tokens: 3 })
    // The request leaves the row with the answer (S7).
    expect(row.request).toBeNull()
    const out = await awaitLocalCall(svc, id, { sleep: noSleep })
    expect(out).toEqual({ kind: 'answered', reply })
    // The person's data is gone from the row once read.
    expect(row.request).toBeNull()
    expect(row.reply).toBeNull()
  })

  it('a computer’s token counts are clamped before they are stored (S8)', async () => {
    const { d, svc } = db()
    const id = await enqueue(svc)
    await claimLocalCall(svc, ANA, ANA_MAC, id)
    expect(await answerLocalCall(svc, ANA, ANA_MAC, id, { reply: { choices: [], usage: { prompt_tokens: 9e15, completion_tokens: 5e12 } } })).toBe(true)
    expect(d.tables.local_model_call[0]).toMatchObject({ input_tokens: 4 * 1024 * 1024, output_tokens: 1024 * 1024 })
  })

  it('a failure the computer reports reaches the job as its sentence, and clears the request', async () => {
    const { d, svc } = db()
    const id = await enqueue(svc)
    await claimLocalCall(svc, ANA, ANA_MAC, id)
    expect(await answerLocalCall(svc, ANA, ANA_MAC, id, { reason: 'The model isn’t loaded.' })).toBe(true)
    expect(d.tables.local_model_call[0].request).toBeNull()
    expect(await awaitLocalCall(svc, id, { sleep: noSleep })).toEqual({ kind: 'failed', reason: 'The model isn’t loaded.' })
  })
})

describe('the sweep (S7: the agent-run reaper’s cron)', () => {
  it('clears what nobody read, expires what was left open, deletes what is a day old, and leaves a live call alone', async () => {
    const { d, svc } = db()
    const now = Date.now()
    // An answer nobody read (the route was cut off), past its end.
    const unread = await enqueue(svc, now - 10 * 60_000)
    await claimLocalCall(svc, ANA, ANA_MAC, unread, now - 10 * 60_000)
    await answerLocalCall(svc, ANA, ANA_MAC, unread, { reply: { choices: [] } }, now - 9 * 60_000)
    // A call left claimed past its end.
    const open = await enqueue(svc, now - 10 * 60_000)
    await claimLocalCall(svc, ANA, ANA_MAC, open, now - 10 * 60_000)
    // A day-old row.
    const old = await enqueue(svc, now - LOCAL_CALL_KEEP_MS - 60_000)
    // A live call.
    const live = await enqueue(svc, now)
    const out = await sweepLocalCalls(svc, now)
    expect(out.ok).toBe(true)
    const row = (id: string) => d.tables.local_model_call.find((r) => r.id === id)
    expect(row(unread)).toMatchObject({ status: 'answered', request: null, reply: null })
    expect(row(open)).toMatchObject({ status: 'expired', request: null, reply: null })
    expect(row(old)).toBeUndefined()
    expect(row(live)).toMatchObject({ status: 'pending', request: REQUEST })
  })

  it('never throws; a table not there yet sweeps nothing', async () => {
    const svc = { from: () => ({ update: () => ({ in: () => ({ lt: () => ({ select: async () => ({ data: null, error: { code: '42P01', message: 'relation does not exist' } }) }) }) }) }) }
    expect(await sweepLocalCalls(svc as never)).toEqual({ expired: 0, cleared: 0, ok: true })
    const broken = { from: () => { throw new Error('down') } }
    expect((await sweepLocalCalls(broken as never)).ok).toBe(false)
  })
})

describe('awaitLocalCall time-outs (never hangs)', () => {
  it('nobody picks it up: expired, not_picked_up, and a late claim finds nothing', async () => {
    const { svc } = db()
    const t0 = Date.now()
    const id = await enqueue(svc, t0)
    let t = t0
    const out = await awaitLocalCall(svc, id, { now: () => t, sleep: async (ms) => void (t += ms), pickupMs: 2_000 })
    expect(out).toEqual({ kind: 'not_picked_up' })
    expect(await claimLocalCall(svc, ANA, ANA_MAC, id)).toBeNull()
    expect(outcomeReason(out as { kind: 'not_picked_up' }, 'Ana’s Studio')).toMatch(/Ana’s Studio didn’t pick up/)
  })

  it('picked up but never answered: timed out, and a late answer finds nothing', async () => {
    const { svc } = db()
    const t0 = Date.now()
    const id = await enqueue(svc, t0)
    await claimLocalCall(svc, ANA, ANA_MAC, id, t0)
    let t = t0
    const out = await awaitLocalCall(svc, id, { now: () => t, sleep: async (ms) => void (t += ms), answerMs: 3_000 })
    expect(out).toEqual({ kind: 'timed_out', lost: false })
    expect(await answerLocalCall(svc, ANA, ANA_MAC, id, { reply: { choices: [] } })).toBe(false)
  })

  it('the computer stops checking in mid-call: given up at once (lost)', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const id = await enqueue(svc, t0)
    await claimLocalCall(svc, ANA, ANA_MAC, id, t0)
    d.tables.user_device[0].last_seen_at = new Date(t0 - 10 * 60_000).toISOString()
    let t = t0
    const out = await awaitLocalCall(svc, id, { now: () => t, sleep: async (ms) => void (t += ms) })
    expect(out).toEqual({ kind: 'timed_out', lost: true })
    expect(t - t0).toBeLessThan(30_000)
  })

  it('the job hangs up: the call is expired and nothing waits', async () => {
    const { d, svc } = db()
    const id = await enqueue(svc)
    const ac = new AbortController()
    ac.abort()
    expect(await awaitLocalCall(svc, id, { signal: ac.signal, sleep: noSleep })).toEqual({ kind: 'aborted' })
    expect(d.tables.local_model_call[0]).toMatchObject({ status: 'expired', request: null })
  })

  it('the caller’s deadline passes (C7): the queued call is expired, well before its own time-outs', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const id = await enqueue(svc, t0)
    let t = t0
    const out = await awaitLocalCall(svc, id, { now: () => t, sleep: async (ms) => void (t += ms), until: t0 + 5_000 })
    expect(out).toEqual({ kind: 'aborted' })
    expect(t - t0).toBeLessThan(10_000)
    expect(d.tables.local_model_call[0]).toMatchObject({ status: 'expired', request: null })
    expect(await claimLocalCall(svc, ANA, ANA_MAC, id)).toBeNull()
  })
})

// ── 2026-12-07: a meeting's calls first, background held while it records, a queued call is not "not picked up" ──

const enqueueJob = (svc: SupabaseClient, jobKey: string, now: number) =>
  enqueueLocalCall(svc, { userId: ANA, deviceId: ANA_MAC, jobKey, subject: { kind: 'utility' }, request: REQUEST, modelLabel: 'qwen3:32b' }, now)
const CAPTURE = 'ca000000-0000-4000-8000-0000000000c1'
const WS = 'ws000000-0000-4000-8000-0000000000a1'
/** Ana's Meetings job set to her Studio's model (ai_job_setting, 729). */
const meetingsHere = { user_id: ANA, job_key: 'meetings', engine: 'local', model: null, effort: null, device_id: ANA_MAC, if_unavailable: null, wait_minutes: null, wait_then: null, updated_at: null }

describe('the order a computer takes its calls in', () => {
  it('a meeting’s calls, then the ones a person waits on, then the rest by urgency; oldest first within each', () => {
    expect(localCallPriority('meetings')).toBe(0)
    expect(localCallPriority('main_messages')).toBe(1)
    expect(localCallPriority('main_scheduled')).toBe(2)
    expect(localCallPriority('helpers')).toBe(2)
    expect(localCallPriority('drafts')).toBe(2)
    expect(localCallPriority('dreamer')).toBe(3)
    expect(localCallPriority('memory')).toBe(3)
    expect(localCallPriority('not_a_job')).toBe(2)
    // A recording's own title and notes follow the meeting's pass: never held by it.
    expect(['meetings', 'main_messages', 'recording_notes'].map(heldDuringMeeting)).toEqual([false, false, false])
    expect(['main_scheduled', 'drafts', 'helpers', 'briefings', 'dreamer', 'memory'].every(heldDuringMeeting)).toBe(true)
  })

  it('the pending list is in that order; a meeting’s newest call goes to the front, and its background calls wait', async () => {
    const { svc } = db()
    const t0 = Date.now()
    const dreamer = await enqueueJob(svc, 'dreamer', t0 - 6_000)
    const drafts = await enqueueJob(svc, 'drafts', t0 - 5_000)
    const helpers = await enqueueJob(svc, 'helpers', t0 - 4_000)
    await enqueueJob(svc, 'dreamer', t0 - 3_000)
    const mine = await enqueueJob(svc, 'main_messages', t0 - 2_000)
    // Only four are listed: the Dreamer's newer call waits for a later list.
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, t0)).toEqual([mine, drafts, helpers, dreamer])
    // Each says whether a meeting or a person waits on it: a computer answering two at once keeps a slot for those.
    expect(await pendingLocalCalls(svc, ANA, ANA_MAC, t0)).toEqual([
      { id: mine, waitedOn: true },
      { id: drafts, waitedOn: false },
      { id: helpers, waitedOn: false },
      { id: dreamer, waitedOn: false },
    ])
    const meeting = await enqueueJob(svc, 'meetings', t0 - 1_000)
    // The meeting's call is the newest and goes first; while it is there the jobs that can wait are not listed.
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, t0)).toEqual([meeting, mine])
  })
})

describe('background calls held while a meeting uses the computer', () => {
  it('held while a meeting’s calls reach this computer, released once they stop', async () => {
    const { svc } = db()
    const t0 = Date.now()
    const dreamer = await enqueueJob(svc, 'dreamer', t0)
    const mine = await enqueueJob(svc, 'main_messages', t0)
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, t0)).toEqual([mine, dreamer])
    // A meeting's call on Ana's Studio, answered a moment ago.
    const meeting = await enqueueJob(svc, 'meetings', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, meeting, t0)
    await answerLocalCall(svc, ANA, ANA_MAC, meeting, { reply: { choices: [] } }, t0)
    expect(await meetingHoldOn(svc, ANA, ANA_MAC, t0)).toBe(true)
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, t0)).toEqual([mine])
    // Ben's computer is not held by Ana's meeting.
    expect(await meetingHoldOn(svc, BEN, BEN_PC, t0)).toBe(false)
    // The meeting's calls stop: the Dreamer's call is listed again.
    const later = t0 + MEETING_HOLD_MS + 1_000
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, later)).toEqual([mine, dreamer])
  })

  it('a capture being recorded holds it before the meeting’s first call, only when Meetings runs on this computer, and not for ever', async () => {
    const t0 = Date.now()
    const capture = (updatedAt: number, over: Row = {}) => ({ id: CAPTURE, user_id: ANA, workspace_id: WS, status: 'ready', ended_at: null, updated_at: new Date(updatedAt).toISOString(), ...over })
    const seed = (captures: Row[], settings: Row[]) => {
      const d = fakeDb({ user_device: [device()], captures, ai_job_setting: settings })
      return d as unknown as SupabaseClient
    }
    expect(await meetingHoldOn(seed([capture(t0 - 10_000)], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(true)
    // Meetings runs on our models (or another computer): this computer's line isn't the meeting's.
    expect(await meetingHoldOn(seed([capture(t0 - 10_000)], []), ANA, ANA_MAC, t0)).toBe(false)
    expect(await meetingHoldOn(seed([capture(t0 - 10_000)], [{ ...meetingsHere, device_id: BEN_PC }]), ANA, ANA_MAC, t0)).toBe(false)
    // A capture left open by a recorder that died stops holding once it stops being written.
    expect(await meetingHoldOn(seed([capture(t0 - MEETING_HOLD_MS - 1_000)], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
    // An ended capture, or an archived one, holds nothing.
    expect(await meetingHoldOn(seed([capture(t0 - 10_000, { ended_at: new Date(t0).toISOString() })], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
    expect(await meetingHoldOn(seed([capture(t0 - 10_000, { status: 'archived' })], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
  })

  it('a recording nobody has spoken in yet holds it from its start, for ten minutes and no longer', async () => {
    const t0 = Date.now()
    // Started 3 min 19 s ago and never written since: people are still joining.
    const quiet = (startedAgo: number, over: Row = {}) => {
      const at = new Date(t0 - startedAgo).toISOString()
      return { id: CAPTURE, user_id: ANA, workspace_id: WS, status: 'ready', ended_at: null, created_at: at, updated_at: at, ...over }
    }
    const seed = (captures: Row[], settings: Row[]) => fakeDb({ user_device: [device()], captures, ai_job_setting: settings }) as unknown as SupabaseClient
    expect(await meetingHoldOn(seed([quiet(199_000)], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(true)
    expect(await meetingHoldOn(seed([quiet(MEETING_START_HOLD_MS - 1_000)], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(true)
    // A recorder that died at its start lets go.
    expect(await meetingHoldOn(seed([quiet(MEETING_START_HOLD_MS + 1_000)], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
    // Meetings on our models, an ended recording, an eval's or an archived one: no hold.
    expect(await meetingHoldOn(seed([quiet(199_000)], []), ANA, ANA_MAC, t0)).toBe(false)
    expect(await meetingHoldOn(seed([quiet(199_000, { ended_at: new Date(t0).toISOString() })], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
    expect(await meetingHoldOn(seed([quiet(199_000, { is_eval: true })], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
    expect(await meetingHoldOn(seed([quiet(199_000, { status: 'archived' })], [meetingsHere]), ANA, ANA_MAC, t0)).toBe(false)
  })

  it('a Dreamer set to that computer waits to start; one on our models, or with no meeting, doesn’t', async () => {
    const t0 = Date.now()
    const dreamerHere = { ...meetingsHere, job_key: 'dreamer' }
    const seed = (settings: Row[], meetingCall: boolean) => {
      const d = fakeDb({ user_device: [device()], ai_job_setting: settings })
      if (meetingCall) d.tables.local_model_call = [{ id: 'c1', user_id: ANA, device_id: ANA_MAC, job_key: 'meetings', status: 'answered', created_at: new Date(t0 - 20_000).toISOString() }]
      return d as unknown as SupabaseClient
    }
    expect(await jobHeldByMeeting(seed([dreamerHere], true), ANA, 'dreamer', t0)).toBe(true)
    expect(await jobHeldByMeeting(seed([dreamerHere], false), ANA, 'dreamer', t0)).toBe(false)
    expect(await jobHeldByMeeting(seed([], true), ANA, 'dreamer', t0)).toBe(false)
    expect(await jobHeldByMeeting(seed([{ ...dreamerHere, device_id: BEN_PC }], true), ANA, 'dreamer', t0)).toBe(false)
    // The person's own messages are never held.
    expect(await jobHeldByMeeting(seed([{ ...meetingsHere, job_key: 'main_messages' }], true), ANA, 'main_messages', t0)).toBe(false)
  })

  it('a read that fails holds nothing', async () => {
    const broken = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    expect(await meetingHoldOn(broken, ANA, ANA_MAC)).toBe(false)
  })
})

describe('a queued call is not “not picked up” (rule 3)', () => {
  /** A fake clock whose sleeps run `at` once each time passes, keeping the computer checking in. */
  function clock(d: ReturnType<typeof db>['d'], t0: number, at: Array<[number, () => Promise<unknown>]> = []) {
    let t = t0
    const due = [...at]
    return {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms
        d.tables.user_device[0].last_seen_at = new Date(t).toISOString()
        while (due.length > 0 && t - t0 >= due[0][0]) await due.shift()![1]()
      },
      elapsed: () => t - t0,
    }
  }

  it('queued behind a call in flight: the pick-up clock waits, and it is answered when its turn comes', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const first = await enqueueJob(svc, 'dreamer', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, first, t0)
    const mine = await enqueueJob(svc, 'meetings', t0)
    const reply = { choices: [{ message: { content: 'Noted.' } }] }
    // The Dreamer's step takes 100 s; the meeting's call is taken at once after it.
    const c = clock(d, t0, [
      [100_000, () => answerLocalCall(svc, ANA, ANA_MAC, first, { reply: { choices: [] } }, t0 + 100_000)],
      [101_000, () => claimLocalCall(svc, ANA, ANA_MAC, mine, t0 + 101_000)],
      [110_000, () => answerLocalCall(svc, ANA, ANA_MAC, mine, { reply }, t0 + 110_000)],
    ])
    const out = await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep })
    expect(out).toEqual({ kind: 'answered', reply })
    expect(c.elapsed()).toBeGreaterThan(LOCAL_CALL_PICKUP_MS)
  })

  it('kept busy past the bound: given up, saying the computer was busy, never that it was asleep', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const first = await enqueueJob(svc, 'helpers', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, first, t0)
    const mine = await enqueueJob(svc, 'main_messages', t0)
    const c = clock(d, t0)
    const out = await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep })
    expect(out).toEqual({ kind: 'busy', meeting: false })
    expect(c.elapsed()).toBeGreaterThan(LOCAL_CALL_QUEUE_MS)
    expect(c.elapsed()).toBeLessThan(LOCAL_CALL_QUEUE_MS + 5_000)
    expect(d.tables.local_model_call.find((r) => r.id === mine)).toMatchObject({ status: 'expired', reason: BUSY_REASON, request: null })
    const sentence = outcomeReason(out as { kind: 'busy'; meeting: boolean }, 'Ana’s Studio')
    expect(sentence).toBe('Ana’s Studio was busy with another model call, so this one stopped waiting for it.')
    expect(sentence).not.toMatch(/asleep|app closed/)
    // A second reader of the row hears the same.
    expect(await awaitLocalCall(svc, mine, { sleep: noSleep })).toEqual({ kind: 'busy', meeting: false })
  })

  it('held for a meeting past the bound: given up, saying the computer was busy with a meeting', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const mine = await enqueueJob(svc, 'dreamer', t0)
    // The meeting's calls keep reaching the computer, one every 20 s, each answered at once.
    const ticks: Array<[number, () => Promise<unknown>]> = []
    for (let s = 0; s <= 240; s += 20) {
      ticks.push([s * 1_000, async () => {
        const id = await enqueueJob(svc, 'meetings', t0 + s * 1_000)
        await claimLocalCall(svc, ANA, ANA_MAC, id, t0 + s * 1_000)
        await answerLocalCall(svc, ANA, ANA_MAC, id, { reply: { choices: [] } }, t0 + s * 1_000)
      }])
    }
    await ticks.shift()![1]()
    const c = clock(d, t0, ticks)
    const out = await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep })
    expect(out).toEqual({ kind: 'busy', meeting: true })
    expect(d.tables.local_model_call.find((r) => r.id === mine)).toMatchObject({ status: 'expired', reason: MEETING_BUSY_REASON })
    expect(outcomeReason(out as { kind: 'busy'; meeting: boolean }, 'Ana’s Studio')).toBe('Ana’s Studio was busy with a meeting, so this model call stopped waiting for it.')
  })

  it('the caller’s own deadline comes while the call waits behind another: busy, not “the job stopped waiting”', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const first = await enqueueJob(svc, 'dreamer', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, first, t0)
    const mine = await enqueueJob(svc, 'meetings', t0)
    const c = clock(d, t0)
    expect(await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep, until: t0 + 90_000 })).toEqual({ kind: 'busy', meeting: false })
    expect(c.elapsed()).toBeLessThan(92_000)
  })

  it('a free computer that never takes it is still “not picked up” at the pick-up time', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const mine = await enqueueJob(svc, 'main_messages', t0)
    const c = clock(d, t0)
    expect(await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep })).toEqual({ kind: 'not_picked_up' })
    expect(c.elapsed()).toBeLessThan(LOCAL_CALL_PICKUP_MS + 2_000)
  })

  it('the call before it ended: the pick-up clock runs from then, and a computer that then goes quiet is “not picked up”', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const first = await enqueueJob(svc, 'helpers', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, first, t0)
    const mine = await enqueueJob(svc, 'main_messages', t0)
    const c = clock(d, t0, [[60_000, () => answerLocalCall(svc, ANA, ANA_MAC, first, { reply: { choices: [] } }, t0 + 60_000)]])
    expect(await awaitLocalCall(svc, mine, { now: c.now, sleep: c.sleep })).toEqual({ kind: 'not_picked_up' })
    expect(c.elapsed()).toBeGreaterThan(60_000 + LOCAL_CALL_PICKUP_MS)
    expect(c.elapsed()).toBeLessThan(60_000 + 2 * LOCAL_CALL_PICKUP_MS)
  })

  it('a call in flight on a computer that stopped checking in is not “busy”: the waiting call is not picked up', async () => {
    const { d, svc } = db()
    const t0 = Date.now()
    const first = await enqueueJob(svc, 'helpers', t0)
    await claimLocalCall(svc, ANA, ANA_MAC, first, t0)
    const mine = await enqueueJob(svc, 'main_messages', t0)
    d.tables.user_device[0].last_seen_at = new Date(t0 - 10 * 60_000).toISOString()
    let t = t0
    const out = await awaitLocalCall(svc, mine, { now: () => t, sleep: async (ms) => void (t += ms) })
    expect(out).toEqual({ kind: 'not_picked_up' })
    expect(t - t0).toBeLessThan(LOCAL_CALL_PICKUP_MS + 2_000)
  })
})

describe('the sweep and a call waiting its turn', () => {
  it('a call queued for minutes is not swept before its whole wait and answer are over', async () => {
    const { d, svc } = db()
    const now = Date.now()
    // Queued 7 minutes ago: past the old end (pick-up + answer + a minute), inside the new one.
    const waited = await enqueueJob(svc, 'dreamer', now - 7 * 60_000)
    // Queued past the whole wait, the answer and a minute.
    const gone = await enqueueJob(svc, 'dreamer', now - (LOCAL_CALL_QUEUE_MS + 5 * 60_000 + 61_000))
    await sweepLocalCalls(svc, now)
    const row = (id: string) => d.tables.local_model_call.find((r) => r.id === id)
    expect(row(waited)).toMatchObject({ status: 'pending' })
    expect(row(gone)).toMatchObject({ status: 'expired', request: null })
    // And it is still listed and claimable.
    expect(await pendingLocalCallIds(svc, ANA, ANA_MAC, now)).toEqual([waited])
  })
})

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
  readDeviceModel,
  readLocalComputers,
  sweepLocalCalls,
  LOCAL_CALL_KEEP_MS,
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

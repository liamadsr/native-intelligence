/**
 * A one-shot (a draft, a memory, notes from a recording) set to "A local model
 * on <computer>" (models-and-jobs phase 4):
 *   - resolveUtilityRoute: the computer's slug when it is there; our model,
 *     recorded as fallen back from 'local', when it isn't and the rule falls
 *     back (a one-shot never waits: its caller waits on it); the sentence when
 *     the rule skips; a kind another agent runs stays on ours;
 *   - runUtilityTask: the signed model names the computer, the ledger says
 *     local / device / payer local; a call the computer drops runs again on
 *     ours when the rule falls back (once), and not when it skips; a skip
 *     throws UtilitySkippedError and opens no session.
 * Made-up people and computers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'

const h = vi.hoisted(() => ({
  clients: [] as Array<Record<string, unknown>>,
  createTaskSession: vi.fn(),
  readJobSettings: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []),
  resolveJob: vi.fn(),
  routeLocalJob: vi.fn(),
}))

vi.mock('eve/client', async (orig) => ({
  ...(await orig<typeof import('eve/client')>()),
  Client: class {
    sessions = { attach: () => ({ cancel: async () => ({ status: 'accepted' }) }) }
    constructor(opts: Record<string, unknown>) {
      h.clients.push(opts)
    }
  },
}))
vi.mock('@/lib/eve/task-session', () => ({ createTaskSession: h.createTaskSession, retireTaskSession: async () => true }))
vi.mock('@/lib/ai/model-defaults', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/model-defaults')>()), surfaceModel: () => 'claude-haiku-4-5-20251001' }))
vi.mock('@/lib/ai/jobs/store', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/jobs/store')>()), readJobSettings: h.readJobSettings }))
vi.mock('@/lib/ai/jobs/resolve', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/jobs/resolve')>()), resolveJob: h.resolveJob }))
vi.mock('@/lib/ai/jobs/local-route', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/jobs/local-route')>()), routeLocalJob: h.routeLocalJob }))
vi.mock('next/server', () => ({ after: () => { throw new Error('outside a request scope') } }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ service: true }) }))

const { runUtilityTask, UtilitySkippedError, utilityCallClock, LOCAL_UTILITY_TIMEOUT_MS } = await import('../run-utility')
const { resolveUtilityRoute, buildUtilitySpec, UTILITY_KIND_SPECS } = await import('../spec')
const { verifyUtilityToken } = await import('@/lib/eve/utility-run-token')

const LOCAL = `local-model/${ANA_MAC}`
const supabase = { user: true } as never

function session(events: unknown[]) {
  return {
    sessionId: `sess-${h.createTaskSession.mock.calls.length}`,
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e
      await new Promise(() => {})
    },
  }
}
const ok = (text: string) => session([{ type: 'step.completed', data: { usage: { inputTokens: 10, outputTokens: 2 } } }, { type: 'message.completed', data: { finishReason: 'stop', message: text } }, { type: 'session.completed' }])
const failed = () => session([{ type: 'turn.failed', data: { error: { message: 'Ana’s Studio stopped checking in while its model was answering.' } } }, { type: 'session.failed', data: { error: { message: 'Ana’s Studio stopped checking in while its model was answering.' } } }])

function setLocal(decision: Record<string, unknown>) {
  h.readJobSettings.mockResolvedValue([{ job_key: 'drafts' }])
  h.resolveJob.mockResolvedValue({ jobKey: 'drafts', engine: 'local', source: 'setting', deviceId: ANA_MAC, model: 'qwen3:32b' })
  h.routeLocalJob.mockResolvedValue(decision)
}
const claimsOf = (i: number) => verifyUtilityToken((h.clients[i].headers as Record<string, string>)['x-utility-run-token'])
const modelOf = (i: number) => claimsOf(i)?.model

beforeEach(() => {
  process.env.UTILITY_INTERNAL_SECRET = 'sec'
  h.clients.length = 0
  h.createTaskSession.mockReset()
  h.readJobSettings.mockReset()
  h.readJobSettings.mockResolvedValue([])
  h.resolveJob.mockReset()
  h.routeLocalJob.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.UTILITY_INTERNAL_SECRET
  vi.restoreAllMocks()
})

describe('resolveUtilityRoute (a one-shot on a computer’s model)', () => {
  it('there: the computer’s slug, and whether losing it falls back', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: true })
    expect(await resolveUtilityRoute('draft_followup', supabase, null, ANA)).toEqual({ model: LOCAL, fallbackModel: 'claude-haiku-4-5-20251001', fallbackOnLoss: true, fellBackFrom: null, skipped: null })
    expect(h.routeLocalJob.mock.calls[0][1]).toMatchObject({ canWait: false })
  })
  it('not there, rule falls back: ours, fell back from local; rule skips: the sentence', async () => {
    setLocal({ kind: 'ours', fellBackFrom: 'local', reason: 'x' })
    expect(await resolveUtilityRoute('draft_followup', supabase, null, ANA)).toMatchObject({ model: 'claude-haiku-4-5-20251001', fellBackFrom: 'local', skipped: null })
    setLocal({ kind: 'skip', reason: 'Ana’s Studio isn’t connected, so this run was skipped' })
    expect(await resolveUtilityRoute('draft_followup', supabase, null, ANA)).toMatchObject({ skipped: 'Ana’s Studio isn’t connected, so this run was skipped' })
  })
  it('a kind the web-research agent runs stays on ours', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: false })
    const route = await resolveUtilityRoute('plan_web_search', supabase, null, ANA)
    expect(route.model).not.toBe(LOCAL)
  })
  it('no web-research kind can be run on a computer’s model, even with a token minted for one (S2)', () => {
    const agentKinds = Object.entries(UTILITY_KIND_SPECS).filter(([, spec]) => spec.agent).map(([kind]) => kind)
    expect(agentKinds.length).toBeGreaterThan(0)
    for (const kind of agentKinds) {
      const params = Object.fromEntries(UTILITY_KIND_SPECS[kind as 'plan_web_search'].requiredParams.map((p) => [p, 'x']))
      expect(buildUtilitySpec({ aud: 'utility', kind: kind as 'plan_web_search', workspaceId: null, userId: ANA, model: LOCAL, params, exp: Date.now() + 60_000 }), kind).toBeNull()
    }
  })
})

describe('runUtilityTask on a computer’s model', () => {
  const args = { kind: 'draft_followup' as const, supabase, workspaceId: null, userId: ANA, message: 'Draft a follow-up to the Fernhill call' }

  it('signs the computer’s model; the ledger is local, on the device, paid by the computer', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: false })
    h.createTaskSession.mockResolvedValueOnce(ok('Thanks for the call.'))
    const out = await runUtilityTask(args)
    expect(out.text).toBe('Thanks for the call.')
    expect(modelOf(0)).toBe(LOCAL)
    expect(out.usage.ledger).toEqual({ jobKey: 'drafts', engine: 'local', place: 'device', deviceId: ANA_MAC, payer: 'local' })
  })

  it('the computer drops the call and the rule falls back: run again once on ours, recorded as fallen back', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: true })
    h.createTaskSession.mockResolvedValueOnce(failed()).mockResolvedValueOnce(ok('Thanks again.'))
    const out = await runUtilityTask(args)
    expect(h.createTaskSession).toHaveBeenCalledTimes(2)
    expect([modelOf(0), modelOf(1)]).toEqual([LOCAL, 'claude-haiku-4-5-20251001'])
    expect(out.text).toBe('Thanks again.')
    expect(out.usage.ledger).toMatchObject({ engine: 'ours', fellBackFrom: 'local' })
  })

  it('the computer drops the call and the rule skips: the failure stands, nothing runs on ours', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: false })
    h.createTaskSession.mockResolvedValueOnce(failed())
    await expect(runUtilityTask(args)).rejects.toThrow()
    expect(h.createTaskSession).toHaveBeenCalledTimes(1)
  })

  it('one deadline (C7): the computer’s attempt leaves the fallback its share, and its token says when the caller stops waiting', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: true })
    h.createTaskSession.mockResolvedValueOnce(failed()).mockResolvedValueOnce(ok('Thanks again.'))
    const before = Date.now()
    await runUtilityTask(args)
    const after = Date.now()
    // draft_followup's own 90 s are kept for the fallback out of the stretched 240 s.
    const until = claimsOf(0)?.until as number
    expect(until).toBeGreaterThanOrEqual(before + LOCAL_UTILITY_TIMEOUT_MS - 90_000)
    expect(until).toBeLessThanOrEqual(after + LOCAL_UTILITY_TIMEOUT_MS - 90_000)
    // The fallback runs on ours: no `until` on its token.
    expect(claimsOf(1)?.until).toBeUndefined()
  })

  it('a caller’s own limit is never stretched for the computer (C7)', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: false })
    h.createTaskSession.mockResolvedValueOnce(ok('Short one.'))
    const before = Date.now()
    await runUtilityTask({ ...args, timeoutMs: 20_000 })
    expect(claimsOf(0)?.until as number).toBeLessThanOrEqual(Date.now() + 20_000)
    expect(claimsOf(0)?.until as number).toBeGreaterThanOrEqual(before + 20_000)
  })

  it('no time left of the caller’s when the computer fails: the failure stands, no fallback (C7)', async () => {
    setLocal({ kind: 'local', deviceId: ANA_MAC, modelLabel: 'qwen3:32b', computer: 'Ana’s Studio', fallbackOnLoss: true })
    const real = Date.now
    let skew = 0
    vi.spyOn(Date, 'now').mockImplementation(() => real() + skew)
    h.createTaskSession.mockImplementationOnce(async () => { skew = 10 * 60_000; return failed() })
    await expect(runUtilityTask(args)).rejects.toThrow()
    expect(h.createTaskSession).toHaveBeenCalledTimes(1)
  })

  it('skipped: UtilitySkippedError with the sentence, and no session opened', async () => {
    setLocal({ kind: 'skip', reason: 'Ana’s Studio isn’t connected, so this run was skipped' })
    const err = await runUtilityTask(args).catch((e) => e)
    expect(err).toBeInstanceOf(UtilitySkippedError)
    expect(String(err.message)).toContain('Ana’s Studio isn’t connected')
    expect(h.createTaskSession).not.toHaveBeenCalled()
  })
})

describe('a call pinned to a computer by its caller (meeting_condense, the live agent’s long meeting)', () => {
  it('signs the given computer’s slug as is: no job read, no fallback, billed to meetings on the device', async () => {
    h.createTaskSession.mockResolvedValueOnce(ok('Dana Pike: ship Friday.'))
    const out = await runUtilityTask({ kind: 'meeting_condense', workspaceId: null, userId: ANA, model: LOCAL, message: 'Part 1 of 2 of the meeting transcript:\n\nDana Pike: we ship Friday.', params: { part: '1', parts: '2', words: '900' }, timeoutMs: 60_000 })
    expect(modelOf(0)).toBe(LOCAL)
    expect(claimsOf(0)?.until).toBeGreaterThan(Date.now())
    expect(h.readJobSettings).not.toHaveBeenCalled()
    expect(out.usage.ledger).toEqual({ jobKey: 'meetings', engine: 'local', place: 'device', deviceId: ANA_MAC, payer: 'local' })
  })

  it('a failure on the computer is the caller’s to handle: one attempt, never run again on ours', async () => {
    h.createTaskSession.mockResolvedValueOnce(failed())
    await expect(runUtilityTask({ kind: 'meeting_condense', workspaceId: null, userId: ANA, model: LOCAL, message: 'm', params: { part: '1', parts: '2', words: '900' }, timeoutMs: 60_000 })).rejects.toThrow()
    expect(h.createTaskSession).toHaveBeenCalledTimes(1)
  })
})

describe('utilityCallClock (C7: one deadline, the fallback inside it)', () => {
  it('the kind’s time stretches for a computer’s model; a caller’s own limit never does', () => {
    expect(utilityCallClock('draft_followup', undefined, false, false)).toEqual({ totalMs: 90_000, attemptMs: 90_000 })
    expect(utilityCallClock('draft_followup', undefined, true, false)).toEqual({ totalMs: LOCAL_UTILITY_TIMEOUT_MS, attemptMs: LOCAL_UTILITY_TIMEOUT_MS })
    expect(utilityCallClock('draft_followup', 20_000, true, false)).toEqual({ totalMs: 20_000, attemptMs: 20_000 })
  })
  it('a meeting reply waits 30 s in all on a computer: 15 s for the computer, 15 s for the fallback', () => {
    expect(utilityCallClock('meeting_reply', undefined, true, true)).toEqual({ totalMs: 30_000, attemptMs: 15_000 })
    expect(utilityCallClock('meeting_reply', undefined, false, false).totalMs).toBe(UTILITY_KIND_SPECS.meeting_reply.timeoutMs)
  })
  it('a fallback keeps its share: the kind’s own time, at most half', () => {
    expect(utilityCallClock('draft_followup', undefined, true, true)).toEqual({ totalMs: LOCAL_UTILITY_TIMEOUT_MS, attemptMs: LOCAL_UTILITY_TIMEOUT_MS - 90_000 })
    expect(utilityCallClock('draft_followup', 20_000, true, true)).toEqual({ totalMs: 20_000, attemptMs: 10_000 })
  })
})

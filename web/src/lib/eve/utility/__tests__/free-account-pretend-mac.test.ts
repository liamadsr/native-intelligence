/**
 * Every one-shot job of a free account (a draft, a note, a memory, a briefing,
 * a title), with a pretend Mac: awake, the job runs there and costs nothing;
 * asleep, or with nothing set up, it doesn't run. In no case is a session
 * opened on our own agents, whatever rule the setting holds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ALEX = '0a000000-0000-4000-8000-00000000000a'
const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const h = vi.hoisted(() => ({ sessions: 0, onMac: vi.fn(), asleep: false, set: true, rule: { ifUnavailable: 'skip' } as Record<string, unknown> }))

vi.mock('@/lib/eve/task-session', () => ({
  createTaskSession: () => {
    h.sessions++
    throw new Error('a session was opened on our agents')
  },
  retireTaskSession: async () => true,
}))
vi.mock('@/lib/ai/jobs/store', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/jobs/store')>()), readJobSettings: async (_s: unknown, _u: string, keys: string[]) => (h.set ? keys.map((job_key) => ({ job_key })) : []) }))
vi.mock('@/lib/ai/jobs/resolve', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/jobs/resolve')>()),
  resolveJob: async (jobKey: string) => ({ jobKey, engine: 'claude_code', source: 'setting', deviceId: MAC, model: 'x', rule: h.rule, ruleSource: 'setting', ownAgent: { worker: 'claude-code', model: null, effort: null } }),
}))
vi.mock('@/lib/local-agent/own-agent-task', async (orig) => ({
  ...(await orig<typeof import('@/lib/local-agent/own-agent-task')>()),
  readOwnAgentTaskProblem: async () => (h.asleep ? 'Alex’s MacBook is asleep' : null),
  runOwnAgentTask: h.onMac,
}))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))

const { setFreeAccountLookupForTests } = await import('@/lib/billing/free-account.server')
const { runUtilityTask } = await import('../run-utility')
const { UTILITY_KIND_SPECS, utilityJobKey } = await import('../spec')
const { OWN_AGENT_ENGINE_JOBS } = await import('@/lib/ai/jobs/catalog')

type Kind = keyof typeof UTILITY_KIND_SPECS
const all = Object.keys(UTILITY_KIND_SPECS) as Kind[]
const mine = all.filter((k) => OWN_AGENT_ENGINE_JOBS.has(utilityJobKey(k)) && !UTILITY_KIND_SPECS[k].agent && !UTILITY_KIND_SPECS[k].tooQuickForOwnAgent)
const run = (kind: Kind) =>
  runUtilityTask({ kind, supabase: {} as never, workspaceId: 'w1', userId: ALEX, message: 'x', params: Object.fromEntries(UTILITY_KIND_SPECS[kind].requiredParams.map((p) => [p, 'x'])) as never })

beforeEach(() => {
  process.env.UTILITY_INTERNAL_SECRET = 'sec'
  Object.assign(h, { sessions: 0, asleep: false, set: true, rule: { ifUnavailable: 'skip' } })
  h.onMac.mockReset().mockResolvedValue({ kind: 'done', answer: 'done', text: '', calls: [], sessionId: 's1' })
  setFreeAccountLookupForTests(async () => true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  return () => setFreeAccountLookupForTests(null)
})

describe('a free account’s one-shots', () => {
  it('there are some, drafts, notes, memory and briefings among them', () => {
    const jobs = new Set(mine.map(utilityJobKey))
    for (const job of ['drafts', 'recording_notes', 'memory', 'briefings'] as const) expect(jobs, job).toContain(job)
  })
  it.each(mine)('%s: runs on the Mac, at no cost', async (kind) => {
    const res = await run(kind)
    expect(res.text).toBe('done')
    expect(res.usage).toMatchObject({ costUsd: 0, ledger: { engine: 'claude_code', payer: 'own_agent', deviceId: MAC } })
    expect(h.sessions).toBe(0)
  })
  it.each(all)('%s: Mac asleep, nothing runs on ours, even when the rule says to fall back', async (kind) => {
    h.asleep = true
    for (const rule of [{ ifUnavailable: 'skip' }, { ifUnavailable: 'fallback' }]) {
      h.rule = rule
      await expect(run(kind)).rejects.toThrow()
    }
    expect(h.sessions).toBe(0)
    expect(h.onMac).not.toHaveBeenCalled()
  })
  it.each(all)('%s: nothing set up, nothing runs', async (kind) => {
    h.set = false
    await expect(run(kind)).rejects.toThrow('free account')
    expect(h.sessions).toBe(0)
  })
  it('lost halfway: still not ours', async () => {
    h.rule = { ifUnavailable: 'fallback' }
    h.onMac.mockResolvedValue({ kind: 'lost', reason: 'went to sleep', began: true, calls: [] })
    await expect(run('draft_followup')).rejects.toThrow()
    expect(h.sessions).toBe(0)
  })
})

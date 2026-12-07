/**
 * POST /api/ai/live-agent: the after-meeting pass (batch) on the person's
 * computer when the meeting doesn't fit its model's window
 * (local-transcript-fit.ts, local-batch-condense.ts; found 2026-12-07: a
 * one-hour meeting cut to a 32K window without a word).
 *
 *   - fits: one pass on the computer, the whole transcript, no condensing call;
 *   - too long for the window: the parts condensed on the same computer, one
 *     after another, then the pass on the computer over "notes of each part";
 *   - a part fails: the pass on OUR model with the whole transcript, the run
 *     token signed with ours, the usage row fallen back from the computer;
 *   - too long even in parts: the same, with no condensing call;
 *   - not a batch: a live tick whose message is larger than the window moves to ours.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createFakeSupabase, meetingFixture, FIX, type FixtureOptions } from '@/lib/live-agent/__tests__/helpers/live-turn-fixture'
import { fakeTaskResponse, quietTurn } from '@/lib/live-agent/__tests__/helpers/fake-eve-turn'
import { verifyLiveAgentRunToken } from '@/lib/live-agent/live-agent-run-token'
import { surfaceModel } from '@/lib/ai/model-defaults'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const LOCAL = `local-model/${MAC}`

const h = vi.hoisted(() => ({
  client: null as unknown as SupabaseClient,
  usage: [] as Array<Record<string, unknown>>,
  created: [] as Array<{ message: string }>,
  clientArgs: [] as Array<{ runToken: string }>,
  /** What resolveLiveAgentRoute answers. */
  route: { model: 'deepseek-v4-flash', localWindow: null as number | null },
  utility: [] as Array<Record<string, unknown>>,
  utilityAnswer: (_args: Record<string, unknown>): Promise<{ text: string }> => Promise.resolve({ text: 'notes' }),
}))

vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => {} }))
vi.mock('@/lib/live-agent/nudge-channel', async (orig) => ({
  ...(await orig<typeof import('@/lib/live-agent/nudge-channel')>()),
  broadcastNudge: async () => true,
}))
vi.mock('@/lib/ai/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/auth')>()),
  authenticateUser: async () => ({ user: { id: FIX.userId, email: FIX.userEmail }, supabase: h.client }),
  checkUsageLimits: async () => {},
  logUsage: async (_uid: string, row: Record<string, unknown>) => {
    h.usage.push(row)
  },
}))
vi.mock('@/lib/workspace', async (orig) => ({
  ...(await orig<typeof import('@/lib/workspace')>()),
  getCurrentWorkspaceId: async () => FIX.workspaceId,
}))
vi.mock('@/lib/admin', async (orig) => ({ ...(await orig<typeof import('@/lib/admin')>()), getServiceClient: () => h.client }))
vi.mock('@/lib/live-agent/turn-composition', async (orig) => ({
  ...(await orig<typeof import('@/lib/live-agent/turn-composition')>()),
  resolveLiveAgentRoute: async () => h.route,
}))
vi.mock('@/lib/eve/utility/run-utility', () => ({
  runUtilityTask: (args: Record<string, unknown>) => {
    h.utility.push(args)
    return h.utilityAnswer(args)
  },
}))
vi.mock('@/lib/crm/contacts', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/contacts')>()), seedSelfParticipant: async () => {} }))
vi.mock('@/lib/live-agent/conversation-writer', async (orig) => ({
  ...(await orig<typeof import('@/lib/live-agent/conversation-writer')>()),
  syncProposalsCard: async () => {},
}))
vi.mock('@/lib/flows/emit-capture-processed', () => ({ emitCaptureProcessed: () => {} }))
vi.mock('@/lib/live-agent/eve-turn', async (orig) => {
  const actual = await orig<typeof import('@/lib/live-agent/eve-turn')>()
  return {
    ...actual,
    liveAgentEveClient: (a: Parameters<typeof actual.liveAgentEveClient>[0]) => {
      h.clientArgs.push(a)
      return actual.liveAgentEveClient(a)
    },
  }
})
vi.mock('@/lib/eve/task-session', () => ({
  createTaskSession: async (_client: unknown, opts: { message: string }) => {
    h.created.push({ message: opts.message })
    return fakeTaskResponse(quietTurn())
  },
  cancelTaskSession: async () => true,
}))

const { POST } = await import('../route')

function useDb(opts: FixtureOptions = {}) {
  h.client = createFakeSupabase(meetingFixture(opts)).client
}
const post = (body: Record<string, unknown>) =>
  POST(new Request('https://app.test/api/ai/live-agent', { method: 'POST', body: JSON.stringify(body) }))
const BATCH = { capture_id: FIX.captureId, mode: 'batch' }
const tokenModel = () => verifyLiveAgentRunToken(h.clientArgs[0].runToken)?.model

/** A made-up meeting of `n` lines (~52 characters, ~18 tokens each). */
const meeting = (n: number) =>
  Array.from({ length: n }, (_, i) => `${['Dana Pike', 'Omar Reyes'][i % 2]}: line ${String(i).padStart(5, '0')} on the Fernhill launch dates.`).join('\n')

beforeEach(() => {
  process.env.LIVE_AGENT_INTERNAL_SECRET = 'route-secret'
  h.usage = []
  h.created = []
  h.clientArgs = []
  h.utility = []
  h.utilityAnswer = (args) => Promise.resolve({ text: `Notes of part ${String((args.params as Record<string, string>).part)}.` })
  h.route = { model: LOCAL, localWindow: 32_000 }
  useDb()
})

describe('the batch on the person’s computer', () => {
  it('fits: one pass on the computer over the whole transcript, nothing condensed', async () => {
    useDb({ transcript: 'Dana Pike: we ship Friday.\nOmar Reyes: agreed.' })
    const res = await post(BATCH)
    expect(res.status).toBe(200)
    expect(h.utility).toHaveLength(0)
    expect(h.created).toHaveLength(1)
    expect(h.created[0].message).toContain('Full meeting transcript (process the entire conversation below):\nDana Pike: we ship Friday.')
    expect(tokenModel()).toBe(LOCAL)
    // (The fake turn's steps read as run on ours, so its ledger is not this test's to check.)
    expect(h.usage[0].metadata).not.toHaveProperty('local_condensed_parts')
    expect(h.usage[0].metadata).not.toHaveProperty('local_fallback')
  })

  it('too long for the window: the parts condensed on that computer, in order, then the pass over their notes', async () => {
    useDb({ transcript: meeting(1_800) }) // ~31K tokens: three parts on 32K
    const res = await post(BATCH)
    expect(res.status).toBe(200)
    expect(h.utility.map((c) => [c.kind, c.model, (c.params as Record<string, string>).part])).toEqual([
      ['meeting_condense', LOCAL, '1'],
      ['meeting_condense', LOCAL, '2'],
      ['meeting_condense', LOCAL, '3'],
    ])
    expect(h.created).toHaveLength(1)
    const msg = h.created[0].message
    expect(msg).toContain('The meeting was too long to read whole on this model. Below are detailed notes of each part, in order, made from the full transcript')
    expect(msg).toContain('Part 1 of 3:\nNotes of part 1.\n\nPart 2 of 3:\nNotes of part 2.\n\nPart 3 of 3:\nNotes of part 3.')
    expect(msg).not.toContain('Full meeting transcript')
    expect(msg).not.toContain('line 00001')
    expect(tokenModel()).toBe(LOCAL)
    expect(h.usage[0].metadata).toMatchObject({ local_condensed_parts: 3 })
  })

  it('a part fails: the pass runs on our model with the whole transcript, fallen back from the computer', async () => {
    useDb({ transcript: meeting(1_800) })
    h.utilityAnswer = async (args) => {
      if ((args.params as Record<string, string>).part === '2') throw new Error('[utility] meeting_condense timed out after 1ms')
      return { text: 'Notes.' }
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = await post(BATCH)
    warn.mockRestore()
    expect(res.status).toBe(200)
    expect(h.utility).toHaveLength(2)
    expect(h.created[0].message).toContain('Full meeting transcript (process the entire conversation below):\nDana Pike: line 00000')
    expect(h.created[0].message).toContain('line 01799')
    expect(tokenModel()).toBe(surfaceModel('live_agent'))
    expect(h.usage[0]).toMatchObject({ model: surfaceModel('live_agent') })
    expect(h.usage[0].ledger).toMatchObject({ jobKey: 'meetings', engine: 'ours', fellBackFrom: 'local' })
    expect(String((h.usage[0].metadata as Record<string, unknown>).local_fallback)).toContain('part 2 of 3 failed')
  })

  it('too long even in parts: our model with the whole transcript, nothing condensed', async () => {
    useDb({ transcript: meeting(8_000) }) // ten parts: more than eight
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await post(BATCH)
    warn.mockRestore()
    expect(h.utility).toHaveLength(0)
    expect(tokenModel()).toBe(surfaceModel('live_agent'))
    expect(h.usage[0].ledger).toMatchObject({ engine: 'ours', fellBackFrom: 'local' })
  })

  it('on our model from the start: nothing checked, nothing condensed', async () => {
    h.route = { model: 'deepseek-v4-flash', localWindow: null }
    useDb({ transcript: meeting(6_000) })
    await post(BATCH)
    expect(h.utility).toHaveLength(0)
    expect(h.created[0].message).toContain('Full meeting transcript')
    expect(h.usage[0].ledger).not.toHaveProperty('fellBackFrom')
  })
})

describe('any other turn on the computer', () => {
  it('a tick whose message is larger than the window moves to our model before it starts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await post({ capture_id: FIX.captureId, recent_chunks: [meeting(5_000)] })
    warn.mockRestore()
    expect(tokenModel()).toBe(surfaceModel('live_agent'))
    expect(h.usage[0].ledger).toMatchObject({ engine: 'ours', fellBackFrom: 'local' })
  })

  it('a tick that fits stays on the computer', async () => {
    await post({ capture_id: FIX.captureId, recent_chunks: ['Dana Pike: we ship Friday, the Fernhill launch is on.'] })
    expect(tokenModel()).toBe(LOCAL)
  })
})

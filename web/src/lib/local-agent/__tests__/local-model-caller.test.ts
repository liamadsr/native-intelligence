/**
 * Who a local-model call is for (local-model-caller.ts, models-and-jobs phase
 * 4): the family's existing secret and a verified token of its own, bound to
 * live rows. The computer is always the token's own person's: a work run's
 * stamped computer, or the computer a one-shot's token was minted for. No
 * new secret. Made-up ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'

const rows = vi.hoisted(() => ({
  run: null as null | Record<string, unknown>,
  member: true,
  user: true,
}))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      const c: Record<string, unknown> = {}
      c.select = () => c
      c.eq = () => c
      c.maybeSingle = async () => ({ data: table === 'agent_run' ? rows.run : table === 'member' && rows.member ? { id: 'm' } : null, error: null })
      return c
    },
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: rows.user ? { id } : null }, error: rows.user ? null : { message: 'no' } }) } },
  }),
}))

import { AGENT_RUN_SECRET_HEADER, AGENT_RUN_TOKEN_HEADER, mintAgentRunToken } from '@/lib/agent-run/agent-run-token'
import { UTILITY_SECRET_HEADER, UTILITY_TOKEN_HEADER, mintUtilityToken } from '@/lib/eve/utility-run-token'
import { localModelCallerFrom } from '../local-model-caller'
import { localModelSlug } from '../local-model-wire'

const SECRETS = { RUN_SKILL_INTERNAL_SECRET: 'skill-secret', AGENT_RUN_INTERNAL_SECRET: 'agent-run-secret', UTILITY_INTERNAL_SECRET: 'utility-secret' }
const req = (headers: Record<string, string>) => new Request('http://app.test/api/internal/local-model/v1/chat/completions', { method: 'POST', headers })
const runHeaders = (token = mintAgentRunToken({ agentRunId: RUN, workspaceId: WS, userId: ANA })) => ({ [AGENT_RUN_SECRET_HEADER]: SECRETS.AGENT_RUN_INTERNAL_SECRET, [AGENT_RUN_TOKEN_HEADER]: token })

const env = { ...process.env }
beforeEach(() => {
  Object.assign(process.env, SECRETS)
  rows.run = { id: RUN, local_model_device_id: ANA_MAC, server_helper: 'dreamer', origin: 'dreamer' }
  rows.member = true
  rows.user = true
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...env }
  vi.restoreAllMocks()
})

describe('localModelCallerFrom', () => {
  it('a work run dispatched to a computer: its person, its stamped computer, its job', async () => {
    const caller = await localModelCallerFrom(req(runHeaders()))
    expect(caller).toMatchObject({ family: 'agent_run', userId: ANA, workspaceId: WS, deviceId: ANA_MAC, subject: { kind: 'agent_run', id: RUN } })
  })

  it('refuses: a wrong secret, no token, a run not on a computer, a non-member, a follow-up chat turn', async () => {
    expect(await localModelCallerFrom(req({ ...runHeaders(), [AGENT_RUN_SECRET_HEADER]: 'nope' }))).toBeNull()
    expect(await localModelCallerFrom(req({ [AGENT_RUN_SECRET_HEADER]: SECRETS.AGENT_RUN_INTERNAL_SECRET }))).toBeNull()
    rows.run = { id: RUN, local_model_device_id: null, server_helper: 'dreamer', origin: 'dreamer' }
    expect(await localModelCallerFrom(req(runHeaders()))).toBeNull()
    rows.run = { id: RUN, local_model_device_id: ANA_MAC, server_helper: 'dreamer', origin: 'dreamer' }
    rows.member = false
    expect(await localModelCallerFrom(req(runHeaders()))).toBeNull()
    rows.member = true
    expect(await localModelCallerFrom(req(runHeaders(mintAgentRunToken({ agentRunId: RUN, workspaceId: WS, userId: ANA, chat: true } as never))))).toBeNull()
  })

  it('a one-shot minted for a computer: that computer, for the token’s person', async () => {
    const token = mintUtilityToken({ kind: 'draft_followup', workspaceId: WS, userId: ANA, model: localModelSlug(ANA_MAC), params: {} })
    const caller = await localModelCallerFrom(req({ [UTILITY_SECRET_HEADER]: SECRETS.UTILITY_INTERNAL_SECRET, [UTILITY_TOKEN_HEADER]: token }))
    expect(caller).toMatchObject({ family: 'utility', userId: ANA, deviceId: ANA_MAC, subject: { kind: 'utility' } })
    expect(caller?.until).toBeUndefined()
  })

  it('a long meeting’s part condensed on the computer: the meetings job, under its own feature', async () => {
    const token = mintUtilityToken({ kind: 'meeting_condense', workspaceId: WS, userId: ANA, model: localModelSlug(ANA_MAC), params: { part: '1', parts: '2', words: '900' } })
    const caller = await localModelCallerFrom(req({ [UTILITY_SECRET_HEADER]: SECRETS.UTILITY_INTERNAL_SECRET, [UTILITY_TOKEN_HEADER]: token }))
    expect(caller).toMatchObject({ family: 'utility', deviceId: ANA_MAC, jobKey: 'meetings', feature: 'live_agent.condense' })
  })

  it('a one-shot’s `until` (C7) rides to the route; a malformed one is refused', async () => {
    const until = Date.now() + 60_000
    const token = mintUtilityToken({ kind: 'draft_followup', workspaceId: WS, userId: ANA, model: localModelSlug(ANA_MAC), params: {}, until })
    const caller = await localModelCallerFrom(req({ [UTILITY_SECRET_HEADER]: SECRETS.UTILITY_INTERNAL_SECRET, [UTILITY_TOKEN_HEADER]: token }))
    expect(caller?.until).toBe(until)
    const bad = mintUtilityToken({ kind: 'draft_followup', workspaceId: WS, userId: ANA, model: localModelSlug(ANA_MAC), params: {}, until: 'soon' as never })
    expect(await localModelCallerFrom(req({ [UTILITY_SECRET_HEADER]: SECRETS.UTILITY_INTERNAL_SECRET, [UTILITY_TOKEN_HEADER]: bad }))).toBeNull()
  })

  it('a one-shot not minted for a computer, or with no person, is refused', async () => {
    const h = (model: string, userId: string | null) => ({
      [UTILITY_SECRET_HEADER]: SECRETS.UTILITY_INTERNAL_SECRET,
      [UTILITY_TOKEN_HEADER]: mintUtilityToken({ kind: 'draft_followup', workspaceId: WS, userId, model, params: {} }),
    })
    expect(await localModelCallerFrom(req(h('deepseek-v4-flash', ANA)))).toBeNull()
    expect(await localModelCallerFrom(req(h(localModelSlug(ANA_MAC), null)))).toBeNull()
    // The agent-run secret never vouches for a utility token.
    expect(await localModelCallerFrom(req({ [AGENT_RUN_SECRET_HEADER]: SECRETS.AGENT_RUN_INTERNAL_SECRET, [AGENT_RUN_TOKEN_HEADER]: h(localModelSlug(ANA_MAC), ANA)[UTILITY_TOKEN_HEADER] }))).toBeNull()
  })

  it('no family header: refused', async () => {
    expect(await localModelCallerFrom(req({}))).toBeNull()
  })
})

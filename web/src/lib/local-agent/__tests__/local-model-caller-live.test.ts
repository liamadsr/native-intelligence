/**
 * The live family of local-model callers: a meeting's copilot, its notes and
 * the pass after it, on the model on the person's own computer. The live
 * agent's existing secret and turn token; the computer is the one the token
 * was signed to (by the cloud route, from the person's Meetings setting),
 * and the person must be a member of the token's workspace. Made-up ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'
const CAP = 'c1000000-0000-4000-8000-0000000000c1'

const state = vi.hoisted(() => ({ member: true }))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => ({
    from: () => {
      const c: Record<string, unknown> = {}
      c.select = () => c
      c.eq = () => c
      c.maybeSingle = async () => ({ data: state.member ? { id: 'm' } : null, error: null })
      return c
    },
  }),
}))

import { LIVE_AGENT_SECRET_HEADER, LIVE_AGENT_TOKEN_HEADER, mintLiveAgentRunToken, type LiveAgentTokenClaims } from '@/lib/live-agent/live-agent-run-token'
import { localModelCallerFrom } from '../local-model-caller'

const SECRETS = { RUN_SKILL_INTERNAL_SECRET: 'skill-secret', LIVE_AGENT_INTERNAL_SECRET: 'live-secret' }
const req = (headers: Record<string, string>) => new Request('http://app.test/api/internal/local-model/v1/chat/completions', { method: 'POST', headers })
const token = (over: Partial<Omit<LiveAgentTokenClaims, 'exp'>> = {}) =>
  mintLiveAgentRunToken({
    captureId: CAP,
    workspaceId: WS,
    userId: ANA,
    currentMemberId: null,
    turnType: 'batch',
    model: `local-model/${ANA_MAC}`,
    isEvalCapture: false,
    allowAutoArchive: false,
    ...over,
  } as Omit<LiveAgentTokenClaims, 'exp'>)
const headers = (t: string, secret = SECRETS.LIVE_AGENT_INTERNAL_SECRET) => ({ [LIVE_AGENT_SECRET_HEADER]: secret, [LIVE_AGENT_TOKEN_HEADER]: t })

const env = { ...process.env }
beforeEach(() => {
  Object.assign(process.env, SECRETS)
  state.member = true
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...env }
  vi.restoreAllMocks()
})

describe('localModelCallerFrom — the live family', () => {
  it('a turn signed to the person’s computer: that computer, the Meetings job, the live agent’s meter', async () => {
    expect(await localModelCallerFrom(req(headers(token())))).toEqual({
      family: 'live',
      userId: ANA,
      workspaceId: WS,
      deviceId: ANA_MAC,
      jobKey: 'meetings',
      feature: 'live_agent',
      subject: { kind: 'utility' },
      until: expect.any(Number),
    })
  })

  it('a turn signed to one of our models, or to no real computer, is nobody', async () => {
    expect(await localModelCallerFrom(req(headers(token({ model: 'deepseek-v4-flash' }))))).toBeNull()
    expect(await localModelCallerFrom(req(headers(token({ model: 'local-model/computer' }))))).toBeNull()
  })

  it('a wrong secret, a bad token, or a person no longer in the workspace is nobody', async () => {
    expect(await localModelCallerFrom(req(headers(token(), 'chat-secret')))).toBeNull()
    expect(await localModelCallerFrom(req(headers('not.a.token')))).toBeNull()
    state.member = false
    expect(await localModelCallerFrom(req(headers(token())))).toBeNull()
  })

  it('a call’s server turn stops waiting at its lease’s end', async () => {
    const notAfter = Date.now() + 60_000
    const caller = await localModelCallerFrom(req(headers(token({ notAfter, callTurnLease: 'lease-1' }))))
    expect(caller).toMatchObject({ family: 'live', until: notAfter })
  })

  it('any other turn stops waiting when its token ends', async () => {
    const caller = await localModelCallerFrom(req(headers(token())))
    expect(caller?.until).toBeGreaterThan(Date.now())
    expect(caller?.until).toBeLessThanOrEqual(Date.now() + 15 * 60_000)
  })
})

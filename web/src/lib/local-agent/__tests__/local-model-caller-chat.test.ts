/**
 * The chat family of local-model callers (docs/plans/models-and-jobs.md,
 * "Built: conversations on a local model"): the chat agent's existing secret
 * and run token, re-derived on every call. The computer comes from the
 * person's current setting, never from the request; only the person's own
 * turns (main_messages, main_scheduled) qualify. Made-up ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'

const state = vi.hoisted(() => ({
  member: true,
  binding: 'bound' as string,
  setting: null as null | Record<string, unknown>,
  settingReads: [] as string[],
  /** A job's own setting, when a test tells the jobs apart. */
  byJob: {} as Record<string, null | Record<string, unknown>>,
  /** Whether the conversation is one of the person's own calls (the gate's answer). */
  liveCall: false,
}))
vi.mock('@/lib/live-agent/live-turn-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live-agent/live-turn-gate')>()),
  isLiveCallConversation: async () => state.liveCall,
}))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => ({
    from: () => {
      const c: Record<string, unknown> = {}
      c.select = () => c
      c.eq = () => c
      c.maybeSingle = async () => ({ data: state.member ? { id: 'm' } : null, error: null })
      return c
    },
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id } }, error: null }) } },
  }),
}))
vi.mock('@/lib/chat/surface-run-guard', () => ({ chatRunBinding: async () => state.binding }))
vi.mock('@/lib/ai/jobs/conversation-setting', () => ({
  readConversationJobSetting: async (_svc: unknown, _user: string, jobKey: string) => {
    state.settingReads.push(jobKey)
    return jobKey in state.byJob ? state.byJob[jobKey] : state.setting
  },
}))

import { CHAT_RUN_SECRET_HEADER, CHAT_RUN_TOKEN_HEADER, mintChatRunToken, type ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import { CHAT_USAGE_FEATURE } from '@/lib/chat/chat-usage-meter'
import { CHAT_LOCAL_CALL_MS } from '@/lib/ai/jobs/local-route'
import { localModelCallerFrom } from '../local-model-caller'

const SECRETS = { RUN_SKILL_INTERNAL_SECRET: 'skill-secret', CHAT_INTERNAL_SECRET: 'chat-secret' }
const req = (headers: Record<string, string>) => new Request('http://app.test/api/internal/local-model/v1/chat/completions', { method: 'POST', headers })
const chatHeaders = (over: Partial<Omit<ChatRunTokenClaims, 'exp'>> = {}, secret = SECRETS.CHAT_INTERNAL_SECRET) => ({
  [CHAT_RUN_SECRET_HEADER]: secret,
  [CHAT_RUN_TOKEN_HEADER]: mintChatRunToken({ conversationId: 'conv-1', workspaceId: WS, userId: ANA, ...over }),
})

const env = { ...process.env }
beforeEach(() => {
  Object.assign(process.env, SECRETS)
  state.member = true
  state.binding = 'bound'
  state.setting = { engine: 'local', deviceId: ANA_MAC }
  state.settingReads = []
  state.byJob = {}
  state.liveCall = false
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...env }
  vi.restoreAllMocks()
})

describe('localModelCallerFrom — the chat family', () => {
  it('the person’s own turn on a job set to their computer: that computer, a short deadline, the chat’s meter', async () => {
    const before = Date.now()
    const caller = await localModelCallerFrom(req(chatHeaders()))
    expect(caller).toMatchObject({
      family: 'chat',
      userId: ANA,
      workspaceId: WS,
      deviceId: ANA_MAC,
      jobKey: 'main_messages',
      feature: CHAT_USAGE_FEATURE,
      subject: { kind: 'utility' },
      conversationId: 'conv-1',
    })
    expect(caller!.until!).toBeGreaterThanOrEqual(before + CHAT_LOCAL_CALL_MS)
    expect(caller!.until!).toBeLessThanOrEqual(Date.now() + CHAT_LOCAL_CALL_MS)
    expect(state.settingReads).toEqual(['main_messages'])
  })

  it('the person’s chat during one of their own calls follows Meetings', async () => {
    state.liveCall = true
    const caller = await localModelCallerFrom(req(chatHeaders()))
    expect(caller).toMatchObject({ family: 'chat', jobKey: 'meetings', deviceId: ANA_MAC })
    expect(state.settingReads).toEqual(['meetings'])
  })

  it('a call’s chat whose Meetings setting is not a computer goes by the conversation’s own job', async () => {
    state.liveCall = true
    state.byJob = { meetings: { engine: 'ours', deviceId: null } }
    const caller = await localModelCallerFrom(req(chatHeaders()))
    expect(caller).toMatchObject({ family: 'chat', jobKey: 'main_messages', deviceId: ANA_MAC })
    expect(state.settingReads).toEqual(['meetings', 'main_messages'])
    state.byJob = { meetings: null, main_messages: null }
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
  })

  it('a channel’s, a server’s or a relayed turn of a call’s conversation never reads Meetings', async () => {
    state.liveCall = true
    await localModelCallerFrom(req(chatHeaders({ server: 'home_turn', homeTurnReason: 'digest' } as never)))
    expect(state.settingReads).toEqual(['main_scheduled'])
  })

  it('a scheduled turn reads the scheduled job’s setting', async () => {
    const caller = await localModelCallerFrom(req(chatHeaders({ server: 'home_turn', homeTurnReason: 'digest' } as never)))
    expect(caller).toMatchObject({ family: 'chat', jobKey: 'main_scheduled', deviceId: ANA_MAC })
    expect(state.settingReads).toEqual(['main_scheduled'])
  })

  it('never someone else’s turn: a teammate’s chat, a guest, a relay, a device ask', async () => {
    for (const over of [{ teammateId: 'bot-1' }, { guestId: 'guest-1' }, { surface: 'device_ask' }]) {
      expect(await localModelCallerFrom(req(chatHeaders(over as never))), JSON.stringify(over)).toBeNull()
    }
    expect(state.settingReads).toEqual([])
  })

  it('refuses: a wrong secret, an unbound conversation, a non-member', async () => {
    expect(await localModelCallerFrom(req(chatHeaders({}, 'nope')))).toBeNull()
    state.binding = 'unbound'
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
    state.binding = 'bound'
    state.member = false
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
  })

  it('refuses when the setting is no longer a computer (changed mid-turn) or names none', async () => {
    state.setting = { engine: 'ours', deviceId: null }
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
    state.setting = { engine: 'local', deviceId: null }
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
    state.setting = null
    expect(await localModelCallerFrom(req(chatHeaders()))).toBeNull()
  })
})

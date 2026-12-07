/**
 * The model the person picked for their main agent (src/lib/ai/agent-model.ts,
 * roadmap #9), as each turn's spec applies it. Pinned:
 *  - a pick runs the thread on that model: its Gateway slug, its call, an
 *    identity line and a roster that name it, and a usage route that says so
 *    (`agent_model`); the helpers' models are unchanged;
 *  - on every surface of the person's own messages (the AI job
 *    'main_messages'): a turn in the app (web, desktop, iPhone), a Slack or
 *    text message, team chat, a home turn the person's approval started;
 *  - NOT on the turns the server takes on its own (the job 'main_scheduled':
 *    a server turn, a check-in, the digest, a report, a relay), which run
 *    Auto unless the person set a model for that job (models-and-jobs.md,
 *    the one behaviour change of phase 1);
 *  - each spec names its job (`jobKey`) and engine (`jobEngine`);
 *  - Auto (nothing saved) is today's thread, byte for byte;
 *  - a premium pick needs a paid plan (Auto otherwise); an inexpensive one
 *    doesn't;
 *  - a premium pick runs Auto while the Strong kill switch is on;
 *  - never on the person's ChatGPT plan (the plan's model), a device ask
 *    (its fixed model), a teammate's chat or a phone call's turn (MAIN_MODEL),
 *    or the Mac body (its own model), and the last four never read the
 *    account.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  usageRow: { allowed: true, is_paid_plan: true } as Record<string, unknown>,
  saved: null as string | null,
  readSavedAgentModel: vi.fn(),
  /** The person's ai_job_setting rows other than the main agent's pick. */
  jobRows: [] as Array<Record<string, unknown>>,
  readJobSettings: vi.fn(),
  buildChatSystemPrompt: vi.fn(async (..._args: unknown[]) => ({
    stable: [{ key: 'base', markdown: 'SYSTEM_PROMPT' }],
    turnContext: [{ key: 'time', markdown: 'Current date and time: CLOCK' }],
    turnContextHeld: [],
    activeSkillSlug: null,
    agentToolCeiling: null,
    agentEnabledCategories: [],
    agentDisabledTools: [],
    teammateChat: null,
  })),
}))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ marker: 'service' }) }))
vi.mock('@/lib/ai/agent-model-store', () => ({
  readSavedAgentModel: (...args: unknown[]) => {
    state.readSavedAgentModel(...args)
    return Promise.resolve(state.saved)
  },
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: (...args: unknown[]) => {
    state.readJobSettings(...args)
    return Promise.resolve(state.jobRows)
  },
}))
vi.mock('@/lib/ai/chat-system-prompt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/chat-system-prompt')>()),
  buildChatSystemPrompt: state.buildChatSystemPrompt,
}))
vi.mock('@/lib/mcp-client/adapter', () => ({
  CONFIRM_TOOL_NAME: 'mcp_confirm_call',
  createExternalMcpTools: vi.fn(async () => ({ tools: {}, meta: new Map(), servers: [] })),
}))
vi.mock('@/lib/ai/auth', () => ({ checkUsageLimits: () => Promise.resolve(state.usageRow) }))
vi.mock('@/lib/log/log-section', () => ({ buildLogSection: vi.fn(async () => null) }))
vi.mock('@/lib/now/now-section', () => ({ NOW_SECTION_KEY: 'now', nowForChatSpec: vi.fn(async () => ({ section: null, held: false })) }))
vi.mock('@/lib/onboarding/getting-started', () => ({
  GETTING_STARTED_SECTION_KEY: 'getting-started',
  FINISH_GETTING_STARTED_TOOL: 'finish_getting_started',
  gettingStartedForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
vi.mock('@/lib/onboarding/text-setup', () => ({
  TEXT_SETUP_SECTION_KEY: 'text-setup',
  TEXT_SETUP_TOOLS: ['connect_link', 'save_business_profile', 'research_my_company'],
  textSetupForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
vi.mock('@/lib/website/section', () => ({
  WEBSITE_SECTION_KEY: 'website',
  websiteForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
vi.mock('@/lib/live-agent/live-turn-gate', () => ({ LIVE_CALL_ENDED_GRACE_MS: 900_000, isLiveCallConversation: async () => false, isLiveCallTurn: async () => false }))
vi.mock('../recent-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recent-section')>()),
  buildRecentSection: vi.fn(async () => null),
}))
vi.mock('../environment-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../environment-section')>()),
  buildEnvironmentSection: vi.fn(async () => ({ section: null, folderCount: 0, kind: null })),
}))

import { firstStepCacheRule, rebuildChatSpec } from '../chat-run-rebuild'
import type { ChatRunTokenClaims } from '../chat-run-token'
import { chatModelPolicy, helperModelSpecs, modelIdentityNote, renderHelperModelRoster, DEFAULT_CHAT_POLICY, MAIN_MODEL } from '@/lib/ai/models'
import { STRONG_DAILY_CAP } from '@/lib/ai/model-route'

const claims = (over: Partial<ChatRunTokenClaims> = {}): ChatRunTokenClaims => ({
  conversationId: 'conv-1',
  workspaceId: 'ws-1',
  userId: 'user-1',
  exp: Date.now() + 60_000,
  ...over,
})
const SPLIT = { splitTurnContext: true }
/** A turn the rules route to Think: a long message. */
const THINK = { route: { excerpt: 'a long one', chars: 9000, attachmentKinds: [], codeFences: 0, listItems: 0 } }

describe('rebuildChatSpec — the model the person picked for their main agent', () => {
  beforeEach(() => {
    state.usageRow = { allowed: true, is_paid_plan: true, reason: 'within_limits' }
    state.saved = null
    state.jobRows = []
    state.readSavedAgentModel.mockClear()
    state.readJobSettings.mockClear()
  })

  it('Auto (nothing saved) is the thread of before: Haiku 5.5, its call, its roster', async () => {
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(state.readSavedAgentModel).toHaveBeenCalledWith({ marker: 'service' }, 'user-1')
    expect(spec.model).toBe('anthropic/claude-haiku-5.5')
    expect(spec.modelPolicy).toEqual(DEFAULT_CHAT_POLICY)
    expect(spec.modelRoute?.signals).not.toContain('agent_model')
    expect(spec.systemPrompt.startsWith(`${modelIdentityNote(MAIN_MODEL)}\n\n${renderHelperModelRoster(STRONG_DAILY_CAP)}\n\n`)).toBe(true)
  })

  it('runs the thread on the pick, names it, and leaves the helpers as they were', async () => {
    state.saved = 'claude-opus-5-5'
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.model).toBe('anthropic/claude-opus-5.5')
    expect(spec.modelPolicy).toEqual(chatModelPolicy('claude-opus-5-5', 'light'))
    expect(spec.modelRoute).toMatchObject({ tier: 'fast', reasoning: 'adaptive', signals: expect.arrayContaining(['agent_model']) })
    const roster = renderHelperModelRoster(STRONG_DAILY_CAP, { name: 'Claude Opus 5.5', premium: true })
    expect(spec.systemPrompt.startsWith(`${modelIdentityNote('claude-opus-5-5')}\n\n${roster}\n\n`)).toBe(true)
    expect(spec.systemPrompt).toContain('you run on a strong model the person chose for you (Claude Opus 5.5)')
    expect(spec.helperModels).toEqual(JSON.parse(JSON.stringify(helperModelSpecs())))
  })

  it('calls an OpenAI pick at its level: low on Fast, medium on Think', async () => {
    state.saved = 'gpt-5.6-terra'
    const fast = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(fast.model).toBe('openai/gpt-5.6-terra')
    expect(fast.modelPolicy).toEqual({ contextWindowTokens: 1_000_000, reasoning: 'low' })
    expect(fast.modelRoute?.reasoning).toBe('low')
    const think = await rebuildChatSpec(claims(), THINK, SPLIT)
    expect(think.modelRoute?.tier).toBe('think')
    expect(think.modelPolicy).toEqual({ contextWindowTokens: 1_000_000, reasoning: 'medium' })
    expect(think.modelRoute?.reasoning).toBe('medium')
  })

  it('applies on every surface of the person\'s own messages: Slack, text, team chat, the iPhone, an approval\'s turn', async () => {
    state.saved = 'deepseek-v4-flash'
    for (const over of [
      { server: 'channel_turn' as const, surface: 'slack' as const },
      { server: 'channel_turn' as const, surface: 'sms' as const },
      { server: 'channel_turn' as const, surface: 'team_chat' as const },
      { server: 'home_turn' as const, homeTurnReason: 'approval' as const },
      {},
    ]) {
      const spec = await rebuildChatSpec(claims(over as Partial<ChatRunTokenClaims>), {}, SPLIT)
      expect(spec.model, JSON.stringify(over)).toBe('deepseek/deepseek-v4-flash')
      expect(spec.modelPolicy, JSON.stringify(over)).toEqual(chatModelPolicy('deepseek-v4-flash', 'light'))
      expect(spec.jobKey, JSON.stringify(over)).toBe('main_messages')
      expect(spec.jobEngine, JSON.stringify(over)).toBe('ours')
    }
    // One read of the job's own row per turn (it alone can set a computer's
    // engine), beside the account's pick: conversation-setting.ts.
    expect(state.readJobSettings).toHaveBeenCalledTimes(5)
    for (const call of state.readJobSettings.mock.calls) expect(call).toEqual([{ marker: 'service' }, 'user-1', ['main_messages']])
  })

  // Phase 1's one behaviour change (docs/plans/models-and-jobs.md): the pick
  // covers the person's messages only.
  const SCHEDULED: Array<Partial<ChatRunTokenClaims>> = [
    { server: 'home_turn' },
    { server: 'home_turn', homeTurnReason: 'check_in' },
    { server: 'home_turn', homeTurnReason: 'dreamer' },
    { server: 'home_turn', homeTurnReason: 'digest' },
    { server: 'home_turn', homeTurnReason: 'helper_report' },
    { relay: 'relay-1' },
  ]

  it('a scheduled turn (server turn, check-in, Dreamer report, digest, relay) runs Auto, whatever the pick', async () => {
    state.saved = 'claude-opus-5-5'
    for (const over of SCHEDULED) {
      const spec = await rebuildChatSpec(claims(over), {}, SPLIT)
      expect(spec.model, JSON.stringify(over)).toBe('anthropic/claude-haiku-5.5')
      expect(spec.modelPolicy, JSON.stringify(over)).toEqual(DEFAULT_CHAT_POLICY)
      expect(spec.modelRoute?.signals, JSON.stringify(over)).not.toContain('agent_model')
      expect(spec.jobKey, JSON.stringify(over)).toBe('main_scheduled')
    }
    // Its own setting is read (one query per turn, its job only). The pick is
    // read only to decide the prompt-cache rule (firstStepCacheRule), never by a
    // check-in, and never changes the model (asserted above).
    expect(state.readSavedAgentModel).toHaveBeenCalledTimes(SCHEDULED.length - 1)
    // One read per turn: a check-in its own job's row, any other scheduled
    // turn both jobs' rows at once (the messages' only for the cache rule).
    expect(state.readJobSettings).toHaveBeenCalledTimes(SCHEDULED.length)
    expect(state.readJobSettings).toHaveBeenCalledWith({ marker: 'service' }, 'user-1', ['main_scheduled'])
    expect(state.readJobSettings).toHaveBeenCalledWith({ marker: 'service' }, 'user-1', ['main_scheduled', 'main_messages'])
  })

  it('a scheduled turn runs the model set for scheduled turns, under the same plan gate', async () => {
    state.jobRows = [{ jobKey: 'main_scheduled', engine: 'ours', model: 'gpt-5.6-luna', effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: null }]
    for (const over of SCHEDULED) {
      const spec = await rebuildChatSpec(claims(over), {}, SPLIT)
      expect(spec.model, JSON.stringify(over)).toBe('openai/gpt-5.6-luna')
      expect(spec.modelRoute?.signals, JSON.stringify(over)).toContain('agent_model')
    }
    // A premium setting on an unpaid plan: Auto.
    state.jobRows = [{ ...state.jobRows[0], model: 'claude-sonnet-5-5' }]
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'using_credits' }
    expect((await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), {}, SPLIT)).model).toBe('anthropic/claude-haiku-5.5')
    // On a paid plan it runs.
    state.usageRow = { allowed: true, is_paid_plan: true, reason: 'within_limits' }
    expect((await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), {}, SPLIT)).model).toBe('anthropic/claude-sonnet-5.5')
    // A setting for scheduled turns never reaches the person's own messages.
    expect((await rebuildChatSpec(claims(), {}, SPLIT)).model).toBe('anthropic/claude-haiku-5.5')
  })

  it('a scheduled turn on the person\'s ChatGPT plan runs the plan\'s model, whatever it set', async () => {
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'chatgpt_plan' }
    state.jobRows = [{ jobKey: 'main_scheduled', engine: 'ours', model: 'gpt-5.6-luna', effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: null }]
    const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'dreamer' }), {}, SPLIT)
    expect(spec.model).toBe('openai/gpt-6.1-sol')
    expect(spec.jobKey).toBe('main_scheduled')
    expect(spec.jobEngine).toBe('chatgpt_plan')
  })

  it('a failed read of the scheduled turns\' setting runs Auto', async () => {
    state.readJobSettings.mockImplementationOnce(() => {
      throw new Error('down')
    })
    const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), {}, SPLIT)
    expect(spec.model).toBe('anthropic/claude-haiku-5.5')
  })

  it('needs a paid plan for a premium pick (Auto otherwise), not for an inexpensive one', async () => {
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'using_credits' }
    for (const premium of ['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-5.6-terra']) {
      state.saved = premium
      const spec = await rebuildChatSpec(claims(), {}, SPLIT)
      expect(spec.model, premium).toBe('anthropic/claude-haiku-5.5')
      expect(spec.modelRoute?.signals, premium).not.toContain('agent_model')
      expect(spec.systemPrompt, premium).toContain('a fast, inexpensive model (Claude Haiku 5.5)')
    }
    state.saved = 'gpt-5.6-luna'
    const luna = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(luna.model).toBe('openai/gpt-5.6-luna')
    expect(luna.systemPrompt).toContain('you run on a fast, inexpensive model the person chose for you (GPT-5.6 Luna)')
    // No usage row (billing failing open): not paid.
    state.usageRow = undefined as unknown as Record<string, unknown>
    state.saved = 'claude-opus-5-5'
    expect((await rebuildChatSpec(claims(), {}, SPLIT)).model).toBe('anthropic/claude-haiku-5.5')
  })

  it('ignores a saved value that is not a pick', async () => {
    state.saved = 'anthropic/claude-opus-5.5'
    expect((await rebuildChatSpec(claims(), {}, SPLIT)).model).toBe('anthropic/claude-haiku-5.5')
  })

  it('never on the person\'s ChatGPT plan: the plan\'s model runs', async () => {
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'chatgpt_plan' }
    state.saved = 'gpt-5.6-luna'
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.model).toBe('openai/gpt-6.1-sol')
    expect(spec.modelRoute?.signals).not.toContain('agent_model')
  })

  it('never on a device ask, a teammate\'s chat, a phone call\'s turn or the Mac body, which never read the account', async () => {
    state.saved = 'claude-opus-5-5'
    const device = await rebuildChatSpec(claims({ surface: 'device_ask' }), {}, SPLIT)
    expect(device.model).toBe('deepseek/deepseek-v4-flash')
    const bot = await rebuildChatSpec(claims({ teammateId: 'tm-1' }), {}, SPLIT)
    expect(bot.model).toBe('anthropic/claude-haiku-5.5')
    // Someone is on the line: the call's speaking budget can't wait on a strong or thinking model.
    const call = await rebuildChatSpec(claims({ server: 'channel_turn', surface: 'call' }), {}, SPLIT)
    expect(call.model).toBe('anthropic/claude-haiku-5.5')
    expect(call.systemPrompt).toContain('a fast, inexpensive model (Claude Haiku 5.5)')
    // The Mac body runs the relay's model (its route passes callerModel).
    const mac = await rebuildChatSpec(claims(), {}, { ...SPLIT, callerModel: true })
    expect(mac.model).toBe('anthropic/claude-haiku-5.5')
    expect(state.readSavedAgentModel).not.toHaveBeenCalled()
    expect(state.readJobSettings).not.toHaveBeenCalled()
    expect([device.jobKey, call.jobKey]).toEqual(['quick_asks', 'phone_calls'])
  })

  it('runs Auto for a premium pick while the Strong kill switch is on, but keeps an inexpensive one', async () => {
    vi.stubEnv('AUTO_MODEL_ESCALATION', 'off')
    try {
      state.saved = 'claude-opus-5-5'
      expect((await rebuildChatSpec(claims(), {}, SPLIT)).model).toBe('anthropic/claude-haiku-5.5')
      state.saved = 'deepseek-v4-flash'
      expect((await rebuildChatSpec(claims(), {}, SPLIT)).model).toBe('deepseek/deepseek-v4-flash')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

// A scheduled turn's prompt-cache write (firstStepCacheRule): skipped on its
// first call when nothing could read it within the cache's 5 minutes; the
// person's own messages cache exactly as before.
describe('rebuildChatSpec — a scheduled turn\'s first call and the prompt cache', () => {
  beforeEach(() => {
    state.usageRow = { allowed: true, is_paid_plan: true, reason: 'within_limits' }
    state.saved = null
    state.jobRows = []
    state.readSavedAgentModel.mockReset()
    state.readJobSettings.mockReset()
  })

  const REPORTS: Array<Partial<ChatRunTokenClaims>> = [
    { server: 'home_turn', homeTurnReason: 'dreamer' },
    { server: 'home_turn', homeTurnReason: 'digest' },
    { server: 'home_turn', homeTurnReason: 'helper_report' },
    { server: 'home_turn', homeTurnReason: 'event' },
    { relay: 'relay-1' },
  ]

  it('skips the write when the person\'s messages run another model (their next message can never read it)', async () => {
    state.saved = 'claude-sonnet-5-5'
    for (const over of REPORTS) {
      const spec = await rebuildChatSpec(claims(over), {}, SPLIT)
      expect(spec.model, JSON.stringify(over)).toBe('anthropic/claude-haiku-5.5')
      expect(spec.firstStepCache, JSON.stringify(over)).toBe('skip')
    }
  })

  it('keeps caching when the person\'s messages run the same model (Auto on both: a reply within 5 minutes reads it)', async () => {
    for (const over of REPORTS) {
      const spec = await rebuildChatSpec(claims(over), {}, SPLIT)
      expect(spec.firstStepCache, JSON.stringify(over)).toBeUndefined()
    }
    // A setting for scheduled turns equal to the person's pick: the same model, caching stays.
    state.saved = 'claude-sonnet-5-5'
    state.jobRows = [{ jobKey: 'main_scheduled', engine: 'ours', model: 'claude-sonnet-5-5', effort: null, deviceId: null, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: null }]
    const same = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'digest' }), {}, SPLIT)
    expect(same.model).toBe('anthropic/claude-sonnet-5.5')
    expect(same.firstStepCache).toBeUndefined()
  })

  it('compares against the model the pick really runs: a premium pick on an unpaid plan is Auto, so caching stays', async () => {
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'using_credits' }
    state.saved = 'claude-opus-5-5'
    expect((await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'digest' }), {}, SPLIT)).firstStepCache).toBeUndefined()
  })

  it('always skips on a check-in (a fresh session whose short prompt no message of the person\'s shares), without reading the pick', async () => {
    const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), {}, SPLIT)
    expect(spec.firstStepCache).toBe('skip')
    expect(state.readSavedAgentModel).not.toHaveBeenCalled()
  })

  it('keeps caching when the pick can\'t be read (unknown is not "different")', async () => {
    state.readSavedAgentModel.mockImplementation(() => {
      throw new Error('down')
    })
    const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'dreamer' }), {}, SPLIT)
    expect(spec.model).toBe('anthropic/claude-haiku-5.5')
    expect(spec.firstStepCache).toBeUndefined()
  })

  it('never on the person\'s own messages, on any surface, whatever their pick', async () => {
    for (const saved of [null, 'claude-sonnet-5-5']) {
      state.saved = saved
      for (const over of [
        {},
        { server: 'channel_turn' as const, surface: 'slack' as const },
        { server: 'channel_turn' as const, surface: 'sms' as const },
        { server: 'home_turn' as const, homeTurnReason: 'approval' as const },
      ]) {
        const spec = await rebuildChatSpec(claims(over as Partial<ChatRunTokenClaims>), {}, SPLIT)
        expect(spec.jobKey).toBe('main_messages')
        expect(spec.firstStepCache, JSON.stringify({ saved, over })).toBeUndefined()
      }
    }
  })

  it('never on a device ask, a phone call, a teammate\'s chat or the person\'s ChatGPT plan', async () => {
    state.saved = 'claude-sonnet-5-5'
    for (const over of [{ surface: 'device_ask' as const }, { server: 'channel_turn' as const, surface: 'call' as const }, { teammateId: 'tm-1' }]) {
      expect((await rebuildChatSpec(claims(over as Partial<ChatRunTokenClaims>), {}, SPLIT)).firstStepCache, JSON.stringify(over)).toBeUndefined()
    }
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'chatgpt_plan' }
    expect((await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), {}, SPLIT)).firstStepCache).toBeUndefined()
  })

  it('firstStepCacheRule: the rule itself', () => {
    const base = { jobKey: 'main_scheduled' as const, checkIn: false, planTurn: false, turnModel: 'anthropic/claude-haiku-5.5' }
    expect(firstStepCacheRule({ ...base, messagesModel: 'anthropic/claude-sonnet-5.5' })).toBe('skip')
    expect(firstStepCacheRule({ ...base, messagesModel: 'anthropic/claude-haiku-5.5' })).toBeNull()
    expect(firstStepCacheRule({ ...base, messagesModel: null })).toBeNull()
    expect(firstStepCacheRule({ ...base, checkIn: true, messagesModel: null })).toBe('skip')
    expect(firstStepCacheRule({ ...base, planTurn: true, checkIn: true, messagesModel: null })).toBeNull()
    for (const jobKey of ['main_messages', 'quick_asks', 'phone_calls', null] as const) {
      expect(firstStepCacheRule({ ...base, jobKey, messagesModel: 'anthropic/claude-sonnet-5.5' }), String(jobKey)).toBeNull()
    }
  })
})

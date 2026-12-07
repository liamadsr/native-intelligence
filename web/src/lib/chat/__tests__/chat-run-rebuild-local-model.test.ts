/**
 * A main-agent turn whose job is set to "A local model on <computer>"
 * (docs/plans/models-and-jobs.md, "Built: conversations on a local model"),
 * as its spec says it: on the computer when it is ready (jobEngine 'local',
 * the bounded prompt, the short core, no helper roster, no web), else on our
 * models with the fallback's record; never for a teammate's chat or a turn
 * with a file; and a Claude Code setting reaching the chat is a fallback.
 * Plus the window budget: the prompt and the tools a local turn starts with
 * fit well inside the computer's 32K. Made-up people and computers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  usageRow: { allowed: true, is_paid_plan: true } as Record<string, unknown>,
  saved: null as string | null,
  readSavedAgentModel: vi.fn(),
  /** The person's ai_job_setting rows other than the main agent's pick. */
  jobRows: [] as Array<Record<string, unknown>>,
  readJobSettings: vi.fn(),
  /** The computer the local-model setting names, as readDeviceModel reads it. */
  device: null as Record<string, unknown> | null,
  /** Whether the conversation is one of the person's own calls still going (the gate's answer). */
  liveCall: false,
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
vi.mock('@/lib/live-agent/live-turn-gate', () => ({
  isLiveCallTurn: async () => state.liveCall,
  LIVE_CALL_ENDED_GRACE_MS: 900_000, isLiveCallConversation: async () => state.liveCall,
}))
vi.mock('../recent-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recent-section')>()),
  buildRecentSection: vi.fn(async () => null),
}))
vi.mock('../environment-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../environment-section')>()),
  buildEnvironmentSection: vi.fn(async () => ({ section: null, folderCount: 0, kind: null })),
}))

vi.mock('@/lib/local-agent/local-model-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async () => state.device,
}))

import { LOCAL_CHAT_CORE_TOOLS, rebuildChatSpec } from '../chat-run-rebuild'
import type { ChatRunTokenClaims } from '../chat-run-token'
import { MAIN_MODEL, modelIdentityNote } from '@/lib/ai/models'
import { registryToolInputSchemas } from '@/lib/ai/tool-schemas'
import { ALL_TOOL_NAMES } from '@/lib/ai/tool-registry'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
/** readDeviceModel's answer for a computer that is on, with a model picked there. */
const READY = { deviceId: MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false }
const claims = (over: Partial<ChatRunTokenClaims> = {}): ChatRunTokenClaims => ({
  conversationId: 'conv-1',
  workspaceId: 'ws-1',
  userId: 'user-1',
  exp: Date.now() + 60_000,
  ...over,
})
const SPLIT = { splitTurnContext: true, includeSchemas: true, includeSkills: false }
const row = (jobKey: string, engine: string, over: Record<string, unknown> = {}) => ({
  jobKey,
  engine,
  model: null,
  effort: null,
  deviceId: engine === 'local' ? MAC : null,
  ifUnavailable: 'fallback',
  waitMinutes: null,
  waitThen: null,
  updatedAt: null,
  ...over,
})
const tokens = (text: string) => Math.ceil(text.length / 4)

beforeEach(() => {
  state.usageRow = { allowed: true, is_paid_plan: true, reason: 'within_limits' }
  state.saved = null
  state.jobRows = [row('main_messages', 'local')]
  state.device = { ...READY }
  state.liveCall = false
  state.readJobSettings.mockClear()
})

describe('rebuildChatSpec — a conversation on the person’s computer', () => {
  it('ready: the turn runs there, with its window, its own first line and the short core', async () => {
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('local')
    expect(spec.computerModel).toEqual({ window: 32_000 })
    expect(spec.fellBack).toBeUndefined()
    // What a step runs on when the computer goes: the job's default on ours.
    expect(spec.model).toBe('anthropic/claude-haiku-5.5')
    expect(spec.systemPrompt.startsWith('You are running on qwen3:32b, a model on Ana’s Studio')).toBe(true)
    expect(spec.systemPrompt).not.toContain(modelIdentityNote(MAIN_MODEL))
    expect(spec.firstStepCache).toBeUndefined()
    expect(spec.coreToolNames.length).toBeGreaterThan(0)
    for (const name of spec.coreToolNames) expect(LOCAL_CHAT_CORE_TOOLS.has(name), name).toBe(true)
    expect(spec.coreToolNames).not.toContain('show')
    const offered = spec.ceilingTools.map((t) => t.name)
    for (const name of ['update_action', 'complete_action', 'create_actions_batch', 'get_url_inspection', 'open_browser', 'run_browser_task']) {
      expect(offered, name).not.toContain(name)
    }
    expect(offered).toContain('read_browser_page')
  })

  it('a scheduled turn set to the computer runs there too', async () => {
    state.jobRows = [row('main_scheduled', 'local')]
    const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'digest' }), {}, SPLIT)
    expect(spec.jobKey).toBe('main_scheduled')
    expect(spec.jobEngine).toBe('local')
  })

  it('offline, a rule that falls back: our models, with the reason', async () => {
    state.device = { ...READY, online: false }
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.computerModel).toBeUndefined()
    expect(spec.fellBack).toEqual({ from: 'local', reason: 'Ana’s Studio isn’t connected, so it ran on our models' })
    expect(spec.systemPrompt.startsWith(modelIdentityNote(MAIN_MODEL))).toBe(true)
  })

  it('offline, a rule that skips: the person’s own message is answered on ours, and says so', async () => {
    state.jobRows = [row('main_messages', 'local', { ifUnavailable: 'skip' })]
    state.device = null
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.fellBack?.from).toBe('local')
    expect(spec.fellBack?.reason).toContain('your own messages are always answered')
  })

  it('a message with a file or picture runs on ours: the computer’s model is sent text only', async () => {
    const withFile = { route: { excerpt: 'what is in this?', chars: 16, attachmentKinds: ['image'], codeFences: 0, listItems: 0 } }
    const spec = await rebuildChatSpec(claims(), withFile, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.fellBack).toEqual({ from: 'local', reason: 'this message has a file or picture, which the model on your computer can’t read, so it ran on our models' })
  })

  it('never a teammate’s chat or a device ask', async () => {
    const bot = await rebuildChatSpec(claims({ teammateId: 'bot-1' }), {}, SPLIT)
    expect(bot.jobEngine).toBe('ours')
    expect(bot.fellBack).toBeUndefined()
    const device = await rebuildChatSpec(claims({ surface: 'device_ask' }), {}, SPLIT)
    expect(device.jobEngine).toBe('ours')
  })

  it('on the person’s ChatGPT plan the plan runs, not the computer', async () => {
    state.usageRow = { allowed: true, is_paid_plan: false, reason: 'chatgpt_plan', chatgpt_plan: true }
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).not.toBe('local')
  })

  it('a Claude Code setting that reaches the chat runs on ours with the job’s default, recorded as a fallback', async () => {
    state.jobRows = [row('main_messages', 'claude_code', { deviceId: MAC })]
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.model).toBe('anthropic/claude-haiku-5.5')
    expect(spec.fellBack?.from).toBe('claude_code')
  })

  it('a turn Claude Code never takes by design (a yes on a card, another person’s words) is not recorded as a fallback from it', async () => {
    state.jobRows = [row('main_messages', 'claude_code', { deviceId: MAC }), row('main_scheduled', 'claude_code', { deviceId: MAC })]
    for (const reason of ['approval', 'guest_ask', 'agent_answer']) {
      const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: reason as never }), {}, SPLIT)
      expect(spec.jobEngine, reason).toBe('ours')
      expect(spec.fellBack, reason).toBeUndefined()
    }
    // One it does take, reaching the chat, is.
    const digest = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'digest' }), {}, SPLIT)
    expect(digest.fellBack?.from).toBe('claude_code')
  })

  it('a guest’s ask or another agent’s answer never runs on the computer, whatever the setting', async () => {
    state.jobRows = [row('main_scheduled', 'local')]
    for (const reason of ['guest_ask', 'agent_answer']) {
      const spec = await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: reason as never }), {}, SPLIT)
      expect(spec.jobEngine, reason).toBe('ours')
      expect(spec.computerModel, reason).toBeUndefined()
    }
  })
})

describe('rebuildChatSpec — the person’s chat during one of their own calls follows Meetings', () => {
  const LIVE = { systemContext: { liveCaptureId: 'cap-1' } }

  it('Meetings set to the computer: the chat runs there, counted under Meetings, with the note-taker’s line', async () => {
    state.liveCall = true
    state.jobRows = [row('meetings', 'local')]
    const spec = await rebuildChatSpec(claims(), LIVE, SPLIT)
    expect(spec.jobEngine).toBe('local')
    expect(spec.jobKey).toBe('meetings')
    expect(spec.fellBack).toBeUndefined()
    expect(spec.coreToolNames).toContain('tell_note_taker')
  })

  it('Meetings on our models: the chat runs on ours even when the main agent’s messages are set to the computer, and is no fallback', async () => {
    state.liveCall = true
    state.jobRows = [row('main_messages', 'local')]
    const spec = await rebuildChatSpec(claims(), LIVE, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.fellBack).toBeUndefined()
  })

  it('a turn that did not ask as live, in a call’s conversation, still follows Meetings', async () => {
    state.liveCall = true
    state.jobRows = [row('main_messages', 'local'), row('meetings', 'local', { deviceId: MAC })]
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('local')
    expect(spec.jobKey).toBe('meetings')
  })

  it('Meetings set to the computer and the computer off: our models, with the reason', async () => {
    state.liveCall = true
    state.jobRows = [row('meetings', 'local')]
    state.device = { ...READY, online: false }
    const spec = await rebuildChatSpec(claims(), LIVE, SPLIT)
    expect(spec.jobEngine).toBe('ours')
    expect(spec.fellBack?.from).toBe('local')
  })

  it('outside a call the Meetings setting places no chat', async () => {
    state.jobRows = [row('meetings', 'local')]
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('ours')
  })

  it('never a channel’s, a server’s or a relayed turn of a call’s conversation', async () => {
    state.liveCall = true
    state.jobRows = [row('meetings', 'local')]
    for (const over of [{ surface: 'slack' }, { server: 'home_turn', homeTurnReason: 'digest' }, { relay: true }] as Array<Partial<ChatRunTokenClaims>>) {
      const spec = await rebuildChatSpec(claims(over), LIVE, SPLIT)
      expect(spec.jobEngine, JSON.stringify(over)).toBe('ours')
    }
  })
})

describe('ownAgentMayTakeTurn', () => {
  it('the person’s own messages and the home turns Claude Code takes; never the rest', async () => {
    const { ownAgentMayTakeTurn } = await import('../chat-run-rebuild')
    expect(ownAgentMayTakeTurn(claims())).toBe(true)
    expect(ownAgentMayTakeTurn(claims({ server: 'channel_turn', surface: 'slack' }))).toBe(true)
    for (const reason of ['digest', 'check_in', 'event', 'dreamer', 'app_message', 'helper_report']) {
      expect(ownAgentMayTakeTurn(claims({ server: 'home_turn', homeTurnReason: reason as never })), reason).toBe(true)
    }
    for (const reason of ['approval', 'guest_ask', 'agent_answer']) {
      expect(ownAgentMayTakeTurn(claims({ server: 'home_turn', homeTurnReason: reason as never })), reason).toBe(false)
    }
    expect(ownAgentMayTakeTurn(claims({ server: 'home_turn' }))).toBe(false)
    expect(ownAgentMayTakeTurn(claims({ server: 'channel_turn', surface: 'call' }))).toBe(false)
    expect(ownAgentMayTakeTurn(claims({ server: 'channel_turn', surface: 'dial8' as never }))).toBe(false)
    expect(ownAgentMayTakeTurn(claims({ server: 'idle_compaction' }))).toBe(false)
    expect(ownAgentMayTakeTurn(claims({ relay: 'r-1' }))).toBe(false)
    expect(ownAgentMayTakeTurn(claims({ guestId: 'g-1' }))).toBe(false)
  })
})

describe('the computer’s window', () => {
  // Every stable section at its worst, and long per-turn sections.
  const HUGE = 'x'.repeat(40_000)
  beforeEach(() => {
    state.buildChatSystemPrompt.mockImplementation(async () => ({
      stable: ['base', 'web-access', 'agent', 'skill', 'mcp', 'words', 'workspace-brief', 'profile', 'memory'].map((key) => ({ key, markdown: key === 'base' ? 'SYSTEM_PROMPT' : HUGE })),
      turnContext: ['time', 'recent', 'away', 'cards', 'environment'].map((key) => ({ key, markdown: HUGE })),
      turnContextHeld: [],
      activeSkillSlug: null,
      agentToolCeiling: null,
      agentEnabledCategories: [],
      agentDisabledTools: [],
      teammateChat: null,
    }))
  })

  it('the prompt and the starting tools stay within 20K of the 32K, worst case', async () => {
    const spec = await rebuildChatSpec(claims(), {}, SPLIT)
    expect(spec.jobEngine).toBe('local')
    const prompt = tokens(spec.systemPrompt) + tokens((spec.turnContext ?? []).map((s) => s.markdown).join('\n\n'))
    const core = new Set(spec.coreToolNames)
    const tools = tokens(JSON.stringify(spec.ceilingTools.filter((t) => core.has(t.name))))
    // The largest three tools search_tools could bring in (the agent adds at most three: local-turn.ts).
    const schemas = registryToolInputSchemas()
    const largest = [...ALL_TOOL_NAMES]
      .map((name) => tokens(JSON.stringify(schemas.get(name) ?? {})))
      .sort((a, b) => b - a)
      .slice(0, 3)
    console.info(`[local budget] prompt ${prompt} tokens, core tools ${tools} tokens (${core.size} tools), largest three discoverable ${largest.join('+')}`)
    expect(spec.systemPrompt).not.toContain('web-access')
    expect(prompt).toBeLessThanOrEqual(7_000)
    expect(prompt + tools).toBeLessThanOrEqual(20_000)
  })
})

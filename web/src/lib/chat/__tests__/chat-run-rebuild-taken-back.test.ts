/**
 * Messages the person took back, in the chat spec (../taken-back.ts): read for
 * the token's own conversation and person, one section each ranked at
 * `taken-back`; never for the full prompt, a device ask or a check-in; a
 * failed read leaves them out and holds nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  buildTakenBackSections: vi.fn(async (..._args: unknown[]): Promise<Array<{ key: string; markdown: string }>> => []),
}))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ marker: 'service' }) }))
vi.mock('../environment-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../environment-section')>()),
  buildEnvironmentSection: vi.fn(async () => ({ section: null, folderCount: 0, kind: null })),
}))
vi.mock('@/lib/ai/chat-system-prompt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/chat-system-prompt')>()),
  buildChatSystemPrompt: vi.fn(async () => ({
    stable: [{ key: 'base', markdown: 'SYSTEM_PROMPT' }],
    turnContext: [
      { key: 'time', markdown: 'Current date and time: CLOCK' },
      { key: 'asks', markdown: 'ASKS' },
      { key: 'suggestions', markdown: 'SUGGESTIONS' },
    ],
    turnContextHeld: [],
    activeSkillSlug: null,
    agentToolCeiling: null,
    agentEnabledCategories: [],
    agentDisabledTools: [],
    teammateChat: null,
  })),
}))
vi.mock('@/lib/mcp-client/adapter', () => ({
  CONFIRM_TOOL_NAME: 'mcp_confirm_call',
  createExternalMcpTools: vi.fn(async () => ({ tools: {}, meta: new Map(), servers: [] })),
}))
vi.mock('@/lib/ai/auth', () => ({ checkUsageLimits: vi.fn(async () => ({ allowed: true, is_paid_plan: true })) }))
vi.mock('@/lib/log/log-section', () => ({ buildLogSection: vi.fn(async () => null) }))
vi.mock('../recent-section', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../recent-section')>()),
  buildRecentSection: vi.fn(async () => null),
}))
vi.mock('@/lib/agent-events/away-section', () => ({ buildAwaySection: vi.fn(async () => null) }))
// The person's Now file (docs/plans/now-file.md): none, so nothing is held for it.
vi.mock('@/lib/now/now-section', () => ({ NOW_SECTION_KEY: 'now', nowForChatSpec: vi.fn(async () => ({ section: null, held: false })) }))
// Getting started (src/lib/onboarding/getting-started.ts): none here; chat-run-rebuild-getting-started.test.ts pins it.
vi.mock('@/lib/onboarding/getting-started', () => ({
  GETTING_STARTED_SECTION_KEY: 'getting-started',
  FINISH_GETTING_STARTED_TOOL: 'finish_getting_started',
  gettingStartedForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
// Setup by text (src/lib/onboarding/text-setup.ts): none here.
vi.mock('@/lib/onboarding/text-setup', () => ({
  TEXT_SETUP_SECTION_KEY: 'text-setup',
  TEXT_SETUP_TOOLS: ['connect_link', 'save_business_profile', 'research_my_company'],
  textSetupForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
// A connected website (src/lib/website/section.ts): none here.
vi.mock('@/lib/website/section', () => ({
  WEBSITE_SECTION_KEY: 'website',
  websiteForChatSpec: vi.fn(async () => ({ section: null, held: false })),
}))
vi.mock('@/lib/agent-events/member-time-zone', () => ({
  saveMemberTimeZone: vi.fn(async () => true),
  readMemberTimeZone: vi.fn(async () => ({ timeZone: 'UTC', source: 'utc' })),
}))
vi.mock('@/lib/safety/approval-results', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/safety/approval-results')>()),
  buildApprovalOutcomeSections: vi.fn(async () => []),
}))
vi.mock('../taken-back-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../taken-back-server')>()),
  buildTakenBackSections: state.buildTakenBackSections,
}))

import { rebuildChatSpec } from '../chat-run-rebuild'
import type { ChatRunTokenClaims } from '../chat-run-token'

const claims = (over: Partial<ChatRunTokenClaims> = {}): ChatRunTokenClaims => ({
  conversationId: 'conv-1',
  workspaceId: 'ws-1',
  userId: 'user-1',
  exp: Date.now() + 60_000,
  ...over,
})
const SPLIT = { splitTurnContext: true }
const BACK = { key: 'taken-back-0b9c1d2e3f40', markdown: 'The person took back an earlier message' }

describe('rebuildChatSpec — messages taken back', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.buildTakenBackSections.mockResolvedValue([BACK])
  })

  it('rides the split spec at `taken-back`', async () => {
    const spec = await rebuildChatSpec(claims(), { systemContext: {} as never }, SPLIT)
    expect(state.buildTakenBackSections).toHaveBeenCalledWith({ marker: 'service' }, { conversationId: 'conv-1', workspaceId: 'ws-1', userId: 'user-1' })
    expect(spec.turnContext?.map((s) => s.key)).toEqual(['time', 'asks', BACK.key, 'suggestions'])
    expect(spec.systemPrompt).not.toContain('took back')
  })

  it('is never read for the full prompt, a device ask or a check-in', async () => {
    await rebuildChatSpec(claims(), {})
    await rebuildChatSpec(claims({ surface: 'device_ask' } as Partial<ChatRunTokenClaims>), {}, SPLIT)
    await rebuildChatSpec(claims({ server: 'home_turn', homeTurnReason: 'check_in' }), { systemContext: {} as never }, SPLIT)
    expect(state.buildTakenBackSections).not.toHaveBeenCalled()
  })

  it('a failed read leaves it out and holds nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.buildTakenBackSections.mockRejectedValueOnce(new Error('down'))
    const spec = await rebuildChatSpec(claims(), { systemContext: {} as never }, SPLIT)
    expect(spec.turnContext?.map((s) => s.key)).toEqual(['time', 'asks', 'suggestions'])
    expect(spec).not.toHaveProperty('turnContextHeld')
    expect(warn).toHaveBeenCalledWith('[chat-spec] messages taken back skipped:', 'down')
    warn.mockRestore()
  })
})

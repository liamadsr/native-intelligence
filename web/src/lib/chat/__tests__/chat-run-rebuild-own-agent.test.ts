/**
 * The chat spec for a turn the person's own coding agent answers
 * (rebuildChatSpec's `ownAgent`): what our models get for the same turn,
 * section for section, but told what it runs on and what isn't available
 * there. Run for every such agent, so a new one is held to it too.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const db = vi.hoisted(() => ({
  client: null as unknown,
  note: null as { content: string; revision: number } | null,
  noteError: null as string | null,
  isHome: true as boolean | null,
}))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => db.client }))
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
      { key: 'teammates', markdown: 'TEAMMATES' },
      { key: 'about', markdown: 'ABOUT' },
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
vi.mock('@/lib/log/log-section', () => ({
  buildLogSection: vi.fn(async () => ({ key: 'log', heading: 'Log', entries: [{ id: '1', line: 'x' }], markdown: 'Log\nx' })),
}))
vi.mock('@/lib/chat/recent-section', () => ({ buildRecentSection: vi.fn(async () => ({ key: 'recent', markdown: 'RECENT' })) }))
vi.mock('@/lib/agent-events/away-section', () => ({ buildAwaySection: vi.fn(async () => null) }))
vi.mock('@/lib/agent-events/member-time-zone', () => ({
  readMemberTimeZone: vi.fn(async () => ({ timeZone: 'Europe/Berlin', source: 'member' })),
  saveMemberTimeZone: vi.fn(async () => true),
}))
vi.mock('@/lib/live-agent/live-turn-gate', () => ({ LIVE_CALL_ENDED_GRACE_MS: 900_000, isLiveCallConversation: async () => false, isLiveCallTurn: vi.fn(async () => true) }))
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

import { createFakeSupabase, eqValue, type FakeQuery, type FakeResult } from '@/lib/live-agent/__tests__/helpers/live-turn-fixture'
import { rebuildChatSpec } from '../chat-run-rebuild'
import type { ChatRunTokenClaims } from '../chat-run-token'

const NOTE = ['## Focus', '- Guest access to PROD this week (Oct 24)'].join('\n')

const fake = createFakeSupabase((q: FakeQuery): FakeResult => {
  if (q.table === 'member' && q.columns === 'id, display_name') return { data: { id: 'm-1', display_name: 'Ana' }, error: null }
  if (q.table === 'document' && eqValue(q, 'kind') === 'now') {
    if (db.noteError) return { data: null, error: { message: db.noteError } }
    return {
      data: db.note ? { id: 'doc-now', workspace_id: 'ws-1', created_by: 'm-1', content: db.note.content, revision: db.note.revision, frontmatter: { now: { tracks: [] } }, updated_at: '2026-10-26T19:10:00.000Z' } : null,
      error: null,
    }
  }
  if (q.table === 'chat_conversations' && q.columns === 'is_home') return { data: { is_home: db.isHome }, error: null }
  return { data: null, error: null }
})
db.client = fake.client as SupabaseClient

const claims = (over: Partial<ChatRunTokenClaims> = {}): ChatRunTokenClaims => ({
  conversationId: 'conv-1',
  workspaceId: 'ws-1',
  userId: 'user-1',
  exp: Date.now() + 60_000,
  ...over,
})

import { OWN_AGENT_JOB_ENGINES } from '@/lib/ai/jobs/catalog'
import { OWN_AGENT_LABELS } from '@/lib/ai/jobs/own-agent'
import { buildChatSystemPrompt } from '@/lib/ai/chat-system-prompt'

const turn = { systemContext: { timeZone: 'America/New_York', attachedNoteIds: ['n1'] } as never }
const typed = () => claims({ server: 'home_turn', homeTurnReason: 'app_message' } as never)

beforeEach(() => {
  vi.clearAllMocks()
  db.note = { content: NOTE, revision: 7 }
  db.isHome = true
})

describe.each(OWN_AGENT_JOB_ENGINES)('rebuildChatSpec for %s', (engine) => {
  const label = `${OWN_AGENT_LABELS[engine]} on Studio Mac`

  it('has every section our models have for the message, the Now file included', async () => {
    const ours = await rebuildChatSpec(claims(), turn, { splitTurnContext: true })
    const own = await rebuildChatSpec(typed(), turn, { ownAgent: { label } })
    const names = (s: typeof ours) => s.turnContext?.map((x) => x.key)
    // `recent` is the thread's last words, which its brief carries whole.
    expect(names(ours)).toContain('recent')
    expect(names(own)).toEqual(names(ours)?.filter((k) => k !== 'recent'))
    expect(own.turnContext?.find((s) => s.key === 'now')?.markdown).toContain('Guest access to PROD')
    expect(own).not.toHaveProperty('turnContextHeld')
    expect(own.systemPrompt).toContain('SYSTEM_PROMPT')
    expect(vi.mocked(buildChatSystemPrompt).mock.calls[1][0]).toMatchObject({ systemContext: turn.systemContext, webAccess: 'never' })
  })

  it('gets the Now file in the home thread’s own channels, never in one other people read', async () => {
    const from = (surface: 'sms' | 'slack' | 'team_chat') => rebuildChatSpec(claims({ server: 'channel_turn', surface }), {}, { ownAgent: { label } })
    expect((await from('sms')).turnContext?.map((s) => s.key)).toContain('now')
    for (const isHome of [false, null]) {
      db.isHome = isHome
      for (const surface of ['slack', 'team_chat'] as const) {
        const spec = await from(surface)
        expect(JSON.stringify(spec), surface).not.toContain('Guest access to PROD')
        expect(spec).not.toHaveProperty('turnContextHeld')
      }
    }
  })

  it('is told what it runs on, never our model’s name or our helpers', async () => {
    const own = await rebuildChatSpec(typed(), turn, { ownAgent: { label } })
    expect(own.systemPrompt.startsWith(`You are running on ${label}`)).toBe(true)
    expect(own.systemPrompt).toContain('searching or reading the web')
    expect(own.systemPrompt).not.toMatch(/start_helper|active model|\bgemini|\bgpt-/i)
  })
})

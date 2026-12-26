/**
 * `get_job_brief` for a main-agent turn on the person's own Claude Code
 * (own-agent-turn-brief.ts): the main agent's own instructions for the turn's
 * principal, the thread so far (bounded), the turn's message, and how to
 * answer. Scoped to the session's own person, workspace and turn.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const primers = { home: null as string | null, ordinary: null as string | null }
vi.mock('../conversation-history', () => ({
  renderHomePrimer: async () => primers.home,
  renderConversationPrimer: async () => primers.ordinary,
  renderMessagesSince: async () => null,
}))

import { chatTurnBrief as brief_, chatTurnFollowUp, renderSections, standingInstructions } from '../own-agent-turn-brief'
import { HOME_TURN_PRIMER_MAX_CHARS } from '../home-turn-server'
import { chatTurnHowToAnswer } from '@/lib/local-agent/background-tools'
import type { ChatTurnBackgroundBody } from '@/lib/local-agent/agent-access'

type Row = Record<string, unknown>
// The standing instructions and the person's facts left out, but where a test is about them.
const chatTurnBrief = (db: ReturnType<typeof memoryDb>, b: ChatTurnBackgroundBody, deps: Parameters<typeof brief_>[2]) => brief_(db, b, { standing: async () => '', about: async () => '', ...deps })
let tables: Record<string, Row[]>

const body = (over: Partial<ChatTurnBackgroundBody['session']> = {}): ChatTurnBackgroundBody =>
  ({
    background: true,
    subject: 'chat_turn',
    claims: {} as never,
    session: {
      id: 'sess-1', userId: 'user-1', workspaceId: 'ws-1', worker: 'codex', job: 'main_messages', conversationId: 'home-1', turnId: 't1',
      startedBy: 'user-1', request: '[YOUR MESSAGE · t1] The person wrote to you in the app’s chat:\nwhat’s on today?', createdAt: '2026-12-06T10:00:00Z',
      startWords: [], deviceName: 'Mac', ...over,
    },
  }) as ChatTurnBackgroundBody

beforeEach(() => {
  tables = { home_turn: [{ id: 't1', conversation_id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', reason: 'app_message' }] }
  primers.home = 'HOME PRIMER'
  primers.ordinary = 'ORDINARY PRIMER'
})

describe('chatTurnBrief', () => {
  it('an in-app message: the home_turn principal with reason app_message, the thread, the message, how to answer', async () => {
    const rebuild = vi.fn(async () => ({ systemPrompt: 'MAIN AGENT PROMPT' }))
    const brief = await chatTurnBrief(memoryDb(tables), body(), { rebuild })
    expect(rebuild).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'home-1', userId: 'user-1', workspaceId: 'ws-1', server: 'home_turn', homeTurnReason: 'app_message' }), {}, { label: 'Codex on Mac' })
    expect(brief).toEqual({
      instructions: 'MAIN AGENT PROMPT',
      context: '',
      conversation: 'HOME PRIMER',
      message: body().session.request,
      how_to_answer: chatTurnHowToAnswer('main_messages'),
    })
  })

  it('a text message: the channel_turn principal with its channel', async () => {
    tables.home_turn[0].reason = 'text'
    const rebuild = vi.fn(async () => ({ systemPrompt: 'P' }))
    await chatTurnBrief(memoryDb(tables), body(), { rebuild })
    expect(rebuild).toHaveBeenCalledWith(expect.objectContaining({ server: 'channel_turn', surface: 'sms' }), {}, { label: 'Codex on Mac' })
  })

  it('a scheduled turn: how to answer allows [quiet]', async () => {
    tables.home_turn[0].reason = 'digest'
    const brief = await chatTurnBrief(memoryDb(tables), body({ job: 'main_scheduled' }), { rebuild: async () => ({ systemPrompt: 'P' }) })
    expect(brief?.how_to_answer).toContain('[quiet]')
  })

  it('the home primer too long: the ordinary one; both too long or failing: no conversation', async () => {
    primers.home = 'x'.repeat(HOME_TURN_PRIMER_MAX_CHARS + 1)
    const rebuild = async () => ({ systemPrompt: 'P' })
    expect((await chatTurnBrief(memoryDb(tables), body(), { rebuild }))?.conversation).toBe('ORDINARY PRIMER')
    primers.ordinary = 'y'.repeat(HOME_TURN_PRIMER_MAX_CHARS + 1)
    expect((await chatTurnBrief(memoryDb(tables), body(), { rebuild }))?.conversation).toBe('')
  })

  it('reads only the session’s own turn: another person’s, another workspace’s or an unknown one is null', async () => {
    const rebuild = vi.fn(async () => ({ systemPrompt: 'P' }))
    expect(await chatTurnBrief(memoryDb(tables), body({ userId: 'user-2' }), { rebuild })).toBeNull()
    expect(await chatTurnBrief(memoryDb(tables), body({ workspaceId: 'ws-2' }), { rebuild })).toBeNull()
    expect(await chatTurnBrief(memoryDb(tables), body({ conversationId: 'other' }), { rebuild })).toBeNull()
    expect(await chatTurnBrief(memoryDb(tables), body({ turnId: 'nope' }), { rebuild })).toBeNull()
    tables.home_turn[0].reason = 'not_a_reason'
    expect(await chatTurnBrief(memoryDb(tables), body(), { rebuild })).toBeNull()
    expect(rebuild).not.toHaveBeenCalled()
  })
})

describe('chatTurnBrief: what our models have too', () => {
  const said = (id: string, context?: Row) => ({ conversation_id: 'home-1', user_id: 'user-1', role: 'user', ui_message_id: id, created_at: id, ui_message: { metadata: { handed_over: true, ...(context ? { handed_context: context } : {}) } } })

  it('the standing instructions eve gives them, then the turn’s prompt, then what the person told us about themselves', async () => {
    const standing = await standingInstructions()
    expect(standing.startsWith('# Who you are')).toBe(true)
    const brief = await chatTurnBrief(memoryDb(tables), body(), { rebuild: async () => ({ systemPrompt: 'PROMPT' }), standing: standingInstructions, about: async () => 'ABOUT THEM' })
    expect(brief?.instructions).toBe(`${standing}\n\nPROMPT\n\nABOUT THEM`)
  })

  it('what they had open or attached, and the turn’s sections in the frame the instructions explain', async () => {
    tables.home_turn[0].text_message_ids = ['m1']
    tables.chat_messages = [said('m1', { attachedNoteIds: ['n1'] })]
    const rebuild = vi.fn(async () => ({ systemPrompt: 'P', turnContext: [{ key: 'now', markdown: 'NOW FILE' }, { key: 'attachments', markdown: 'THE NOTE' }] }))
    const brief = await chatTurnBrief(memoryDb(tables), body(), { rebuild })
    expect(rebuild).toHaveBeenCalledWith(expect.anything(), { systemContext: { attachedNoteIds: ['n1'] } }, { label: 'Codex on Mac' })
    expect(brief?.context).toMatch(/^<turn-context id="([0-9a-f]{12})">\n<section key="now">\nNOW FILE\n<\/section>\n<section key="attachments">\nTHE NOTE\n<\/section>\n<\/turn-context id="\1">$/)
    expect(renderSections([])).toBe('')
  })

  describe('the next message of an open session', () => {
    const rebuild = vi.fn(async () => ({ systemPrompt: 'P', turnContext: [{ key: 'now', markdown: 'NOW FILE' }, { key: 'view', markdown: 'THE DEAL PAGE' }] }))
    const next = (context?: Row, before?: Row) => {
      rebuild.mockClear()
      tables.home_turn = [{ id: 't1', conversation_id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', reason: 'app_message', status: 'done', message_written: true, text_message_ids: ['m1'], created_at: '2026-12-06T10:00:00Z' }]
      tables.chat_messages = [said('m1', before), said('m2', context)]
      return chatTurnFollowUp(memoryDb(tables), { conversationId: 'home-1', userId: 'user-1', workspaceId: 'ws-1', lastTurnId: 't1', carried: ['m2'], update: 'what about this?', label: 'Codex on Mac' }, { rebuild })
    }

    it('is told what they have open now, and only that', async () => {
      const text = await next({ attachedDealIds: ['d1'] })
      expect(text).toContain('THE DEAL PAGE')
      expect(text).not.toContain('NOW FILE')
      expect(text!.indexOf('THE DEAL PAGE')).toBeLessThan(text!.indexOf('what about this?'))
    })

    it('costs nothing more when nothing changed, and says when nothing is open any more', async () => {
      expect(await next({ timeZone: 'UTC' })).not.toContain('open or attached')
      expect(await next({ attachedDealIds: ['d1'] }, { attachedDealIds: ['d1'] })).not.toContain('THE DEAL PAGE')
      expect(await next({ timeZone: 'UTC' }, { attachedDealIds: ['d1'] })).toContain('Nothing is open or attached with this message.')
      expect(rebuild).not.toHaveBeenCalled()
    })
  })
})

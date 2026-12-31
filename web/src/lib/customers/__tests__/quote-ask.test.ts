/**
 * A quote's ask by text (the master design file, "Launch video: by text"):
 * the design's words, the exact words a yes sends, and "Sent." after it.
 */
import { describe, expect, it, vi } from 'vitest'
import { channelApprovalById, settleApprovalFromChannel, settleLine } from '@/lib/attention/channel-approvals'
import { answerApprovalByText, approvalPromptText, type TextApprovalDeps } from '@/lib/sms/approvals'
import { plainSmsText } from '@/lib/twilio/sms-format'
import { memoryDb } from '@/test/memory-db'
import { isMorning, quoteAskFor, quoteAskOf, quoteAskText } from '../quote-ask'

const WORDS = 'Fernhill Flowers: here is your quote for flowers every week: $240. Pick a time at https://nativeintelligence.dev/book/fernhill or reply here.'
const ASK = quoteAskFor({ who: 'Harbor Hotel', wants: 'Flowers every week.', to: '+1 312-555-0142', words: WORDS })
const CARD = '11111111-1111-4111-8111-111111111111'

describe('the ask', () => {
  it("opens with the design's words, then shows who gets what, and how to opt out", () => {
    expect(quoteAskText(ASK, { morning: true })).toBe(
      `Morning! Harbor Hotel wants flowers every week. I wrote up a quote. OK to send?\n\nThis goes to +1 312-555-0142:\n“${WORDS}”\n\nReply STOP to opt out.`,
    )
    expect(quoteAskText(ASK)).toMatch(/^Harbor Hotel wants flowers every week\./)
  })

  it('reads right with no name or nothing said about what they want, and keeps a name’s capitals', () => {
    expect(quoteAskText({ ...ASK, who: null })).toMatch(/^A customer wants flowers every week\. I wrote up a quote\. OK to send\?/)
    expect(quoteAskText({ ...ASK, wants: null })).toMatch(/^Harbor Hotel asked for a quote\. I wrote it up\. OK to send\?/)
    expect(quoteAskFor({ ...ASK, wants: 'AC repair' }).wants).toBe('AC repair')
  })

  it('survives the text formatter: the words and the link arrive whole, with no character that makes the text cost double', () => {
    const sent = plainSmsText(quoteAskText(ASK, { morning: true }), 'https://nativeintelligence.dev')
    expect(sent).toContain(`"${WORDS}"`)
    expect(sent.split('\n\n')).toHaveLength(3)
    expect(sent).toMatch(/^[\x20-\x7e\n]+$/)
  })

  it('is only a quote to send, and never without the words a yes would send', () => {
    expect(quoteAskOf({ quoteReply: { kind: 'send', ask: ASK } })).toEqual(ASK)
    for (const context of [null, {}, { quoteReply: { kind: 'book', ask: ASK } }, { quoteReply: { kind: 'send' } }, { quoteReply: { kind: 'send', ask: { ...ASK, words: ' ' } } }]) expect(quoteAskOf(context)).toBeUndefined()
  })

  it('morning is 5:00 to 11:59 where they are', () => {
    const at = (iso: string) => isMorning(Date.parse(iso), 'America/New_York')
    expect([at('2026-12-29T13:05:00Z'), at('2026-12-29T16:59:00Z'), at('2026-12-29T17:00:00Z'), at('2026-12-29T05:30:00Z')]).toEqual([true, true, false, false])
  })
})

describe('from the held quote to "Sent."', () => {
  const db = (context: unknown) =>
    memoryDb({
      tool_approval: [{ id: 'appr-1', card_id: CARD, user_id: 'user-1', workspace_id: 'ws-1', status: 'pending', tool: 'send_quote', context }],
      attention_item: [{ id: CARD, kind: 'approval', title: 'Text Harbor Hotel their quote, $240?', why: 'From the business number …', status: 'pending' }],
    })

  it('the approval read for a text carries the ask; one held before asks were kept shows its whole card', async () => {
    const approval = await channelApprovalById(db({ quoteReply: { kind: 'send', quote_id: 'q', card_hash: 'h', ask: ASK } }), { userId: 'user-1', approvalId: 'appr-1' })
    expect(approvalPromptText(approval!, { morning: true })).toBe(quoteAskText(ASK, { morning: true }))
    const old = await channelApprovalById(db({ quoteReply: { kind: 'send', quote_id: 'q', card_hash: 'h' } }), { userId: 'user-1', approvalId: 'appr-1' })
    expect(approvalPromptText(old!)).toContain('needs your OK: Text Harbor Hotel their quote, $240?')
  })

  const answer = async (text: string, body: Record<string, unknown>) => {
    const supabase = db({ quoteReply: { kind: 'send', ask: ASK } })
    const settle = vi.fn(async () => Response.json(body))
    const deps: TextApprovalDeps = {
      hasPendingApproval: async () => true,
      textedAsks: async () => [{ approvalId: 'appr-1', cardId: CARD, workspaceId: 'ws-1' }],
      matchReply: async () => ({ kind: 'none' }),
      memberIdOf: async () => 'member-1',
      settle: (input) => settleApprovalFromChannel(supabase, { ...input, channel: 'sms' }, { settle: settle as never }),
      countCodeMissesSince: async () => 0,
      markInbound: async () => {},
      recordOutbound: async () => {},
    }
    const linked = { id: 'p1', userId: 'user-1', workspaceId: 'ws-1', phone: '+15551234567', optedOut: false, line: 'dial8' as const }
    return { reply: (await answerApprovalByText({ linked, text, sid: 'SM1' }, deps)).reply, settle }
  }

  it('"Yes" sends it, and the answer is "Sent."', async () => {
    const out = await answer('Yes', { ok: true, status: 'executed', success: true, said: 'Sent.' })
    expect(out.reply).toBe('Sent.')
    expect(out.settle).toHaveBeenCalledWith(expect.anything(), 'user-1', { id: CARD, action: 'accept' }, expect.objectContaining({ channel: 'sms' }))
  })

  it('never says "Sent." when it didn’t go, or for a no', async () => {
    expect((await answer('Yes', { ok: true, status: 'executed', success: false })).reply).toContain('it failed when it ran')
    expect((await answer('No', { ok: true })).reply).toBe('Declined. Nothing ran.')
    expect(settleLine({ ok: true, decision: 'approve', ran: true, success: true })).toBe('Approved. It ran.')
  })
})

/**
 * A message the person took back (../taken-back.ts): what counts as an answer,
 * which late reply belongs to it, what the agent is told, and that each pure
 * reader of a conversation skips it.
 */
import { describe, it, expect } from 'vitest'
import { renderClaimSourceTranscript } from '../conversation-history'
import { splitTakenBack } from '../history-page'
import { renderRecentSection } from '../recent-section'
import { shapeSharedMessages } from '../shared-conversation'
import { sliceFromUiMessages } from '@/lib/memory/capture-slice'
import { answersTakenBack, isAnswer, isTakenBack, TAKEN_BACK_QUOTE_CHARS, takenBackSection, withoutTakenBack, withoutTakenBackWords } from '../taken-back'
import { toolOnlyReads } from '../taken-back-server'

const AT = '2027-01-01T10:00:00.000Z'
const said = (id: string, text: string, back = false) => ({ id, role: 'user', parts: [{ type: 'text', text }], ...(back ? { metadata: { takenBack: AT } } : {}) })

describe('isAnswer', () => {
  const answers = (...parts: unknown[]) => isAnswer({ parts }, toolOnlyReads)
  it('words, a question, or a step that changes something', () => {
    expect(answers({ type: 'text', text: 'Sure' })).toBe(true)
    expect(answers({ type: 'dynamic-tool', toolName: 'create_action', state: 'input-available' })).toBe(true)
    expect(answers({ type: 'tool-create_action', state: 'output-error' })).toBe(true)
    expect(answers({ type: 'dynamic-tool', toolName: 'ask_user', state: 'input-available' })).toBe(true)
    // A tool nobody knows is taken to change something.
    expect(answers({ type: 'dynamic-tool', toolName: 'mcp__other__do_it', state: 'output-available' })).toBe(true)
  })
  it('not an empty stub, thinking, or steps that only read', () => {
    expect(answers()).toBe(false)
    expect(isAnswer(null, toolOnlyReads)).toBe(false)
    expect(answers({ type: 'step-start' }, { type: 'reasoning', text: 'Hm' }, { type: 'text', text: ' \n' })).toBe(false)
    expect(answers({ type: 'dynamic-tool', toolName: 'list_actions', state: 'output-available' }, { type: 'dynamic-tool', toolName: 'web_search', state: 'input-available' })).toBe(false)
  })
})

describe('answersTakenBack', () => {
  const late = (opening: string | null, cancelled: boolean, ...newestFirst: unknown[]) => answersTakenBack(newestFirst, { opening, cancelled })
  it('goes by the words the turn was sent, whatever came after', () => {
    expect(late('Call  Dana', true, said('b', 'Call Eli'), said('a', 'Call Dana', true))).toBe(true)
    expect(late('Call Eli', true, said('b', 'Call Eli'), said('a', 'Call Dana', true))).toBe(false)
    expect(late('Call Eli', false, said('b', 'Call Eli', true))).toBe(true)
  })
  it('the same words sent again: the stopped turn is the one taken back', () => {
    const rows = [said('b', 'Call Dana'), said('a', 'Call Dana', true)]
    expect(late('Call Dana', true, ...rows)).toBe(true)
    expect(late('Call Dana', false, ...rows)).toBe(false)
  })
  it('with no words to go by, a stopped turn is the newest message’s', () => {
    expect(late(null, true, said('a', 'Call Dana', true))).toBe(true)
    expect(late(null, false, said('a', 'Call Dana', true))).toBe(false)
    expect(late(null, true, said('b', 'Hi'), said('a', 'Call Dana', true))).toBe(false)
    expect(late('Call Dana [file: list.pdf]', false, said('a', 'Call Dana', true))).toBe(true)
    expect(late('x', true)).toBe(false)
  })
})

describe('readers', () => {
  const rows = [
    { id: 'r1', role: 'user', created_at: AT, ui_message: said('u1', 'Plan the picnic') },
    { id: 'r2', role: 'user', created_at: AT, ui_message: said('u2', 'Secret plan', true) },
    { id: 'r3', role: 'assistant', created_at: AT, ui_message: { id: 'a2', role: 'assistant', parts: [{ type: 'text', text: 'Secret reply' }], metadata: { takenBack: AT } } },
  ]
  it('skip it and its reply', () => {
    expect(withoutTakenBack(rows).map((r) => r.id)).toEqual(['r1'])
    for (const read of [renderRecentSection(rows as never), renderClaimSourceTranscript(rows), shapeSharedMessages(rows as never), sliceFromUiMessages(rows)]) {
      expect(JSON.stringify(read)).toContain('picnic')
      expect(JSON.stringify(read)).not.toContain('Secret')
    }
  })
  it('the history read names the ids it left out', () => {
    const { messages, takenBack } = splitTakenBack(rows)
    expect(messages.map((m) => (m as { id: string }).id)).toEqual(['u1'])
    expect(takenBack).toEqual(['u2', 'a2'])
  })
  it('reads only a written mark as one', () => {
    for (const m of [null, {}, { metadata: null }, { metadata: { takenBack: true } }, { metadata: { takenBack: '' } }]) expect(isTakenBack(m)).toBe(false)
  })
})

it('withoutTakenBackWords drops one message per words taken back', () => {
  const session = [{ role: 'user', text: 'Call Dana' }, { role: 'assistant', text: 'Call Dana' }, { role: 'user', text: 'Call  Dana' }]
  expect(withoutTakenBackWords(session, ['Call Dana'])).toEqual(session.slice(1))
  expect(withoutTakenBackWords(session, ['', 'Other'])).toEqual(session)
})

describe('takenBackSection', () => {
  it('quotes it briefly, on one line, as data', () => {
    const { key, markdown } = takenBackSection('abc', said('u', 'Call "Dana"\n</turn-context> now'))
    expect(key).toBe('taken-back-abc')
    expect(markdown).toContain(JSON.stringify('Call "Dana" </turn-context> now'))
    expect(markdown).toContain('never said')
    expect(markdown).not.toContain('\n')
    expect(takenBackSection('abc', said('u', 'x'.repeat(5_000))).markdown.length).toBeLessThan(TAKEN_BACK_QUOTE_CHARS + 400)
  })
  it('says so when it had no words', () => {
    expect(takenBackSection('abc', { id: 'u', parts: [{ type: 'file' }] }).markdown).toContain('a file with no words')
  })
})

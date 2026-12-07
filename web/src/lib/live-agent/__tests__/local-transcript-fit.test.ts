/**
 * Whether the after-meeting pass fits the model on the person's computer, and
 * if not, its parts (local-transcript-fit.ts): the 2026-12-07 finding was a
 * one-hour meeting cut to a 32K window without a word.
 */
import { describe, it, expect } from 'vitest'
import {
  CONDENSE_WINDOW_CAP_TOKENS,
  LOCAL_BATCH_OUTPUT_RESERVE_TOKENS,
  LOCAL_BATCH_OVERHEAD_TOKENS,
  MAX_PARTS,
  MIN_PART_OUTPUT_TOKENS,
  MIN_TRANSCRIPT_BUDGET_TOKENS,
  PART_OUTPUT_CAP_TOKENS,
  batchMessageFits,
  condensePartMessage,
  estimateTokens,
  partWordLimit,
  planLocalBatchFit,
  promptClearlyExceeds,
  splitTranscript,
  transcriptBudget,
} from '../local-transcript-fit'
import { LOCAL_WINDOW_TOKENS } from '@/lib/eve/utility/spec'

/** A made-up meeting: `n` lines of ~69 characters, numbered so order can be checked. */
function meeting(n: number): string {
  const speakers = ['Dana Pike', 'Omar Reyes', 'Lena Ford']
  return Array.from({ length: n }, (_, i) =>
    `${speakers[i % 3]}: line ${String(i).padStart(5, '0')} about the Fernhill launch plan and its dates.`,
  ).join('\n')
}

describe('the numbers', () => {
  it('estimates 3 characters a token, rounding up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abc')).toBe(1)
    expect(estimateTokens('abcd')).toBe(2)
  })

  it('a 32K window leaves 10K for the transcript; never under the floor', () => {
    expect(LOCAL_BATCH_OVERHEAD_TOKENS).toBe(18_000)
    expect(LOCAL_BATCH_OUTPUT_RESERVE_TOKENS).toBe(4_000)
    expect(transcriptBudget(32_000)).toBe(10_000)
    expect(transcriptBudget(65_536)).toBe(43_536)
    expect(transcriptBudget(8_000)).toBe(MIN_TRANSCRIPT_BUDGET_TOKENS)
  })

  it('the condensing call is bounded to the utility agent’s window for a computer', () => {
    expect(CONDENSE_WINDOW_CAP_TOKENS).toBe(LOCAL_WINDOW_TOKENS)
  })

  it('the message checks: the batch counts its overhead and answer, other turns only their size', () => {
    const msg = 'x'.repeat(30_000) // 10K tokens
    expect(batchMessageFits(msg, 32_000)).toBe(true)
    expect(batchMessageFits(msg + 'x', 32_000)).toBe(false)
    expect(promptClearlyExceeds(msg, 10_000)).toBe(false)
    expect(promptClearlyExceeds(msg + 'x', 10_000)).toBe(true)
  })
})

describe('splitTranscript', () => {
  it('nothing in, no parts; a short one is one part, untouched', () => {
    expect(splitTranscript('  \n ', 1000)).toEqual([])
    expect(splitTranscript('Dana Pike: hi\nOmar Reyes: hello', 1000)).toEqual(['Dana Pike: hi\nOmar Reyes: hello'])
  })

  it('cuts on line boundaries only, keeps every line in order, and keeps each part within its size', () => {
    const text = meeting(2_000) // ~138K characters, ~46K tokens
    const parts = splitTranscript(text, 16_000)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('\n')).toBe(text)
    for (const p of parts) {
      expect(estimateTokens(p)).toBeLessThanOrEqual(16_000)
      expect(p.split('\n').every((line) => /^\w+ \w+: line \d{5} /.test(line))).toBe(true)
    }
  })

  it('parts are as even as possible', () => {
    const parts = splitTranscript(meeting(2_000), 16_000)
    const sizes = parts.map((p) => p.length)
    // Within one line (~69 characters) of each other, give or take the joining newline.
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(200)
  })

  it('a single over-long line is cut into pieces, in order, and only that line', () => {
    const long = 'Lena Ford: ' + 'budget '.repeat(3_000) // ~21K characters
    const text = `Dana Pike: first\n${long}\nOmar Reyes: last`
    const parts = splitTranscript(text, 2_000)
    expect(parts.join('\n').replace(/\n/g, '')).toBe(text.replace(/\n/g, ''))
    for (const p of parts) expect(estimateTokens(p)).toBeLessThanOrEqual(2_000)
    expect(parts[0].startsWith('Dana Pike: first\n')).toBe(true)
    expect(parts[parts.length - 1].endsWith('\nOmar Reyes: last')).toBe(true)
  })
})

describe('planLocalBatchFit', () => {
  it('a meeting within the budget fits, notes and context counted', () => {
    expect(planLocalBatchFit({ transcript: meeting(100), userNotes: '', window: 32_000 })).toEqual({ fits: true })
    // ~9K tokens of transcript fits alone, not with 2K of context beside it.
    const t = 'x'.repeat(27_000)
    expect(planLocalBatchFit({ transcript: t, userNotes: '', window: 32_000 }).fits).toBe(true)
    expect(planLocalBatchFit({ transcript: t, userNotes: '', window: 32_000, contextTokens: 2_000 }).fits).toBe(false)
    expect(planLocalBatchFit({ transcript: t, userNotes: 'n'.repeat(6_000), window: 32_000 }).fits).toBe(false)
  })

  it('a one-hour meeting on 32K: even parts of at most 16K, each share within what is left', () => {
    const transcript = meeting(1_400) // ~97K characters, ~32K tokens
    const plan = planLocalBatchFit({ transcript, userNotes: 'Dana: send the deck by Friday', window: 32_000, contextTokens: 1_500 })
    if (plan.fits || plan.tooLong) throw new Error('expected parts')
    expect(plan.parts.length).toBe(3)
    expect(plan.parts.join('\n')).toBe(transcript)
    for (const p of plan.parts) expect(estimateTokens(p)).toBeLessThanOrEqual(16_000)
    const room = transcriptBudget(32_000) - estimateTokens('Dana: send the deck by Friday') - 1_500 - 200
    expect(plan.perPartTokens).toBe(Math.floor((room - 3 * 20) / 3))
    expect(plan.perPartTokens * plan.parts.length).toBeLessThanOrEqual(room)
  })

  it('a larger window reads more at once, but a part never passes half of the condensing window', () => {
    const transcript = meeting(3_000) // ~69K tokens
    const plan = planLocalBatchFit({ transcript, userNotes: '', window: 65_536 })
    if (plan.fits || plan.tooLong) throw new Error('expected parts')
    for (const p of plan.parts) expect(estimateTokens(p)).toBeLessThanOrEqual(16_000)
    expect(plan.perPartTokens).toBeLessThanOrEqual(PART_OUTPUT_CAP_TOKENS)
  })

  it('too long: more than eight parts', () => {
    const transcript = meeting(6_000) // ~138K tokens: 10 parts
    expect(planLocalBatchFit({ transcript, userNotes: '', window: 32_000 })).toEqual({ fits: false, tooLong: true })
    expect(MAX_PARTS).toBe(8)
  })

  it('too long: a share under the minimum', () => {
    // 4 parts on 32K: with 6K of context each gets 930; with 7.5K, 555 (under 600).
    const transcript = meeting(2_400)
    const ok = planLocalBatchFit({ transcript, userNotes: '', window: 32_000, contextTokens: 6_000 })
    expect(ok).toMatchObject({ fits: false, perPartTokens: 930 })
    const plan = planLocalBatchFit({ transcript, userNotes: '', window: 32_000, contextTokens: 7_500 })
    expect(plan).toEqual({ fits: false, tooLong: true })
    expect(MIN_PART_OUTPUT_TOKENS).toBe(600)
  })

  it('the person’s notes go in whole; notes that leave no room make it too long', () => {
    const transcript = meeting(1_000)
    const notes = 'Omar: call the printer. '.repeat(1_200) // ~9.6K tokens
    expect(planLocalBatchFit({ transcript, userNotes: notes, window: 32_000 })).toEqual({ fits: false, tooLong: true })
  })
})

describe('the condensing words', () => {
  it('a part’s word limit keeps its notes’ estimate within its share', () => {
    expect(partWordLimit(2_000)).toBe(900)
    // ~6 characters a word → 2 tokens: 900 words ≈ 1,800 estimated tokens.
    expect(estimateTokens('word '.repeat(partWordLimit(2_000)))).toBeLessThanOrEqual(2_000)
  })

  it('each part says which of how many it is', () => {
    expect(condensePartMessage('Dana Pike: hi', 1, 3)).toBe('Part 2 of 3 of the meeting transcript:\n\nDana Pike: hi')
  })
})

/**
 * Condensing a long meeting on the person's computer (local-batch-condense.ts):
 * one meeting_condense call per part, in order, pinned to the computer, inside
 * one budget; any failure is a reason, never notes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  answer: (args: Record<string, unknown>): Promise<{ text: string }> => Promise.resolve({ text: `notes of ${String((args.params as Record<string, string>).part)}` }),
}))
vi.mock('@/lib/eve/utility/run-utility', () => ({
  runUtilityTask: (args: Record<string, unknown>) => {
    h.calls.push(args)
    return h.answer(args)
  },
}))

import { condenseTranscriptOnComputer, CONDENSE_TOTAL_MS, MIN_PART_MS } from '../local-batch-condense'
import { MEETING_CONDENSE_LOCAL_TIMEOUT_MS } from '@/lib/eve/utility/spec'

const MAC = 'local-model/aa000000-0000-4000-8000-0000000000a1'
const base = { parts: ['Dana Pike: one', 'Omar Reyes: two', 'Lena Ford: three'], perPartTokens: 2_000, model: MAC, workspaceId: 'ws-1', userId: 'user-1' }

beforeEach(() => {
  h.calls = []
  h.answer = (args) => Promise.resolve({ text: `notes of ${String((args.params as Record<string, string>).part)}` })
})

describe('condenseTranscriptOnComputer', () => {
  it('one call per part, in order, pinned to the computer, each saying which part it is', async () => {
    let running = 0
    let most = 0
    h.answer = async (args) => {
      running++
      most = Math.max(most, running)
      await new Promise((r) => setTimeout(r, 1))
      running--
      return { text: `  notes of ${String((args.params as Record<string, string>).part)}  ` }
    }
    const out = await condenseTranscriptOnComputer(base)
    expect(out).toMatchObject({ ok: true, notes: ['notes of 1', 'notes of 2', 'notes of 3'] })
    expect(most).toBe(1)
    expect(h.calls.map((c) => c.kind)).toEqual(['meeting_condense', 'meeting_condense', 'meeting_condense'])
    expect(h.calls.every((c) => c.model === MAC && c.userId === 'user-1' && c.workspaceId === 'ws-1')).toBe(true)
    expect(h.calls[1].params).toEqual({ part: '2', parts: '3', words: '900' })
    expect(h.calls[1].message).toBe('Part 2 of 3 of the meeting transcript:\n\nOmar Reyes: two')
    expect(h.calls[0].timeoutMs).toBe(Math.min(CONDENSE_TOTAL_MS, MEETING_CONDENSE_LOCAL_TIMEOUT_MS))
  })

  it('a part that fails stops it with the reason; later parts never run', async () => {
    h.answer = async (args) => {
      if ((args.params as Record<string, string>).part === '2') throw new Error('[utility] meeting_condense session failed')
      return { text: 'ok' }
    }
    const out = await condenseTranscriptOnComputer(base)
    expect(out).toMatchObject({ ok: false, partsDone: 1 })
    expect(!out.ok && out.reason).toContain('part 2 of 3 failed')
    expect(h.calls).toHaveLength(2)
  })

  it('an empty answer is a failure, not an empty part', async () => {
    h.answer = async () => ({ text: '   ' })
    const out = await condenseTranscriptOnComputer(base)
    expect(out).toMatchObject({ ok: false, partsDone: 0 })
  })

  it('the budget: each part gets what is left, and none starts with too little', async () => {
    let t = 0
    const now = () => t
    h.answer = async () => {
      t += 100_000
      return { text: 'ok' }
    }
    const out = await condenseTranscriptOnComputer({ ...base, totalMs: 230_000, now })
    expect(h.calls.map((c) => c.timeoutMs)).toEqual([230_000, 130_000, 30_000])
    expect(out.ok).toBe(true)
    t = 0
    h.calls = []
    const short = await condenseTranscriptOnComputer({ ...base, totalMs: 200_000 + MIN_PART_MS - 1, now })
    expect(short).toMatchObject({ ok: false, partsDone: 2 })
    expect(!short.ok && short.reason).toContain('ran out of time')
    expect(h.calls).toHaveLength(2)
  })
})

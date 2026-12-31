/**
 * `get_job_brief` in parts (brief-parts.ts): each coding agent is handed only
 * what it gives its model in one tool result, and nothing is lost on the way.
 */
import { describe, expect, it, vi } from 'vitest'
import { OWN_AGENT_JOB_ENGINES, OWN_AGENT_WORKER } from '@/lib/ai/jobs/catalog'
import { briefPart, briefParts, readableResultBytes, type BriefPart } from '../brief-parts'

const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length
const brief = { instructions: 'You are their agent. "Quoted" lines,\nand é, 漢字 and 😀.\n'.repeat(700), context: '', conversation: 'They said: hello\n'.repeat(900), message: 'and tomorrow?', how_to_answer: 'Finish with the reply.' }

describe('readableResultBytes', () => {
  it('today’s app: what the real programs kept; the next one raises Claude Code and Codex', () => {
    expect(readableResultBytes('claude-code', '0.2.126')).toBeLessThan(50_000)
    expect(readableResultBytes('codex', '0.2.126')).toBeLessThan(12_000)
    expect(readableResultBytes('claude-code', '0.2.127')).toBeGreaterThan(200_000)
    expect(readableResultBytes('codex', '0.2.127')).toBeGreaterThan(200_000)
    for (const v of ['0.2.126', '0.2.127', null]) expect(readableResultBytes('copilot', v)).toBeLessThan(19_000)
  })

  it('an agent nobody measured gets the smallest', () => {
    expect(readableResultBytes('someone-new', '9.9.9')).toBe(readableResultBytes('codex', null))
  })
})

describe('briefParts', () => {
  it('one that fits goes as it is', () => {
    const small = { instructions: 'x', message: 'hi' }
    expect(briefParts(small, 11_000)).toEqual([small])
  })

  it.each(OWN_AGENT_JOB_ENGINES)('%s: every part fits, the first says to read the others, and together they are the brief', (engine) => {
    for (const app of ['0.2.126', '0.2.127']) {
      const max = readableResultBytes(OWN_AGENT_WORKER[engine], app)
      const parts = briefParts(brief, max) as BriefPart[]
      for (const p of parts) expect(size(p)).toBeLessThanOrEqual(max)
      if (parts.length === 1) {
        expect(parts[0]).toBe(brief)
        continue
      }
      expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i + 1))
      expect(parts[0].read_next).toContain('call get_job_brief again')
      const text = parts.map((p) => p.text).join('')
      for (const field of ['instructions', 'conversation', 'message', 'how_to_answer'] as const) expect(text).toContain(`# ${field}\n${brief[field]}`)
    }
  })

  it('splits text with no line ends too, never inside a character', () => {
    const parts = briefParts({ instructions: '😀'.repeat(9_000) }, 11_000) as BriefPart[]
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.map((p) => p.text).join('')).toBe(`# instructions\n${'😀'.repeat(9_000)}`)
    for (const p of parts) expect(p.text.isWellFormed()).toBe(true)
  })
})

describe('briefPart', () => {
  const codex = { worker: 'codex', appVersion: '0.2.126' }

  it('hands over the parts of one brief, read once', async () => {
    let n = 0
    const read = vi.fn(async () => ({ ...brief, message: `reading ${++n}` }))
    const first = (await briefPart({ key: 'a', input: {}, ...codex }, read)) as BriefPart
    const texts = [first.text]
    for (let p = 2; p <= first.parts; p++) texts.push(((await briefPart({ key: 'a', input: { part: p }, ...codex }, read)) as BriefPart).text)
    expect(read).toHaveBeenCalledTimes(1)
    expect(texts.join('')).toContain('reading 1')
    // Asked for from the start: a new reading.
    await briefPart({ key: 'a', input: {}, ...codex }, read)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('another job’s parts are never its own; a part there isn’t says so; no brief is null', async () => {
    await briefPart({ key: 'b', input: {}, ...codex }, async () => brief)
    const other = (await briefPart({ key: 'c', input: { part: 2 }, ...codex }, async () => ({ ...brief, instructions: 'C'.repeat(30_000) }))) as BriefPart
    expect(other.text).toContain('CCCC')
    expect(((await briefPart({ key: 'b', input: { part: 90 }, ...codex }, async () => brief)) as BriefPart).text).toContain('There is no part 90')
    expect(await briefPart({ key: 'd', input: {}, ...codex }, async () => null)).toBeNull()
  })
})

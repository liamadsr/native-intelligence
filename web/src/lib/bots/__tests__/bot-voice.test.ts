/**
 * Each agent's voice (lib/bots/bot-voice.ts), the pure answers.
 *
 * ownVoice, an agent on its own, dealt from its id:
 *   • deterministic, and spread over every voice;
 *   • no voices, no answer; a duplicate or empty voice id counts for nothing.
 *
 * voicesForCrew, the agents a person sees together, oldest first:
 *   • no two share a voice while there are enough to go round; past that they
 *     share as evenly as they can;
 *   • an agent keeps its own voice unless an earlier one has it, and one made
 *     later never moves an earlier one;
 *   • a chosen voice wins and is taken; two may choose the same one; one this
 *     device doesn't have counts for nothing.
 *
 * voiceForAgent and automaticVoice, one agent's; chosenVoicesOf, off a roster.
 *
 * The voices are a list shaped like the desktop's: eight, the default partway
 * down.
 */
import { describe, expect, it } from 'vitest'
import { automaticVoice, chosenVoicesOf, ownVoice, voiceForAgent, voicesForCrew } from '../bot-voice'

const voice = (id: string, isDefault = false) => ({ id, name: id, description: '', default: isDefault })
const VOICES = ['aba', 'cha', 'ush', 'chichi', 'lori', 'lowli', 'tana', 'milton'].map((id) => voice(id, id === 'tana'))
const IDS = Array.from({ length: 200 }, (_, i) => `agent-${i}`)
/** Agents whose own voice is the same one, in the order they were made. */
const alike = (count: number) => IDS.filter((id) => ownVoice(id, VOICES) === ownVoice(IDS[0], VOICES)).slice(0, count)

/** How many times each voice is used. */
function uses(dealt: Iterable<string>): number[] {
  const counts = new Map(VOICES.map((v) => [v.id, 0]))
  for (const v of dealt) counts.set(v, counts.get(v)! + 1)
  return [...counts.values()]
}

describe('ownVoice', () => {
  it('is the same every time, and every voice is somebody’s', () => {
    const dealt = IDS.map((id) => ownVoice(id, VOICES))
    expect(IDS.map((id) => ownVoice(id, [...VOICES]))).toEqual(dealt)
    expect(new Set(dealt)).toEqual(new Set(VOICES.map((v) => v.id)))
  })

  it('has no answer without voices (the desktop default speaks)', () => {
    expect(ownVoice('agent-1', [])).toBeNull()
  })

  it('ignores a duplicate or empty voice id', () => {
    const messy = [voice('a', true), voice(''), voice('b'), voice('a')]
    expect(IDS.map((id) => ownVoice(id, messy))).toEqual(IDS.map((id) => ownVoice(id, [voice('a', true), voice('b')])))
  })
})

describe('voicesForCrew', () => {
  it('no two share a voice while there are enough to go round, whoever they are', () => {
    for (let size = 1; size <= VOICES.length; size++) {
      for (let at = 0; at + size <= IDS.length; at += 7) {
        const crew = IDS.slice(at, at + size)
        expect(new Set(voicesForCrew(crew, VOICES).values()).size, crew.join()).toBe(size)
      }
    }
    expect(new Set(voicesForCrew(alike(8), VOICES).values()).size).toBe(8)
  })

  it('past that, they share as evenly as they can', () => {
    for (const size of [9, 16, 21, 50]) {
      const counts = uses(voicesForCrew(IDS.slice(0, size), VOICES).values())
      expect(Math.max(...counts) - Math.min(...counts), String(size)).toBeLessThanOrEqual(1)
    }
  })

  it('an agent keeps its own voice unless an earlier one has it', () => {
    const [first, second] = alike(2)
    const crew = voicesForCrew([first, second], VOICES)
    expect(crew.get(first)).toBe(ownVoice(first, VOICES))
    expect(crew.get(second)).not.toBe(ownVoice(second, VOICES))
  })

  it('one made later never moves an earlier one', () => {
    for (let size = 1; size < 30; size++) {
      const before = voicesForCrew(IDS.slice(0, size), VOICES)
      const after = voicesForCrew(IDS.slice(0, size + 1), VOICES)
      for (const [id, v] of before) expect(after.get(id)).toBe(v)
    }
  })

  it('an id given twice counts once; no voices, nothing dealt', () => {
    expect(voicesForCrew(['a', 'b', 'a'], VOICES)).toEqual(voicesForCrew(['a', 'b'], VOICES))
    expect(voicesForCrew(['a'], []).size).toBe(0)
  })

  it('a chosen voice wins and is taken: an earlier agent on Automatic moves off it', () => {
    const [first, later] = [IDS[0], IDS[1]]
    const own = ownVoice(first, VOICES)!
    const crew = voicesForCrew([first, later], VOICES, new Map([[later, own]]))
    expect(crew.get(later)).toBe(own)
    expect(crew.get(first)).not.toBe(own)
  })

  it('two may choose the same one, and nobody on Automatic shares while there are enough', () => {
    const crew = IDS.slice(0, 7)
    const chosen = new Map([[crew[2], 'lori'], [crew[5], 'lori']])
    const dealt = voicesForCrew(crew, VOICES, chosen)
    expect([dealt.get(crew[2]), dealt.get(crew[5])]).toEqual(['lori', 'lori'])
    const automatic = crew.filter((id) => !chosen.has(id)).map((id) => dealt.get(id))
    expect(new Set([...automatic, 'lori']).size).toBe(6)
  })

  it('a chosen voice this device doesn’t have counts for nothing', () => {
    const crew = IDS.slice(0, 5)
    expect(voicesForCrew(crew, VOICES, new Map([[crew[1], 'gone']]))).toEqual(voicesForCrew(crew, VOICES))
  })
})

describe('voiceForAgent', () => {
  const [first, second] = alike(2)

  it('the voice it chose, when this device has it, in the crew or out of it', () => {
    expect(voiceForAgent(second, 'lori', [first, second], VOICES)).toBe('lori')
    expect(voiceForAgent(second, 'lori', [], VOICES)).toBe('lori')
  })

  it('else the crew’s answer, else its own; null with no voices', () => {
    expect(voiceForAgent(second, 'gone', [first, second], VOICES)).toBe(voicesForCrew([first, second], VOICES).get(second))
    expect(voiceForAgent(second, null, [first], VOICES)).toBe(ownVoice(second, VOICES))
    expect(voiceForAgent(second, 'lori', [second], [])).toBeNull()
  })
})

describe('automaticVoice', () => {
  const [first, second] = alike(2)

  it('is what the crew would give it, leaving out its own choice', () => {
    const chosen = new Map([[second, 'lori']])
    expect(automaticVoice(second, VOICES, [first, second], chosen)).toBe(voicesForCrew([first, second], VOICES).get(second))
  })

  it('one not in the crew yet joins it, after the others', () => {
    expect(automaticVoice('', VOICES, [first, second])).toBe(voicesForCrew([first, second, ''], VOICES).get(''))
    expect(automaticVoice(second, VOICES, [first])).not.toBe(ownVoice(second, VOICES))
    expect(automaticVoice(second, [], [first])).toBeNull()
  })
})

describe('chosenVoicesOf', () => {
  it('reads each agent’s chosen voice; none, or one that isn’t a voice id, adds nothing', () => {
    const roster = [{ id: 'a', voice: 'lori' }, { id: 'b', voice: null }, { id: 'c' }, { id: 'd', voice: 'Not A Voice' }, { id: 'e', voice: 7 }]
    expect([...chosenVoicesOf(roster)]).toEqual([['a', 'lori']])
  })
})

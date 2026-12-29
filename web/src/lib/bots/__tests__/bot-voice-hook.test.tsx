// @vitest-environment jsdom
/**
 * useBotVoice and the crew behind it (lib/bots/bot-voice.ts), over a mocked
 * desktop bridge:
 *
 *   • an agent speaks in its voice in this window's crew, handed over by the
 *     crew (useBotVoiceCrew, as AgentInfraHost does), live: joining the crew
 *     parts two that shared a voice, one leaving gives it back, and the crew
 *     going gives every agent its own again;
 *   • a voice an agent chose is taken from the others while it's in the crew;
 *   • undefined while the desktop is asked, null with no voices and off the
 *     desktop, as before the crew.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const VOICES = ['aba', 'cha', 'ush', 'chichi', 'lori', 'lowli', 'tana', 'milton'].map((id) => ({
  id,
  name: id,
  description: '',
  default: id === 'tana',
}))
const env = vi.hoisted(() => ({ desktop: true, voices: [] as unknown[], asked: 0, hold: null as Promise<void> | null }))
vi.mock('@/lib/platform', () => ({ isDesktopApp: () => env.desktop }))
vi.mock('@/lib/tauri-bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tauri-bridge')>()),
  tauriBridge: {
    ttsVoices: async () => {
      env.asked++
      if (env.hold) await env.hold
      return env.voices
    },
  },
}))

import { __resetBotVoicesForTests, ownVoice, useBotVoice, useBotVoiceCrew, useBotVoiceCrewNow, type ChosenVoices } from '../bot-voice'

const IDS = Array.from({ length: 100 }, (_, i) => `agent-${i}`)
/** Two agents whose own voice is the same one, the older first. */
const [FIRST, SECOND] = IDS.filter((id) => ownVoice(id, VOICES) === ownVoice(IDS[0], VOICES))
const OWN = ownVoice(FIRST, VOICES)
const NONE: ChosenVoices = new Map()

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  __resetBotVoicesForTests()
  Object.assign(env, { desktop: true, voices: VOICES, asked: 0, hold: null })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

/** A speaker's voice, as an agent's page asks for it. */
function Voice({ id }: { id: string }) {
  const voice = useBotVoice(id)
  return h('span', { 'data-agent': id, 'data-voice': voice === undefined ? 'asking' : String(voice) })
}
/** AgentInfraHost's part: its agents are the crew. */
function Crew({ ids, chosen }: { ids: readonly string[]; chosen: ChosenVoices }) {
  useBotVoiceCrew(ids, chosen)
  return null
}
let crewNow: readonly string[] = []
function CrewProbe() {
  crewNow = useBotVoiceCrewNow().ids
  return null
}
const voiceOf = (id: string) => container.querySelector<HTMLElement>(`[data-agent="${id}"]`)!.dataset.voice

async function render(crew: readonly string[] | null, chosen: ChosenVoices = NONE) {
  await act(async () => {
    root.render(
      h('div', null, crew ? h(Crew, { ids: crew, chosen }) : null, h(CrewProbe), ...[FIRST, SECOND].map((id) => h(Voice, { key: id, id }))),
    )
  })
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve()
  })
}

describe('useBotVoice — in the crew', () => {
  it('follows the crew live: parted while two share a voice, back to its own when it’s alone, and with no crew', async () => {
    // No crew yet: each its own, so the two share one.
    await render(null)
    expect([voiceOf(FIRST), voiceOf(SECOND)]).toEqual([OWN, OWN])

    // Both in the crew: the older keeps it, the other moves.
    await render([FIRST, SECOND])
    expect(crewNow).toEqual([FIRST, SECOND])
    expect(voiceOf(FIRST)).toBe(OWN)
    expect(voiceOf(SECOND)).not.toBe(OWN)

    // The first leaving: the second has its own voice back.
    await render([SECOND])
    expect(voiceOf(SECOND)).toBe(OWN)

    // The crew gone (AgentInfraHost unmounted): nobody, each its own.
    await render([FIRST, SECOND])
    await render(null)
    expect(crewNow).toEqual([])
    expect(voiceOf(SECOND)).toBe(OWN)
    // The desktop was asked once for all of it.
    expect(env.asked).toBe(1)
  })

  it('a voice one of them chose is taken, live', async () => {
    await render([FIRST, SECOND], new Map([[SECOND, OWN!]]))
    expect(voiceOf(SECOND)).toBe(OWN)
    expect(voiceOf(FIRST)).not.toBe(OWN)
    await render([FIRST, SECOND])
    expect(voiceOf(FIRST)).toBe(OWN)
  })
})

describe('useBotVoice — before and without voices', () => {
  it('is undefined while the desktop is asked, then the voice', async () => {
    let release = () => {}
    env.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await render([FIRST])
    expect(voiceOf(FIRST)).toBe('asking')
    await act(async () => release())
    await render([FIRST])
    expect(voiceOf(FIRST)).toBe(OWN)
  })

  it('is null when the desktop has no voices, and off the desktop', async () => {
    env.voices = []
    await render([FIRST])
    expect(voiceOf(FIRST)).toBe('null')
    act(() => root.unmount())
    root = createRoot(container)
    __resetBotVoicesForTests()
    Object.assign(env, { desktop: false, voices: VOICES })
    await render([FIRST])
    expect(voiceOf(FIRST)).toBe('null')
    expect(env.asked).toBe(1)
  })
})

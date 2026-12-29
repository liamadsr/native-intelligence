/**
 * Each agent's speaking voice (bots-v2.md decision 8; bots-v4.md Phase B2):
 * every agent the person sees speaks in a voice of its own, out of the TTS
 * voices the desktop has. An agent may have chosen one (`ai_team_member.voice`,
 * migration 308: picked in the one agent editor); otherwise it's Automatic,
 * dealt from its id.
 *
 * Pure answers, the same in every window with nothing shared between them:
 *
 *   ownVoice(id, voices)  an agent on its own: its place in the dealing order
 *       (the desktop's default voice first, then the rest as it lists them) is
 *       a stable hash of its id (FNV-1a).
 *
 *   voicesForCrew(crew, voices, chosen)  the agents this person sees, together
 *       (AgentInfraHost's), in the roster's order: oldest first, the same in
 *       every window. An agent that chose a voice this device has speaks in
 *       it, and that voice is taken. A chosen voice this device doesn't have
 *       counts for nothing (Automatic). The rest are dealt, oldest first: each
 *       takes its own voice, or when that's in use, the voice used least so
 *       far, the nearest to its own going round. So no two share a voice while
 *       there are enough to go round, unless two chose the same one (allowed;
 *       the editor says who else uses it); past that they share as evenly as
 *       they can. An agent made later never moves an earlier one's voice,
 *       unless it chose that voice.
 *
 * voiceForAgent(id, own, …) is the one an agent speaks in: the voice it chose
 * (`own`) when this device has it, else the crew's answer, else its own (an
 * agent outside the crew, or before the crew is known). With no voices at all
 * there is no answer (null), and the desktop's own default speaks.
 *
 * The crew is this window's: AgentInfraHost hands its agents' ids over, with
 * the voices they chose off the roster (useBotVoiceCrew; empty until it has,
 * and once it's gone). `useBotVoice(id, own?)` asks the desktop for its voices
 * once per page (`tts_voices`; an empty answer is asked again next time) and
 * answers with that agent's voice in the crew, live: undefined while it asks,
 * null with none (and off the desktop).
 */

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { isDesktopApp } from '@/lib/platform'
import { tauriBridge, type TtsVoice } from '@/lib/tauri-bridge'
import { asVoiceId } from './voice-id'

type VoiceRef = Pick<TtsVoice, 'id' | 'default'>

/** By agent id, the voice it chose (its stored `voice`). */
export type ChosenVoices = ReadonlyMap<string, string>

const NONE_CHOSEN: ChosenVoices = new Map()
const NOBODY: readonly string[] = []

/** The voices in the order they're dealt: the default first, then the rest as listed. */
function dealingOrder(voices: readonly VoiceRef[]): string[] {
  const ids = voices.map((v) => v.id).filter((id, i, all) => !!id && all.indexOf(id) === i)
  const first = voices.find((v) => v.default && !!v.id)?.id ?? ids[0]
  return first ? [first, ...ids.filter((id) => id !== first)] : []
}

/** A stable 32-bit hash of a string (FNV-1a): an agent's place in the deal. */
function hashOf(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The voice an agent speaks in on its own, out of `voices` (the desktop's `tts_voices`); null when there are none. */
export function ownVoice(agentId: string, voices: readonly VoiceRef[]): string | null {
  const order = dealingOrder(voices)
  return order.length > 0 ? order[hashOf(agentId) % order.length] : null
}

/** Every crew agent's voice, out of `voices` (the header's rule). Empty with no voices. */
export function voicesForCrew(crew: Iterable<string>, voices: readonly VoiceRef[], chosen: ChosenVoices = NONE_CHOSEN): Map<string, string> {
  const order = dealingOrder(voices)
  const out = new Map<string, string>()
  const count = order.length
  if (count === 0) return out
  const uses = new Array<number>(count).fill(0)
  const dealt: string[] = []
  for (const id of new Set(crew)) {
    const at = order.indexOf(chosen.get(id) ?? '')
    if (at < 0) {
      dealt.push(id)
      continue
    }
    out.set(id, order[at])
    uses[at]++
  }
  for (const id of dealt) {
    const own = hashOf(id) % count
    let pick = own
    for (let step = 1; step < count; step++) {
      const at = (own + step) % count
      if (uses[at] < uses[pick]) pick = at
    }
    uses[pick]++
    out.set(id, order[pick])
  }
  return out
}

/** The voice an agent speaks in: the one it chose (`own`) when this device has it, else Automatic's. Null when there are no voices. */
export function voiceForAgent(
  agentId: string,
  own: string | null | undefined,
  crew: Iterable<string>,
  voices: readonly VoiceRef[],
  chosen: ChosenVoices = NONE_CHOSEN,
): string | null {
  if (own && voices.some((v) => v.id === own)) return own
  return voicesForCrew(crew, voices, chosen).get(agentId) ?? ownVoice(agentId, voices)
}

/**
 * The voice an agent speaks in on Automatic, in this crew (joining it if it
 * isn't in it), whatever it chose: what the editor's Automatic plays before
 * it's saved. An agent still to be made has no id yet ('').
 */
export function automaticVoice(
  agentId: string,
  voices: readonly VoiceRef[],
  crew: Iterable<string> = NOBODY,
  chosen: ChosenVoices = NONE_CHOSEN,
): string | null {
  const others = new Map(chosen)
  others.delete(agentId)
  return voicesForCrew([...crew, agentId], voices, others).get(agentId) ?? null
}

/** By agent id, the voices a roster's agents chose; one on Automatic adds nothing. */
export function chosenVoicesOf(roster: ReadonlyArray<{ id: string; voice?: unknown }>): Map<string, string> {
  const out = new Map<string, string>()
  for (const mate of roster) {
    const voice = asVoiceId(mate.voice)
    if (voice) out.set(mate.id, voice)
  }
  return out
}

// ── This window's crew ──

interface Crew {
  /** The agents' ids, in the roster's order, each once. */
  ids: readonly string[]
  /** What they chose, for the crew's own only. */
  chosen: ChosenVoices
  /** Both, as one string: nothing happens when it hasn't changed. */
  key: string
}

const NO_CREW: Crew = { ids: NOBODY, chosen: NONE_CHOSEN, key: '' }
let crewNow: Crew = NO_CREW
const crewListeners = new Set<() => void>()

/** One crew and its choices, as one string. */
function crewKey(ids: Iterable<string>, chosen: ChosenVoices): string {
  const crew = [...new Set(ids)].map((id) => [id, chosen.get(id) ?? null])
  return crew.length > 0 ? JSON.stringify(crew) : ''
}

/**
 * This window's crew is `ids` (the agents this person sees, in the roster's
 * order), with the voices they chose: what every voice here is worked out
 * against. Nothing happens when that hasn't changed.
 */
export function setBotVoiceCrew(ids: Iterable<string>, chosen: ChosenVoices = NONE_CHOSEN): void {
  setCrewByKey(crewKey(ids, chosen))
}

function setCrewByKey(key: string): void {
  if (key === crewNow.key) return
  const crew = key ? (JSON.parse(key) as Array<[string, string | null]>) : []
  crewNow = key
    ? { ids: crew.map(([id]) => id), chosen: new Map(crew.filter((c): c is [string, string] => c[1] !== null)), key }
    : NO_CREW
  for (const listener of [...crewListeners]) listener()
}

function readCrew(): Crew {
  return crewNow
}

function subscribeCrew(listener: () => void): () => void {
  crewListeners.add(listener)
  return () => {
    crewListeners.delete(listener)
  }
}

const noCrew = () => NO_CREW

/** This window's crew, live (the editor's Automatic works out against it). */
export function useBotVoiceCrewNow(): { ids: readonly string[]; chosen: ChosenVoices } {
  return useSyncExternalStore(subscribeCrew, readCrew, noCrew)
}

/**
 * The crew's side of useBotVoice (AgentInfraHost, once per window): `ids` and
 * the voices they chose are this window's crew while it's mounted, and nobody
 * once it's gone.
 */
export function useBotVoiceCrew(ids: readonly string[], chosen: ChosenVoices): void {
  const key = crewKey(ids, chosen)
  useLayoutEffect(() => setCrewByKey(key), [key])
  useLayoutEffect(() => () => setCrewByKey(''), [])
}

// ── The desktop's voices ──

let voicesAsked: Promise<TtsVoice[]> | null = null
let voicesKnown: TtsVoice[] | null = null

/** The desktop's voices, asked once per page (an empty or failed answer is asked again next time). */
export function loadBotVoices(): Promise<TtsVoice[]> {
  if (!voicesAsked) {
    voicesAsked = tauriBridge
      .ttsVoices()
      .catch(() => [] as TtsVoice[])
      .then((voices) => {
        if (voices.length === 0) voicesAsked = null
        else voicesKnown = voices
        return voices
      })
  }
  return voicesAsked
}

/**
 * The desktop's voices, live: undefined while it's still being asked, null
 * when it has none to give (and always off the desktop: the browser has no
 * voices).
 */
export function useDeviceVoices(): TtsVoice[] | null | undefined {
  const [voices, setVoices] = useState<TtsVoice[] | null>(voicesKnown)
  const [asked, setAsked] = useState(voicesKnown !== null)
  const desktop = isDesktopApp()
  useEffect(() => {
    if (voices || !desktop) return
    let live = true
    void loadBotVoices().then((list) => {
      if (!live) return
      if (list.length > 0) setVoices(list)
      setAsked(true)
    })
    return () => {
      live = false
    }
  }, [voices, desktop])
  if (!desktop) return null
  if (voices) return voices
  return asked ? null : undefined
}

/**
 * An agent's voice in this window's crew, live (voiceForAgent). Undefined while
 * the desktop is still being asked, null when it has none to give (and always
 * off the desktop), so whoever speaks can wait for the agent's own voice
 * rather than start in another.
 */
export function useBotVoice(agentId: string, own?: string | null): string | null | undefined {
  const voices = useDeviceVoices()
  const crew = useBotVoiceCrewNow()
  if (!voices) return voices
  return voiceForAgent(agentId, own, crew.ids, voices, crew.chosen)
}

/** Tests only: forget the desktop's voices and the crew. */
export function __resetBotVoicesForTests(): void {
  voicesAsked = null
  voicesKnown = null
  crewNow = NO_CREW
}

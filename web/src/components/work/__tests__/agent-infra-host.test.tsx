// @vitest-environment jsdom
/**
 * The agents' page-wide host (agent-infra-host.tsx), mounted once beside the
 * main chat where the bot crew was. It draws nothing, and:
 *
 *   • publishes who the area faces' notices speak as (notice-speakers.ts), off
 *     the roster;
 *   • hands the voice crew the agents this person sees, in the roster's order
 *     (no unreachable one, no area face), with the voices they chose, and
 *     nobody once it's gone;
 *   • publishes the cards' picker lookup for the page, and takes it back on
 *     unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const hoisted = vi.hoisted(() => ({
  roster: [] as Array<Record<string, unknown>>,
  get: vi.fn(() => null),
  wanted: [] as string[][],
}))

vi.mock('@/components/work/agent-work-provider', () => ({
  useAgentWorkShared: () => ({ work: { roster: hoisted.roster } }),
}))
vi.mock('@/hooks/use-rail-picker-data', () => ({
  useRailPickerData: (ids: string[]) => {
    hoisted.wanted.push(ids)
    return { get: hoisted.get }
  },
}))

import { AgentInfraHost } from '../agent-infra-host'
import { __resetNoticeSpeakersForTests, noticeSpeakerOf } from '@/lib/bots/notice-speakers'
import { __resetBotVoicesForTests, useBotVoiceCrewNow } from '@/lib/bots/bot-voice'
import { __resetCardPickersForTests, useCardPickers, type CardPickerLookup } from '@/lib/bots/card-pickers'

const mate = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  workspace_id: 'ws-1',
  is_system: false,
  system_key: null,
  reachable: true,
  ...over,
})

let container: HTMLDivElement
let root: Root
let lookup: CardPickerLookup | null = null
let crew: ReturnType<typeof useBotVoiceCrewNow>

function Probe() {
  lookup = useCardPickers(['ws-1'])
  crew = useBotVoiceCrewNow()
  return null
}

beforeEach(() => {
  __resetNoticeSpeakersForTests()
  __resetBotVoicesForTests()
  __resetCardPickersForTests()
  hoisted.wanted = []
  hoisted.get.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('AgentInfraHost', () => {
  it('publishes the notices’ speakers, the voice crew and the card pickers, drawing nothing', async () => {
    hoisted.roster = [
      mate('tm-b', { voice: 'lori' }),
      mate('assistant', { name: 'Joseph', is_system: true, system_key: 'assistant' }),
      mate('mail', { name: 'Mail', is_system: true, system_key: 'mail' }),
      mate('hidden', { reachable: false }),
      mate('tm-a'),
    ]
    await act(async () => root.render(h('div', null, h(AgentInfraHost), h(Probe))))
    expect(container.textContent).toBe('')
    expect(noticeSpeakerOf('mail')).toEqual({ teammateId: 'assistant', name: 'Joseph' })
    expect(noticeSpeakerOf('tm-b')).toBeNull()
    expect(crew.ids).toEqual(['tm-b', 'assistant', 'tm-a'])
    expect([...crew.chosen]).toEqual([['tm-b', 'lori']])
    // A card host names its workspace; the host loads it and publishes the lookup.
    expect(hoisted.wanted.at(-1)).toEqual(['ws-1'])
    lookup!('ws-1')
    expect(hoisted.get).toHaveBeenCalledWith('ws-1')
  })

  it('gone, the crew is nobody and the pickers are taken back', async () => {
    hoisted.roster = [mate('tm-a')]
    await act(async () => root.render(h('div', null, h(AgentInfraHost), h(Probe))))
    expect(crew.ids).toEqual(['tm-a'])
    await act(async () => root.render(h('div', null, h(Probe))))
    expect(crew.ids).toEqual([])
    expect(lookup!('ws-1')).toBeNull()
  })
})

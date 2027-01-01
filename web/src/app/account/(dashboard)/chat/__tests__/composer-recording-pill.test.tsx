// @vitest-environment jsdom
/** The capture button while recording, in the wide layout (../composer-recording-pill): a dot and the time; the controls are in its menu. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TooltipProvider } from '@/components/ui/tooltip'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const h = vi.hoisted(() => ({ elapsed: 53, listeners: new Set<() => void>(), open: vi.fn() }))
vi.mock('@/hooks/recording-context', async () => {
  const { useSyncExternalStore } = await import('react')
  return { useRecordingElapsed: () => useSyncExternalStore((l: () => void) => (h.listeners.add(l), () => void h.listeners.delete(l)), () => h.elapsed) }
})
vi.mock('@/components/capture/recording-status', async (original) => ({ ...(await original<object>()), openActiveCapture: h.open }))

import { holdFrontCard } from '@/components/chat-cards/front-card'
import { applyAppLayout } from '@/lib/app-layout'
import { hideLiveHud, liveHudHidden, showLiveHud } from '@/lib/live-agent/hud-hidden'
import { __resetHudRecordingControlsForTests, claimHudRecordingControls } from '@/lib/live-agent/hud-recording'
import { setCaptureColumnOpen } from '../../side-panels/side-panel-store'
import type { ComposerRecording } from '../composer-capture-button'
import { ComposerRecordingPill } from '../composer-recording-pill'

let root: Root
let host: HTMLElement
const rec = { isRecording: true, captureId: 'cap-1', transcriptionStatus: 'connected', isPaused: false, isAgentFinalizing: false, pauseRecording: vi.fn(), resumeRecording: vi.fn(), stopRecording: vi.fn() }
const render = (over = {}) =>
  act(async () => root.render(<TooltipProvider><ComposerRecordingPill recording={{ ...rec, ...over } as unknown as ComposerRecording} /></TooltipProvider>))
const pill = () => host.querySelector<HTMLButtonElement>('[data-composer-capture="recording"]')!
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
const open = () => key(pill(), 'Enter')
const pick = async (label: string) => {
  await open()
  await act(async () => items().find((i) => i.textContent === label)!.click())
}

beforeEach(() => {
  vi.clearAllMocks()
  h.elapsed = 53
  __resetHudRecordingControlsForTests()
  showLiveHud('cap-1')
  applyAppLayout('wide')
  setCaptureColumnOpen(true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  setCaptureColumnOpen(false)
  applyAppLayout('floating')
})

describe('the recording pill', () => {
  it('is a dot and the time, named by its state and the time, which ticks by itself', async () => {
    await render()
    expect(pill().textContent).toBe('Recording, 0:53')
    expect(pill().querySelector('.animate-ping')).toBeNull()
    h.elapsed = 3725
    await act(async () => h.listeners.forEach((l) => l()))
    expect(pill().textContent).toBe('Recording, 62:05')
  })

  it('paused: a grey dot, and Resume', async () => {
    await render({ isPaused: true })
    expect(pill().textContent).toBe('Paused, 0:53')
    expect(pill().querySelector('[data-recording-dot]')!.className).not.toContain('red')
    await pick('Resume')
    expect(rec.resumeRecording).toHaveBeenCalledTimes(1)
  })

  it('pauses, stops, and shows or hides the live agent’s panel from its menu', async () => {
    claimHudRecordingControls('cap-1')
    await render()
    await open()
    expect(items().map((i) => i.textContent)).toEqual(['Pause', 'Stop recording', 'Hide live agent'])
    await key(document.activeElement!, 'Escape')
    expect(items()).toHaveLength(0)
    await pick('Pause')
    expect(rec.pauseRecording).toHaveBeenCalledTimes(1)
    await pick('Stop recording')
    expect(rec.stopRecording).toHaveBeenCalledTimes(1)
    await pick('Hide live agent')
    expect(liveHudHidden('cap-1')).toBe(true)
    await pick('Show live agent')
    expect(liveHudHidden('cap-1')).toBe(false)
  })

  it('offers the notes only when they are out of sight, and no panel that never came', async () => {
    await render()
    await open()
    expect(items().map((i) => i.textContent)).toEqual(['Pause', 'Stop recording'])
    await key(document.activeElement!, 'Escape')
    await act(async () => setCaptureColumnOpen(false))
    await pick('Open notes')
    expect(h.open).toHaveBeenCalledWith('cap-1')
  })

  it('with a page in front, offers the panel and the notes', async () => {
    hideLiveHud('cap-1')
    let release = () => {}
    await act(async () => { release = holdFrontCard({ id: 'tasks', spec: { kind: 'page', title: 'Tasks' } as never, close: vi.fn() }) })
    await render()
    await open()
    expect(items().map((i) => i.textContent)).toEqual(['Pause', 'Stop recording', 'Show live agent', 'Open notes'])
    await act(async () => release())
  })

  it('says the transcription’s trouble in the menu, and colours the dot', async () => {
    hideLiveHud('cap-1')
    await render({ transcriptionStatus: 'reconnecting' })
    expect(pill().querySelector('[data-recording-dot]')!.className).toContain('yellow')
    await open()
    expect(document.querySelector('[data-recording-trouble]')!.textContent).toBe('Reconnecting')
  })

  it('Stop hands the focus back to the message, its text and cursor untouched', async () => {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <div data-bot-chat-box="">
            <ComposerRecordingPill recording={rec as unknown as ComposerRecording} />
            <textarea defaultValue="half a thought" />
          </div>
        </TooltipProvider>,
      ),
    )
    const box = host.querySelector('textarea')!
    box.setSelectionRange(4, 4)
    await pick('Stop recording')
    await vi.waitFor(() => expect(document.activeElement).toBe(box))
    expect([box.value, box.selectionStart]).toEqual(['half a thought', 4])
  })

  it('while the agent finishes up, neither pauses nor stops', async () => {
    await render({ isAgentFinalizing: true })
    await open()
    expect(items().slice(0, 2).every((i) => i.hasAttribute('data-disabled'))).toBe(true)
  })
})

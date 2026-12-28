// @vitest-environment jsdom
/** The floating layout's recording controls above the composer (../composer-recording-row): only with the panel hidden and a page in front. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TooltipProvider } from '@/components/ui/tooltip'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/hooks/recording-context', () => ({ useRecordingElapsed: () => 65 }))

import { holdFrontCard } from '@/components/chat-cards/front-card'
import { applyAppLayout } from '@/lib/app-layout'
import { hideLiveHud, liveHudHidden, showLiveHud } from '@/lib/live-agent/hud-hidden'
import type { ComposerRecording } from '../composer-capture-button'
import { ComposerRecordingRow } from '../composer-recording-row'

let root: Root
let host: HTMLElement
const rec = { isRecording: true, captureId: 'cap-1', transcriptionStatus: 'connected', isPaused: false, isAgentFinalizing: false, pauseRecording: vi.fn(), stopRecording: vi.fn() }
const render = (over = {}) =>
  act(async () => root.render(<TooltipProvider><ComposerRecordingRow recording={{ ...rec, ...over } as unknown as ComposerRecording} /></TooltipProvider>))
const row = () => host.querySelector('[data-composer-recording-row]')
const press = (label: string) => act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click())

beforeEach(() => {
  showLiveHud('cap-1')
  applyAppLayout('floating')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  applyAppLayout('floating')
})

const pageInFront = async () => {
  let release = () => {}
  await act(async () => { release = holdFrontCard({ id: 'tasks', spec: { kind: 'page', title: 'Tasks' } as never, close: vi.fn() }) })
  return () => act(async () => release())
}

describe('the recording row above the composer', () => {
  it('floating, the panel hidden: only where a page covers the top bar’s controls; "Show live agent" brings the panel back', async () => {
    hideLiveHud('cap-1')
    await render()
    expect(row()).toBeNull()
    const release = await pageInFront()
    expect(row()!.textContent).toContain('1:05')
    await press('Pause recording')
    await press('Stop recording')
    expect(rec.pauseRecording).toHaveBeenCalledTimes(1)
    expect(rec.stopRecording).toHaveBeenCalledTimes(1)
    await press('Show live agent')
    expect(liveHudHidden('cap-1')).toBe(false)
    expect(row()).toBeNull()
    await release()
  })

  it('is nothing without a recording, and never in the wide layout', async () => {
    hideLiveHud('cap-1')
    const release = await pageInFront()
    await render({ isRecording: false })
    expect(row()).toBeNull()
    applyAppLayout('wide')
    await render()
    expect(row()).toBeNull()
    await release()
  })
})

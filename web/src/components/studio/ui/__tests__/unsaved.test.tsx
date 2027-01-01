// @vitest-environment jsdom
/** A new video on the Mac whose recording has a file not saved yet: what the editor offers (../Unsaved.tsx). */
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { UnsavedNotice } from '../Unsaved'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null, host: HTMLElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove() })

it('names the file, says it is still on the Mac, and offers both ways on', () => {
  const choose = vi.fn()
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host)
  act(() => root!.render(<UnsavedNotice items={[{ role: 'camera-2', label: 'Camera C' }, { role: 'microphone' }]} choose={choose} />))
  expect(host.textContent).toContain('Camera C and your voice are still on this Mac, so nothing is lost. The video can be put together without them, and you can add them later.')
  const buttons = [...host.querySelectorAll('button')]
  expect(buttons.map(b => b.textContent)).toEqual(['Try again', 'Make it without Camera C and your voice'])
  act(() => buttons[0]!.click()); expect(choose).toHaveBeenCalledWith({ retry: 'camera-2' })
  act(() => buttons[1]!.click()); expect(choose).toHaveBeenCalledWith('without')
})

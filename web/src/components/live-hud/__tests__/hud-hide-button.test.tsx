// @vitest-environment jsdom
/** The HUD header's hide button: a press hides the panel, once, and says the call goes on. */
import { expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { HudHideButton } from '../hud-hide-button'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('hides the panel for its capture', async () => {
  const onHide = vi.fn()
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<HudHideButton captureId="cap-1" onHide={onHide} />))
  const button = host.querySelector('button')!
  expect(button.title).toBe('Hide panel. The call keeps recording.')
  await act(async () => button.click())
  expect(onHide.mock.calls).toEqual([['cap-1']])
  await act(async () => root.unmount())
})

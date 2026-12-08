/**
 * Reading what a row's info button says (../info-popover.tsx) in a test:
 * open it, copy its panel, close it with Escape. The panel is portaled to
 * the document's body, and only there while it is open.
 */
import { act } from 'react'
import { vi } from 'vitest'

/** What the first info button inside `scope` says (a copy of its panel), or null when there is none. */
export async function readAbout(scope: Element): Promise<HTMLElement | null> {
  const button = scope.querySelector<HTMLButtonElement>('[data-info-button]')
  if (!button) return null
  // Let a menu that just closed hand its focus back first: focus landing
  // elsewhere after the panel opens would close it again.
  // (Under fake timers, run them instead of waiting on one.)
  if (vi.isFakeTimers()) await act(async () => vi.advanceTimersByTime(0))
  else await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
  await act(async () => button.click())
  const panel = document.querySelector<HTMLElement>('[data-info-content]')
  const copy = panel ? (panel.cloneNode(true) as HTMLElement) : null
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  return copy
}

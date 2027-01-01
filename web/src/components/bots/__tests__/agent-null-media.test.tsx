// @vitest-environment jsdom
/**
 * The owner's crash (Sentry JAVASCRIPT-NEXTJS-CR, 11-24): in the desktop app
 * (WKWebView) `matchMedia(q)` answered null, and the side panel's agent, which
 * read `matchMedia(q).matches` while it rendered, threw `null is not an
 * object`. The dashboard's boundary remounted everything and the person landed
 * on Home.
 *
 * Here the real orb button and the app's other readers of it on that path
 * render with matchMedia answering null: no throw.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const realMatchMedia = window.matchMedia
let root: Root
let host: HTMLElement
let errors: unknown[]

beforeEach(() => {
  // WebKit's answer while a view is detached: null.
  window.matchMedia = vi.fn(() => null) as unknown as typeof window.matchMedia
  vi.stubGlobal('fetch', async () => new Response('{}'))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host, { onCaughtError: (e) => errors.push(e), onUncaughtError: (e) => errors.push(e), onRecoverableError: (e) => errors.push(e) })
  errors = []
  // jsdom has no canvas: the orb draws nothing, which is fine here.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  window.matchMedia = realMatchMedia
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function settle() {
  for (let i = 0; i < 50; i++) await act(async () => void (await Promise.resolve()))
}

describe('matchMedia answering null (WebKit)', () => {
  it('the side panel’s agent (AgentOrbButton, the real orb) renders without a throw', async () => {
    const { AgentOrbButton } = await import('../agent-editor')
    await act(async () => root.render(h(AgentOrbButton, { name: 'Agent', state: 'resting', active: true, size: 56 })))
    await settle()
    expect(errors).toEqual([])
    expect(host.querySelector('[data-agent-orb]')).not.toBeNull()
  })

  it('the rail’s and the window’s hooks read it as "can\'t tell", without a throw', async () => {
    const { useRailShown } = await import('@/app/account/(dashboard)/rail/rail-media')
    const { useMedia } = await import('@/hooks/use-media')
    const seen: unknown[] = []
    function Probe() {
      seen.push([useRailShown(), useMedia('(min-width: 1024px)')])
      return null
    }
    await act(async () => root.render(h(Probe)))
    expect(errors).toEqual([])
    expect(seen.at(-1)).toEqual([expect.any(Boolean), false])
  })

  it('the page panel’s entrance (playEntrance) and the theme listener run without a throw', async () => {
    const { playEntrance } = await import('@/lib/motion/palette-entrance')
    const el = document.createElement('div')
    ;(el as unknown as { animate: unknown }).animate = vi.fn(() => ({}))
    expect(() => playEntrance(el)).not.toThrow()
    expect(el.animate).toHaveBeenCalled()
    const { SystemThemeListener } = await import('@/components/system-theme-listener')
    await act(async () => root.render(h(SystemThemeListener)))
    expect(errors).toEqual([])
  })
})

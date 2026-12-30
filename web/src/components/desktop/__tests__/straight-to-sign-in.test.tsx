// @vitest-environment jsdom
/** The Mac and Windows app goes from `/` to sign in without showing the homepage; browsers and crawlers get it as ever. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const replace = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ replace: undefined as unknown, push: () => {} }))
vi.mock('next/navigation', () => ({ useRouter: () => Object.assign(router, { replace }), usePathname: () => '/' }))
vi.mock('posthog-js/react', () => ({ usePostHog: () => undefined }))
// Only the page's own part is looked at here, not what is on it.
vi.mock('@/components/site/site-shell', () => ({ SiteShell: () => h('p', null, 'The homepage') }))

import WorkspacePage from '@/app/workspace-page'
import { STRAIGHT_TO_SIGN_IN_SCRIPT } from '../straight-to-sign-in-script'

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')

describe('the script in <head>', () => {
  function run(globals: object, pathname: string) {
    const win: Record<string, unknown> = { ...globals }
    const left = vi.fn()
    new Function('window', 'location', STRAIGHT_TO_SIGN_IN_SCRIPT)(win, { pathname, replace: left })
    return { left, marked: win.__niToSignIn }
  }

  it('leaves `/` for sign in, in the app', () => {
    for (const globals of [{ __TAURI_INTERNALS__: {} }, { __TAURI__: {} }]) {
      const { left, marked } = run(globals, '/')
      expect(left.mock.calls).toEqual([['/login']])
      expect(marked).toBe(true)
    }
  })

  it('leaves every other page of the app alone', () => {
    for (const path of ['/login', '/account', '/pricing', '/hud/dictate']) expect(run({ __TAURI_INTERNALS__: {} }, path)).toEqual({ left: expect.any(Function), marked: undefined })
    const { left } = run({ __TAURI_INTERNALS__: {} }, '/login')
    expect(left).not.toHaveBeenCalled()
  })

  it('does nothing in a browser or for a crawler', () => {
    const { left, marked } = run({}, '/')
    expect(left).not.toHaveBeenCalled()
    expect(marked).toBeUndefined()
  })

  it('runs in <head>, after the script that marks the app', () => {
    const head = read('src/app/layout.tsx').match(/<head>[\s\S]*<\/head>/)![0]
    expect(head.indexOf('<StraightToSignInScript />')).toBeGreaterThan(head.indexOf('<ThemeScript />'))
  })
})

describe('the homepage inside the app', () => {
  let container: HTMLDivElement
  const open = () => {
    const root = createRoot(container)
    act(() => root.render(h(WorkspacePage)))
    return () => act(() => root.unmount())
  }
  beforeEach(() => {
    replace.mockClear()
    container = document.createElement('div')
  })
  afterEach(() => {
    delete window.__TAURI_INTERNALS__
    delete window.__niToSignIn
  })

  it('goes to sign in when a link inside the app leads to it', () => {
    window.__TAURI_INTERNALS__ = {}
    const close = open()
    expect(replace.mock.calls).toEqual([['/login']])
    close()
  })

  it('does not go a second time when the script already has', () => {
    window.__TAURI_INTERNALS__ = {}
    window.__niToSignIn = true
    const close = open()
    expect(replace).not.toHaveBeenCalled()
    close()
  })

  it('stays where it is in a browser', () => {
    const close = open()
    expect(replace).not.toHaveBeenCalled()
    expect(container.querySelector('[data-home-page]')!.textContent).toBe('The homepage')
    close()
  })

  it('is hidden in the app only, and sign in fades in there unless motion is reduced', () => {
    const css = read('src/styles/tailwind.css')
    expect(css).toMatch(/html\[data-desktop\] \[data-home-page\] \{\s*display: none;/)
    expect(css.match(/\[data-home-page\]/g)).toHaveLength(1)
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*html\[data-desktop\] \[data-sign-in-page\] \{\s*animation: sign-in-page/)
    expect(css.match(/\[data-sign-in-page\]/g)).toHaveLength(1)
    expect(read('src/app/login/login-form.tsx')).toContain('data-sign-in-page=""')
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheBusterScript } from '@/components/desktop/cache-buster-script'
import {
  MAX_RELOADS_PER_BUILD,
  RELOADED_FOR_KEY,
  __resetDeployReloadForTests,
  __setReloadForTests,
  installDeployReload,
  noteServerBuild,
  registerReloadBlocker,
  reloadForStaleStream,
} from '../deploy-reload'
import { DEPLOY_RELOAD_MARK_KEY, DEPLOY_RELOAD_MARK_MS, readDeployReloadMark } from '../deploy-reload-mark'

/**
 * After a roll-out a desktop window is reloaded once: lib/deploy-reload.ts and
 * the inline cache-buster share a mark in sessionStorage, and whichever comes
 * second stays out while it is fresh (lib/deploy-reload-mark.ts). The real
 * script runs here, against the same window and storage as the real module.
 */

const reload = vi.fn()
const replace = vi.fn()
let origin = 1000

/** A new page in the same window: storage stays, the module and the page's identity don't. */
function newPage(build: string) {
  origin += 1000
  vi.stubEnv('NEXT_PUBLIC_BUILD_ID', build)
  __resetDeployReloadForTests()
}

/** The cache-buster as the page's <head> runs it. `server`: what /api/version answers. */
async function cacheBuster(pageBuild: string, server: string, page = String(origin)) {
  const run = new Function('window', 'location', 'performance', 'fetch', cacheBusterScript(pageBuild))
  run(
    { __TAURI_INTERNALS__: {} },
    { href: 'https://app.test/account', search: '', replace },
    { timeOrigin: page },
    async () => ({ json: async () => ({ buildId: server }) }),
  )
  await vi.advanceTimersByTimeAsync(0)
}

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
}

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  localStorage.clear()
  localStorage.setItem('ni_build_id', 'OLD')
  reload.mockReset()
  replace.mockReset()
  __setReloadForTests(reload)
  newPage('OLD')
})
afterEach(() => {
  setVisibility('visible')
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('deploy-reload first', () => {
  it('the page it brings is left alone by the cache-buster, and noted as done', async () => {
    noteServerBuild('NEW')
    expect(reload).toHaveBeenCalledTimes(1)
    newPage('NEW')
    await cacheBuster('NEW', 'NEW')
    expect(replace).not.toHaveBeenCalled()
    expect(localStorage.getItem('ni_build_id')).toBe('NEW')
    // Later loads have nothing left to do, mark or no mark.
    await vi.advanceTimersByTimeAsync(DEPLOY_RELOAD_MARK_MS)
    newPage('NEW')
    await cacheBuster('NEW', 'NEW')
    expect(replace).not.toHaveBeenCalled()
  })

  it('on the page that is on its way out, the cache-buster stays out and notes nothing', async () => {
    noteServerBuild('NEW')
    await cacheBuster('OLD', 'NEW', readDeployReloadMark()!.page)
    expect(replace).not.toHaveBeenCalled()
    expect(localStorage.getItem('ni_build_id')).toBe('OLD')
  })

  it('a reload made by a page from before the mark existed counts too', async () => {
    sessionStorage.setItem(RELOADED_FOR_KEY, 'NEW')
    newPage('NEW')
    await cacheBuster('NEW', 'NEW')
    expect(replace).not.toHaveBeenCalled()
    expect(localStorage.getItem('ni_build_id')).toBe('NEW')
  })

  it('a build newer than the one just reloaded for still gets its reload', async () => {
    noteServerBuild('NEW')
    newPage('NEW')
    await cacheBuster('NEW', 'NEWER')
    expect(replace).toHaveBeenCalledTimes(1)
  })
})

describe('the cache-buster first', () => {
  it('deploy-reload stays out of the page on its way out and of the one it brings', async () => {
    await cacheBuster('OLD', 'NEW')
    expect(replace).toHaveBeenCalledTimes(1)
    noteServerBuild('NEW')
    newPage('OLD') // still the old build, mid-swap
    noteServerBuild('NEW')
    expect(reload).not.toHaveBeenCalled()
  })

  it('the stream backstop does not wait for it', async () => {
    await cacheBuster('OLD', 'NEW')
    newPage('OLD')
    expect(reloadForStaleStream(new TypeError('Unsupported message stream version: 26.'))).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('a covered window', () => {
  it('reloads once while hidden, and showing it brings no second reload', async () => {
    installDeployReload()
    let busy = true
    const release = registerReloadBlocker(() => busy)
    noteServerBuild('NEW')
    expect(reload).not.toHaveBeenCalled()
    busy = false
    setVisibility('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(reload).toHaveBeenCalledTimes(1)
    release()
    newPage('NEW')
    await cacheBuster('NEW', 'NEW')
    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
  })
})

describe('the mark lapses', () => {
  it('a reload that never left the page is tried again, and only once idle', async () => {
    noteServerBuild('NEW')
    await vi.advanceTimersByTimeAsync(DEPLOY_RELOAD_MARK_MS - 1)
    noteServerBuild('NEW')
    expect(reload).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    let typed = true
    const release = registerReloadBlocker(() => typed)
    noteServerBuild('NEW')
    expect(reload).toHaveBeenCalledTimes(1)
    typed = false
    noteServerBuild('NEW')
    expect(reload).toHaveBeenCalledTimes(2)
    release()
  })

  it('a reload that landed on the old build is tried again, a few times at most', async () => {
    for (let i = 0; i < MAX_RELOADS_PER_BUILD + 3; i++) {
      noteServerBuild('NEW')
      newPage('OLD')
      await cacheBuster('OLD', 'NEW')
      // Not noted as done: this page is still the old build.
      expect(localStorage.getItem('ni_build_id')).toBe(i < MAX_RELOADS_PER_BUILD ? 'OLD' : 'NEW')
      await vi.advanceTimersByTimeAsync(DEPLOY_RELOAD_MARK_MS)
      sessionStorage.removeItem('ni_cache_bust')
    }
    expect(reload).toHaveBeenCalledTimes(MAX_RELOADS_PER_BUILD)
    // Then the cache-buster's own single try, as before.
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it('the stream backstop, which interrupts what is busy, is never a retry', async () => {
    const err = new TypeError('Unsupported message stream version: 26.')
    expect(reloadForStaleStream(err)).toBe(true)
    // Still leaving: the caller goes on showing nothing.
    expect(reloadForStaleStream(err)).toBe(true)
    await vi.advanceTimersByTimeAsync(DEPLOY_RELOAD_MARK_MS)
    expect(reloadForStaleStream(err)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a garbled mark, or one from the future, is none', () => {
    for (const raw of ['{', '7', 'null', JSON.stringify({ build: 'NEW', at: Date.now() + 5000, page: 'x' })]) {
      sessionStorage.setItem(DEPLOY_RELOAD_MARK_KEY, raw)
      expect(readDeployReloadMark()).toBeNull()
    }
  })
})

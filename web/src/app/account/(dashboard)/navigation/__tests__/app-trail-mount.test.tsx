// @vitest-environment jsdom
/**
 * Back and Forward over the real pieces: the chat's card store, the card in
 * front, the current chat, the browser's history, the keys and the Mac app's
 * side buttons. Settings and the workspace switch are stand-ins; made-up
 * things only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, useState } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const shell = vi.hoisted(() => ({
  ws: 'ws-1',
  settings: { isOpen: false, subPath: '' },
  refuse: false,
  /** A switch and its curtain: it commits a little later, and another meanwhile is ignored (workspace-transition.tsx). */
  curtain: false,
  switching: false,
  redraw: () => {},
}))
const swipe = vi.hoisted(() => ({ cb: null as ((direction: 'back' | 'forward') => void) | null }))
vi.mock('@/lib/tauri-bridge', () => ({
  tauriBridge: {
    onHistoryNav: async (cb: (direction: 'back' | 'forward') => void) => {
      swipe.cb = cb
      return () => {
        swipe.cb = null
      }
    },
  },
}))
vi.mock('../../settings-overlay', () => ({
  useSettingsOverlay: () => ({
    ...shell.settings,
    openSettings: (subPath = '') => {
      shell.settings = { isOpen: true, subPath }
      shell.redraw()
    },
    closeSettings: () => {
      shell.settings = { ...shell.settings, isOpen: false }
      shell.redraw()
    },
  }),
}))
vi.mock('@/app/account/workspace-switcher', () => ({
  useSwitchWorkspace: () => (id: string) => {
    if (shell.refuse) return false
    if (!shell.curtain) {
      shell.ws = id
      shell.redraw()
      return true
    }
    if (shell.switching) return true
    shell.switching = true
    shell.redraw()
    setTimeout(() => {
      shell.ws = id
      shell.redraw()
    }, 40)
    setTimeout(() => {
      shell.switching = false
      shell.redraw()
    }, 160)
    return true
  },
}))
vi.mock('@/app/account/workspace-transition', () => ({ useWorkspaceTransition: () => ({ isTransitioning: shell.switching }) }))
vi.mock('../../main-chat/main-chat-context', () => ({
  useMainChat: () => ({ chatWorkspaceId: shell.ws }),
  deepLinkCard: (params: URLSearchParams) => (params.get('page') ? { param: 'page', request: {} } : null),
}))
vi.mock('next/navigation', () => ({ usePathname: () => '/account', useRouter: () => ({}) }))

import { ChatCardStore } from '@/components/chat-cards/card-store'
import { holdFrontCard } from '@/components/chat-cards/front-card'
import { appTrail } from '@/lib/navigation/app-trail'
import type { CardSpec } from '@/lib/chat-cards/kinds'
import { __resetCurrentChatForTests, backToAgent, getCurrentChat, openCodingChat } from '../../chat/current-chat-store'
import { AppTrailMount, ownsBrowserHistory } from '../app-trail-mount'
import { registerTrailCards } from '../app-trail-world'

const spec = (title: string): CardSpec => ({ kind: 'record', title, record: { type: 'document', id: title } }) as CardSpec

let host: HTMLDivElement
let root: Root
let store: ChatCardStore
let ids: string[]
let releases: Array<() => void>
const reopened = vi.fn()

function Shell() {
  const [, setN] = useState(0)
  shell.redraw = () => setN((n) => n + 1)
  return h(AppTrailMount)
}

const pause = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
async function until(there: () => boolean) {
  for (let i = 0; i < 100 && !there(); i++) await pause(10)
  await pause(30)
}
const setCards = () => store.setCards(ids.map((id) => ({ id, spec: spec(id), opened: true })))
const seqOf = () => (window.history.state?.niTrail as { seq: number }).seq

/** One press, and what it does. */
async function press(run: () => void) {
  await act(async () => {
    window.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    run()
  })
  await pause()
}
async function step(delta: -1 | 1) {
  const at = appTrail.at
  let went = false
  await act(async () => {
    went = appTrail.go(delta)
  })
  if (went) await until(() => appTrail.at !== at && !appTrail.isLanding)
  return went
}
const mount = async () => {
  root = createRoot(host)
  await act(async () => root.render(h(Shell)))
}

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState({ __NA: true }, '', '/account')
  shell.ws = 'ws-1'
  shell.settings = { isOpen: false, subPath: '' }
  shell.refuse = false
  shell.curtain = shell.switching = false
  reopened.mockReset()
  __resetCurrentChatForTests()
  store = new ChatCardStore()
  ids = ['mail', 'calendar', 'docs']
  setCards()
  // What ShowToolCard does as a card enters and leaves full screen.
  let held: { id: string; release: () => void } | null = null
  const follow = () => {
    const id = store.fullScreen()
    if (held?.id === (id ?? undefined)) return
    held?.release()
    held = id ? { id, release: holdFrontCard({ id, spec: spec(id), history: store.history(id), close: () => store.exitFullScreen() }) } : null
  }
  releases = [
    store.subscribe(follow),
    () => held?.release(),
    registerTrailCards(async () => ({
      has: (id) => !!store.card(id),
      show: (id) => store.enterFullScreen(id),
      history: (id) => store.history(id),
      open: (request) => {
        reopened(request)
        const id = `${request.spec.title}-again`
        ids = [...ids, id]
        setCards()
        store.enterFullScreen(id)
        return id
      },
    })),
  ]
  host = document.createElement('div')
  document.body.appendChild(host)
  await mount()
})
afterEach(async () => {
  await act(async () => root.unmount())
  for (const release of releases) release()
  host.remove()
  document.body.innerHTML = ''
  appTrail.reset()
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  vi.restoreAllMocks()
})

describe('Back and Forward across the app', () => {
  it('walks pages and what is open in them, then Home, and Forward again', async () => {
    const mail = store.history('mail')
    mail.read('open', () => null)
    await press(() => store.enterFullScreen('mail'))
    await press(() => mail.push('open', { type: 'thread', id: 't-1' }))
    await press(() => store.enterFullScreen('calendar'))
    await step(-1)
    expect(store.fullScreen()).toBe('mail')
    expect(mail.read('open', () => null)).toEqual({ type: 'thread', id: 't-1' })
    await step(-1)
    expect(mail.read('open', () => null)).toBeNull()
    await step(-1)
    expect(store.fullScreen()).toBeNull()
    expect(appTrail.canGoBack).toBe(false)
    await step(1)
    await step(1)
    expect(mail.read('open', () => null)).toEqual({ type: 'thread', id: 't-1' })
    // Four places, whatever was walked.
    expect(appTrail.all()).toHaveLength(4)
  })

  it('Back goes to the page left meanwhile where the step had it, not where it was left', async () => {
    const docs = store.history('docs')
    docs.read('open', () => null)
    await press(() => store.enterFullScreen('docs'))
    await press(() => store.enterFullScreen('mail'))
    await press(() => {
      docs.push('open', { type: 'document', id: 'd-1' })
      store.enterFullScreen('docs')
    })
    await step(-1)
    await step(-1)
    expect(store.fullScreen()).toBe('docs')
    expect(docs.read('open', () => 'x')).toBeNull()
  })

  it('a coding chat and the agent are steps on Home', async () => {
    await press(() => openCodingChat('s-1'))
    await press(() => backToAgent())
    await step(-1)
    expect(getCurrentChat()).toEqual({ kind: 'code', sessionId: 's-1' })
    await step(-1)
    expect(getCurrentChat()).toEqual({ kind: 'agent' })
  })

  it('settings and their sections are steps, over the page they were opened on', async () => {
    const open = (subPath: string) => () => {
      shell.settings = { isOpen: true, subPath }
      shell.redraw()
    }
    await press(() => store.enterFullScreen('mail'))
    await press(open(''))
    await press(open('voice'))
    await step(-1)
    expect(shell.settings).toEqual({ isOpen: true, subPath: '' })
    await step(-1)
    expect(shell.settings.isOpen).toBe(false)
    expect(store.fullScreen()).toBe('mail')
    await step(1)
    expect(shell.settings).toEqual({ isOpen: true, subPath: '' })
    // Closed with Esc: the page's own step again.
    await press(() => {
      shell.settings = { isOpen: false, subPath: '' }
      shell.redraw()
    })
    await until(() => seqOf() === appTrail.current()!.seq)
    expect(appTrail.at).toBe(1)
  })

  it('opens a page again that was taken out of the chat, where it was', async () => {
    await press(() => {
      store.history('mail').push('open', { type: 'thread', id: 't-1' })
      store.enterFullScreen('mail')
    })
    await press(() => {
      store.enterFullScreen('docs')
      ids = ids.filter((id) => id !== 'mail')
      setCards()
    })
    await step(-1)
    expect(reopened).toHaveBeenCalledWith(expect.objectContaining({ flip: true, spec: spec('mail') }))
    expect(store.fullScreen()).toBe('mail-again')
    expect(store.history('mail-again').read('open', () => null)).toEqual({ type: 'thread', id: 't-1' })
    expect(appTrail.all()).toHaveLength(3)
  })

  it('switches workspace on the way, and stays when that is refused', async () => {
    await press(() => {
      shell.ws = 'ws-2'
      shell.redraw()
    })
    expect(appTrail.all()).toHaveLength(2)
    shell.refuse = true
    await act(async () => void appTrail.go(-1))
    await pause(120)
    expect(shell.ws).toBe('ws-2')
    expect(appTrail.at).toBe(1)
    expect(seqOf()).toBe(appTrail.current()!.seq)
    shell.refuse = false
    await step(-1)
    expect(shell.ws).toBe('ws-1')
  })

  it('Back while another switch is still under its curtain waits for it, whatever is pressed meanwhile', async () => {
    shell.curtain = true
    await press(() => {
      shell.switching = true
      shell.ws = 'ws-2'
      shell.redraw()
      setTimeout(() => {
        shell.switching = false
        shell.redraw()
      }, 150)
    })
    expect(appTrail.all()).toHaveLength(2)
    await act(async () => void appTrail.go(-1))
    await pause(60)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }))
    await until(() => shell.ws === 'ws-1' && !shell.switching)
    await pause(60)
    expect(shell.ws).toBe('ws-1')
    expect(appTrail.at).toBe(0)
    expect(appTrail.all()).toHaveLength(2)
    expect(seqOf()).toBe(appTrail.current()!.seq)
  })

  it('Back and at once Forward across a switch ends where it began', async () => {
    shell.curtain = true
    await press(() => {
      shell.ws = 'ws-2'
      shell.redraw()
    })
    await act(async () => void appTrail.go(-1))
    await until(() => shell.switching)
    await act(async () => void appTrail.go(1))
    await pause(500)
    await until(() => shell.ws === 'ws-2' && !shell.switching)
    await pause(60)
    expect(shell.ws).toBe('ws-2')
    expect(appTrail.all().map((s) => s.workspaceId)).toEqual(['ws-1', 'ws-2'])
    expect(appTrail.at).toBe(1)
  })

  it('goes back before the window knows its workspace', async () => {
    await act(async () => root.unmount())
    appTrail.reset()
    sessionStorage.clear()
    window.history.replaceState({ __NA: true }, '', '/account')
    shell.ws = null as never
    await mount()
    await press(() => store.enterFullScreen('mail'))
    await press(() => store.enterFullScreen('calendar'))
    await step(-1)
    expect(store.fullScreen()).toBe('mail')
  })

  it('a refresh comes back on its step', async () => {
    await press(() => store.enterFullScreen('mail'))
    await press(() => store.enterFullScreen('docs'))
    await act(async () => root.unmount())
    await act(async () => store.exitFullScreen())
    // A new load: nothing in memory but what the window kept.
    const kept = sessionStorage.getItem('ni:app-trail')!
    const state = window.history.state
    appTrail.reset()
    sessionStorage.setItem('ni:app-trail', kept)
    window.history.replaceState(state, '')
    await mount()
    await until(() => store.fullScreen() === 'docs' && !appTrail.isLanding)
    expect(store.fullScreen()).toBe('docs')
    await step(-1)
    expect(store.fullScreen()).toBe('mail')
  })

  it('a refresh with a page in the address leaves it to the link', async () => {
    await press(() => store.enterFullScreen('mail'))
    await act(async () => root.unmount())
    await act(async () => store.exitFullScreen())
    window.history.replaceState(window.history.state, '', '/account?page=calendar')
    await mount()
    await pause(60)
    expect(store.fullScreen()).toBeNull()
  })
})

describe('what must not move', () => {
  it('a dialog open: Back changes nothing and the words in it stay; settings and popovers are no such dialog', async () => {
    await press(() => store.enterFullScreen('mail'))
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.dataset.state = 'open'
    dialog.innerHTML = '<textarea>half a sentence</textarea>'
    document.body.appendChild(dialog)
    expect(appTrail.go(-1)).toBe(false)
    window.history.back()
    await pause(80)
    expect(store.fullScreen()).toBe('mail')
    expect(dialog.querySelector('textarea')!.value).toBe('half a sentence')
    expect(seqOf()).toBe(appTrail.current()!.seq)
    dialog.setAttribute('data-settings-overlay', '')
    expect(await step(-1)).toBe(true)
  })

  it('is off the browser in a frame and in the public demo', () => {
    expect(ownsBrowserHistory()).toBe(true)
    window.history.replaceState(window.history.state, '', '/demo/app')
    expect(ownsBrowserHistory()).toBe(false)
    window.history.replaceState(window.history.state, '', '/account')
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as never)
    expect(ownsBrowserHistory()).toBe(false)
  })
})

describe('the keys and the side buttons', () => {
  it('⌘[ and ⌘] walk the trail, and are always kept from the browser', async () => {
    const key = (k: string) => {
      const e = new KeyboardEvent('keydown', { key: k, metaKey: true, cancelable: true, bubbles: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(key('[')).toBe(true)
    await press(() => store.enterFullScreen('mail'))
    expect(key('[')).toBe(true)
    await until(() => store.fullScreen() === null)
    expect(store.fullScreen()).toBeNull()
    expect(key(']')).toBe(true)
    await until(() => store.fullScreen() === 'mail')
    expect(store.fullScreen()).toBe('mail')
  })

  const side = (button: number) => {
    const e = new MouseEvent('mouseup', { button, cancelable: true, bubbles: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  }

  it('in the Mac app a side button moves one step, and nowhere at the first', async () => {
    await act(async () => root.unmount())
    ;(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
    await mount()
    expect(side(3)).toBe(true)
    await press(() => store.enterFullScreen('mail'))
    await press(() => store.enterFullScreen('docs'))
    expect(side(3)).toBe(true)
    await until(() => store.fullScreen() === 'mail')
    expect(store.fullScreen()).toBe('mail')
    expect(side(4)).toBe(true)
    await until(() => store.fullScreen() === 'docs')
    expect(store.fullScreen()).toBe('docs')
    expect(side(0)).toBe(false)
  })

  it('in the Mac app a swipe the shell hears moves one step, and the listener goes with the shell', async () => {
    await act(async () => root.unmount())
    ;(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
    await mount()
    expect(swipe.cb).toBeTypeOf('function')
    await press(() => store.enterFullScreen('mail'))
    await press(() => store.enterFullScreen('docs'))
    swipe.cb!('back')
    await until(() => store.fullScreen() === 'mail')
    expect(store.fullScreen()).toBe('mail')
    swipe.cb!('forward')
    await until(() => store.fullScreen() === 'docs')
    expect(store.fullScreen()).toBe('docs')
    await act(async () => root.unmount())
    expect(swipe.cb).toBeNull()
    await mount()
  })

  it('in a browser they are the browser’s', () => {
    expect(swipe.cb).toBeNull()
    expect(side(3)).toBe(false)
  })
})

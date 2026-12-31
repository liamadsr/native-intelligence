// @vitest-environment jsdom
/**
 * The window's trail (app-trail.ts) on its own: a pretend app (one place at a
 * time) and jsdom's real browser history, so every Back here is a popstate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardSpec } from '@/lib/chat-cards/kinds'
import { AppTrail, TRAIL_STORAGE_KEY, trailWalk, appTrail, type TrailPlace, type TrailWorld } from '../app-trail'

const home: TrailPlace = { kind: 'home', chat: { kind: 'agent' } }
const code = (sessionId: string): TrailPlace => ({ kind: 'home', chat: { kind: 'code', sessionId } })
const card = (id: string, entry: Record<string, unknown> = {}): Extract<TrailPlace, { kind: 'card' }> => ({
  kind: 'card',
  cardId: id,
  spec: { kind: 'docs', title: id } as unknown as CardSpec,
  entry,
})
const settings = (subPath: string, under: TrailPlace): TrailPlace => ({ kind: 'settings', subPath, under: under as never })

class App {
  place: TrailPlace = home
  workspaceId: string | null = 'ws-1'
  modal = false
  moves = 0
  refuse = false
  shown: TrailPlace[] = []
  world: TrailWorld = {
    read: () => ({ workspaceId: this.workspaceId, place: this.place }),
    show: async (step) => {
      if (this.refuse) return false
      this.place = step.place
      this.workspaceId = step.workspaceId
      this.shown.push(step.place)
      return true
    },
    blocked: () => this.modal,
    chatMoves: () => this.moves,
    rail: () => 'home',
  }
  constructor(readonly trail: AppTrail) {}
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0))
/** A browser answers history.go a task or two later. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise<void>((r) => setTimeout(r, 4))
}

let trail: AppTrail
let app: App
const id = () => (window.history.state?.niTrail as { seq: number } | undefined)?.seq
const names = () => trail.all().map((s) => (s.place.kind === 'card' ? `${s.place.cardId}${s.place.entry?.at ? `:${s.place.entry.at}` : ''}` : s.place.kind === 'settings' ? `settings/${s.place.subPath}` : s.place.chat.kind))

async function goTo(place: TrailPlace, { press = true }: { press?: boolean } = {}) {
  if (press) trail.notePress()
  if (place.kind === 'home') app.moves++
  app.place = place
  trail.note()
  await tick()
}
async function walk(delta: -1 | 1) {
  const went = trail.go(delta)
  await settle()
  return went
}
function begin(opts: { browser?: boolean; linked?: boolean } = {}) {
  trail = new AppTrail()
  app = new App(trail)
  trail.start(app.world, { browser: opts.browser ?? true, linked: opts.linked })
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState({ __NA: true, tree: 't' }, '', '/account')
  begin()
})
afterEach(() => {
  trail.stop()
  vi.restoreAllMocks()
})

describe('steps', () => {
  it('Mail, Calendar, Mail, then Back twice: Calendar, Mail', async () => {
    await goTo(card('mail'))
    await goTo(card('calendar'))
    await goTo(card('mail'))
    expect(names()).toEqual(['agent', 'mail', 'calendar', 'mail'])
    await walk(-1)
    expect(app.place).toMatchObject({ cardId: 'calendar' })
    await walk(-1)
    expect(app.place).toMatchObject({ cardId: 'mail' })
    expect(trail.all()).toHaveLength(4)
  })

  it('walks moves inside a page and across pages in order, and a new step after Back drops Forward', async () => {
    await goTo(card('docs', { at: 'list' }))
    await goTo(card('docs', { at: 'one' }))
    await goTo(card('mail'))
    await walk(-1)
    expect(app.place).toMatchObject({ cardId: 'docs', entry: { at: 'one' } })
    await walk(-1)
    expect(app.place).toMatchObject({ cardId: 'docs', entry: { at: 'list' } })
    expect(trail.canGoForward).toBe(true)
    await goTo(card('calendar'))
    expect(trail.canGoForward).toBe(false)
    expect(names()).toEqual(['agent', 'docs:list', 'calendar'])
  })

  it('one press that moves several things is one step, and going where one is adds none', async () => {
    await goTo(card('docs', { at: 'list' }))
    await goTo(card('docs', { at: 'one' }), { press: false })
    await goTo(card('mail'), { press: false })
    expect(names()).toEqual(['agent', 'mail'])
    await goTo(card('mail'))
    expect(names()).toEqual(['agent', 'mail'])
    // Typing, filters, a side panel: presses that move nothing the trail reads.
    for (let i = 0; i < 5; i++) trail.notePress()
    trail.note()
    await tick()
    expect(names()).toEqual(['agent', 'mail'])
  })

  it('a page moving by itself changes its step; a page opened with no press adds one', async () => {
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(1000)
    await goTo(card('docs', { at: 'one' }))
    now.mockReturnValue(9000)
    await goTo(card('docs', { at: 'two' }), { press: false })
    expect(names()).toEqual(['agent', 'docs:two'])
    await goTo(card('mail'), { press: false })
    expect(names()).toEqual(['agent', 'docs:two', 'mail'])
  })

  it('Home, a coding chat, settings and a settings section are steps; closing settings goes back to the page', async () => {
    await goTo(code('s-1'))
    await goTo(card('mail'))
    await goTo(settings('', card('mail')))
    await goTo(settings('voice', card('mail')))
    expect(names()).toEqual(['agent', 'code', 'mail', 'settings/', 'settings/voice'])
    // Closed with X: the page, on the step it was, and the browser with it.
    await goTo(card('mail'))
    await settle()
    expect(trail.at).toBe(2)
    expect(id()).toBe(trail.all()[2].seq)
    expect(trail.canGoForward).toBe(true)
    await walk(-1)
    expect(app.place).toEqual(code('s-1'))
    await walk(-1)
    expect(app.place).toEqual(home)
  })

  it('does not count a chat put back by the workspace, nor the workspace learnt while loading', async () => {
    app.place = code('kept')
    trail.note()
    await tick()
    expect(names()).toEqual(['code'])
    app.workspaceId = 'ws-2'
    trail.note()
    await tick()
    expect(trail.all()).toHaveLength(1)
  })
})

describe('the browser', () => {
  it('has one entry a step, with Next’s own marks and no address', async () => {
    const push = vi.spyOn(window.history, 'pushState')
    await goTo(card('mail'))
    expect(push).toHaveBeenCalledTimes(1)
    expect(window.history.state).toMatchObject({ __NA: true, tree: 't', niTrail: { seq: trail.all()[1].seq } })
    expect(window.location.pathname).toBe('/account')
    window.history.back()
    await settle()
    expect(window.history.state).toMatchObject({ __NA: true })
    expect(app.place).toEqual(home)
  })

  it('goes nowhere at the first step, and never leaves the app on two quick presses', async () => {
    const go = vi.spyOn(window.history, 'go')
    expect(trail.go(-1)).toBe(false)
    await goTo(card('mail'))
    expect(trail.go(-1)).toBe(true)
    expect(trail.go(-1)).toBe(false)
    await settle()
    expect(go).toHaveBeenCalledTimes(1)
    expect(trail.at).toBe(0)
  })

  it('two quick presses with room go two steps', async () => {
    await goTo(card('mail'))
    await goTo(card('docs'))
    trail.go(-1)
    trail.go(-1)
    await settle()
    expect(app.place).toEqual(home)
    expect(id()).toBe(trail.all()[0].seq)
  })

  it('a change heard before the browser’s move is leaves the entry its own mark', async () => {
    await goTo(card('mail'))
    await goTo(card('calendar'))
    trail.stop()
    // Next's listener is the first, and what it draws says something may have moved.
    let marks: (number | undefined)[] = []
    const next = () => {
      trail.note()
      queueMicrotask(() => queueMicrotask(() => marks.push(id())))
    }
    window.addEventListener('popstate', next)
    trail.start(app.world, { browser: true })
    marks = []
    window.history.back()
    await settle()
    window.history.back()
    await settle()
    window.removeEventListener('popstate', next)
    expect(marks).toEqual([2, 1])
    expect(trail.at).toBe(0)
    expect(names()).toEqual(['agent', 'mail', 'calendar'])
  })

  it('marks its entry again after Next rewrites it', async () => {
    await goTo(card('mail'))
    window.history.replaceState({ __NA: true }, '')
    await goTo(card('docs'))
    window.history.back()
    await settle()
    expect(app.place).toMatchObject({ cardId: 'mail' })
  })

  it('a dialog open: Back changes nothing, and the browser is put back on the step', async () => {
    await goTo(card('mail'))
    app.modal = true
    expect(trail.go(-1)).toBe(false)
    window.history.back()
    await settle()
    expect(app.shown).toEqual([])
    expect(app.place).toMatchObject({ cardId: 'mail' })
    expect(id()).toBe(trail.all()[1].seq)
    app.modal = false
    await walk(-1)
    expect(app.place).toEqual(home)
  })

  it('a refused step (another workspace, while recording) stays, the browser with it', async () => {
    await goTo(card('mail'))
    app.workspaceId = 'ws-2'
    await goTo(home)
    app.refuse = true
    await walk(-1)
    expect(app.workspaceId).toBe('ws-2')
    expect(trail.at).toBe(2)
    expect(id()).toBe(trail.all()[2].seq)
    app.refuse = false
    await walk(-1)
    expect(app.workspaceId).toBe('ws-1')
    expect(app.place).toMatchObject({ cardId: 'mail' })
  })

  it('writes nothing to the browser where it does not own it, and still walks', async () => {
    trail.stop()
    window.history.replaceState({}, '')
    window.sessionStorage.clear()
    const push = vi.spyOn(window.history, 'pushState')
    const replace = vi.spyOn(window.history, 'replaceState')
    begin({ browser: false })
    await goTo(card('mail'))
    await walk(-1)
    expect(app.place).toEqual(home)
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem(TRAIL_STORAGE_KEY)).toBeNull()
  })
})

describe('a reload', () => {
  it('comes back on its step, with Back working', async () => {
    await goTo(card('mail'))
    await goTo(card('docs', { at: 'one' }))
    trail.stop()
    begin()
    await settle()
    expect(app.place).toMatchObject({ cardId: 'docs', entry: { at: 'one' } })
    await walk(-1)
    expect(app.place).toMatchObject({ cardId: 'mail' })
  })

  it('an address that names a page wins', async () => {
    await goTo(card('mail'))
    trail.stop()
    begin({ linked: true })
    await settle()
    expect(app.shown).toEqual([])
    // The page the address opens is the step it arrived on: no stray Home behind it.
    await goTo(card('calendar'), { press: false })
    expect(names()).toEqual(['agent', 'calendar'])
    await goTo(card('docs'))
    expect(names()).toEqual(['agent', 'calendar', 'docs'])
  })

  it('a page the agent opens while the step is still coming is a step of its own', async () => {
    await goTo(card('mail'))
    const show = app.world.show
    app.world.show = async (step, current) => {
      const done = await show(step, current)
      app.place = card('docs')
      return done
    }
    await walk(-1)
    expect(names()).toEqual(['agent', 'docs'])
    expect(trail.at).toBe(1)
  })

  it('the same when the step is a page too: that page stays the step it was', async () => {
    await goTo(card('mail'))
    await goTo(card('calendar'))
    const show = app.world.show
    app.world.show = async (step, current) => {
      const done = await show(step, current)
      app.place = card('docs')
      return done
    }
    await walk(-1)
    expect(names()).toEqual(['agent', 'mail', 'docs'])
  })

  it('a page that comes back a little different is still the step landed on, Forward kept', async () => {
    await goTo(card('mail', { at: 'one' }))
    await goTo(card('calendar'))
    const show = app.world.show
    app.world.show = async (step, current) => {
      const done = await show(step, current)
      app.place = card('mail', { at: 'gone' })
      return done
    }
    trail.notePress()
    await walk(-1)
    expect(names()).toEqual(['agent', 'mail:gone', 'calendar'])
    expect(trail.at).toBe(1)
  })

  it('a new window starts its own trail', async () => {
    await goTo(card('mail'))
    trail.stop()
    window.history.replaceState({ __NA: true }, '')
    begin()
    expect(trail.all()).toHaveLength(1)
    expect(trail.canGoBack).toBe(false)
  })

  it('a card that came back as another is that card for every step on it', async () => {
    await goTo(card('old', { at: 'a' }))
    await goTo(card('old', { at: 'b' }))
    await goTo(card('mail'))
    const show = app.world.show
    app.world.show = async (step, current) => {
      await show(step, current)
      app.place = { ...(app.place as Extract<TrailPlace, { kind: 'card' }>), cardId: 'new' }
      return true
    }
    await walk(-1)
    expect(names()).toEqual(['agent', 'new:a', 'new:b', 'mail'])
  })
})

describe('what the arrows read', () => {
  it('names where each goes', async () => {
    const other = new App(appTrail)
    appTrail.start(other.world, { browser: false })
    appTrail.notePress()
    other.place = card('Docs')
    appTrail.note()
    await tick()
    expect(trailWalk.canGoBack).toBe(true)
    expect(trailWalk.hopFor(-1)).toEqual({ label: 'Home' })
    trailWalk.go(-1)
    await settle()
    expect(trailWalk.hopFor(1)).toEqual({ label: 'Docs' })
    appTrail.reset()
  })
})

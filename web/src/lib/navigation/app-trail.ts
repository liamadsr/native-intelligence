/**
 * Back and Forward across the whole app: one trail per window of what filled
 * the main area (Home and which chat, a page and where in it, settings and
 * which section). A step is anything that changes that; Back returns to what
 * filled it before. The rail's arrows, ⌘[ and ⌘], the browser's own Back and
 * Forward and a mouse's side buttons all walk it.
 *
 *   Recording  whatever moves the app says so (note), and one microtask later
 *              the place on screen is read and compared with the step we are
 *              on (settle). So several changes in one go are one step, and
 *              nothing here has to know what was pressed.
 *   A press    several places reached by one press (a page, then the item it
 *              opens on; a workspace, then the card asked for in it) are one
 *              step. A page moving by itself, with no press, changes the step
 *              it is on instead of adding one.
 *   Landing    Back and Forward show a step (TrailWorld.show). Nothing is
 *              recorded meanwhile, so landing never adds a step.
 *   Browser    every step is an entry of the browser's own history, with no
 *              address of its own (the app stays at /account), marked with
 *              the trail's id and the step's number. `popstate` reads the
 *              mark and lands. Off in a frame and in the public demo, where
 *              the trail works by itself.
 *   A reload   the steps are kept in sessionStorage, ids and titles only, so
 *              a refresh comes back on its step with Back working.
 *
 * This file is the trail alone. What it reads and shows (cards, chats,
 * settings, workspaces) is app/account/(dashboard)/navigation/app-trail-world.ts.
 *
 * Next's router: it reloads the page on a `popstate` whose state lacks its own
 * marks (`__NA`), so every entry here copies the current entry's state.
 */
import type { CardSpec } from '@/lib/chat-cards/kinds'

/** As many steps as a card's own history keeps. */
export const MAX_TRAIL_STEPS = 50
/** In sessionStorage; cleared at sign-out (main-chat/state-wipe.ts WIPE_KEY_PREFIXES). */
export const TRAIL_STORAGE_KEY = 'ni:app-trail'
/** A move inside a page this long after a press is the person's; later, the page moved by itself. */
export const PRESS_MOVES_MS = 1000
/** What one press goes on to open, this long after its first step, is the same step. */
export const SAME_PRESS_MS = 1500
/** The same, for a press that switched workspace: the new one's chat loads before its card opens. */
export const SAME_PRESS_WORKSPACE_MS = 8000
/** The longest the browser takes to answer history.go; past it, the trail stops waiting. */
const TRAVERSE_WAIT_MS = 1500

/** Which chat Home is on (chat/current-chat-store.ts CurrentChat). */
export type TrailChat = { kind: 'agent' } | { kind: 'code'; sessionId: string } | { kind: 'code-new' }
/** Where inside a card (one entry of its CardHistory). */
export type TrailEntry = Record<string, unknown>

export interface HomePlace {
  kind: 'home'
  chat: TrailChat
}
export interface CardPlace {
  kind: 'card'
  cardId: string
  spec: CardSpec
  entry?: TrailEntry
}
export interface SettingsPlace {
  kind: 'settings'
  subPath: string
  /** What closing settings returns to. */
  under: HomePlace | CardPlace
}
export type TrailPlace = HomePlace | CardPlace | SettingsPlace

/** Where the page's scroller stood: which one (its place in the layer) and how far. */
export interface TrailScroll {
  path: string
  top: number
}

export interface TrailStep {
  seq: number
  workspaceId: string | null
  place: TrailPlace
  /** The left bar's selected place. */
  rail?: string
  scroll?: TrailScroll
}

/** What the trail reads and moves. */
export interface TrailWorld {
  read: () => { workspaceId: string | null; place: TrailPlace }
  /** Show a step. False when it could not be (a workspace switch refused): the app is where it was. */
  show: (step: TrailStep, isCurrent: () => boolean) => Promise<boolean>
  /** Something in front that Back must not move under (a modal dialog). */
  blocked: () => boolean
  /** Counts the chats the person (or the agent) moved to, not those put back by a load or a workspace. */
  chatMoves: () => number
  rail: () => string
}

interface TrailMark {
  id: string
  seq: number
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

function sameEntry(a: TrailEntry | undefined, b: TrailEntry | undefined): boolean {
  if (a === b) return true
  const x = a ?? {}
  const y = b ?? {}
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((key) => same(x[key], y[key]))
}

/**
 * Is `now` the place `target` names? As samePlace, but a part only one of them
 * has says nothing: a step kept over a reload has just the parts its page had
 * read by then, and the page adds the rest as it mounts.
 */
export function isAtPlace(target: TrailPlace, now: TrailPlace): boolean {
  if (target.kind === 'settings' && now.kind === 'settings') return target.subPath === now.subPath
  if (target.kind !== 'card' || now.kind !== 'card') return samePlace(target, now)
  const x = target.entry ?? {}
  const y = now.entry ?? {}
  return target.cardId === now.cardId && Object.keys(x).every((key) => !(key in y) || same(x[key], y[key]))
}

export function samePlace(a: TrailPlace, b: TrailPlace): boolean {
  if (a.kind === 'home' && b.kind === 'home') return same(a.chat, b.chat)
  if (a.kind === 'card' && b.kind === 'card') return a.cardId === b.cardId && sameEntry(a.entry, b.entry)
  if (a.kind === 'settings' && b.kind === 'settings') return a.subPath === b.subPath && samePlace(a.under, b.under)
  return false
}

/** What the arrows' tooltip calls a step. */
export function placeLabel(place: TrailPlace): string {
  if (place.kind === 'settings') return 'Settings'
  if (place.kind === 'home') return place.chat.kind === 'agent' ? 'Home' : place.chat.kind === 'code' ? 'the coding chat' : 'the new coding chat'
  const open = place.entry?.open as { label?: string; ref?: string } | null | undefined
  const text = (open?.label ? [open.ref, open.label].filter(Boolean).join(' ') : place.spec.title).replace(/\s+/g, ' ').trim() || 'the page before'
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

const HOME: HomePlace = { kind: 'home', chat: { kind: 'agent' } }
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function markOf(state: unknown): TrailMark | null {
  const mark = (state as { niTrail?: unknown } | null | undefined)?.niTrail as Partial<TrailMark> | undefined
  return mark && typeof mark.id === 'string' && typeof mark.seq === 'number' ? { id: mark.id, seq: mark.seq } : null
}

export class AppTrail {
  private id = ''
  private steps: TrailStep[] = []
  private index = 0
  private nextSeq = 1
  private world: TrailWorld | null = null
  private browser = false
  private canStore: () => boolean = () => true

  private scheduled = false
  /** Counts landings: an older one still waiting gives way to a newer. */
  private landing = 0
  private applying = false
  /** The step really on screen: where a refused landing returns to. */
  private shown = 0
  /** The step a history.go we asked for will arrive at. */
  private expected: number | null = null
  /** Where to go on to from there: a second press before the browser answered the first. */
  private onwardTo: number | null = null
  private expectedTimer: ReturnType<typeof setTimeout> | null = null

  private press = { seq: 0, at: Number.NEGATIVE_INFINITY }
  /** The press that made the step we are on, and until when what it opens is the same step. */
  private made = { press: -1, until: Number.NEGATIVE_INFINITY }
  private moves = 0
  /** The address named a page, and it may still be coming: what opens before any press is the step we started on. */
  private arriving = false

  private version = 0
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getVersion = (): number => this.version
  private emit(): void {
    this.version++
    for (const listener of [...this.listeners]) listener()
  }

  // ── What the arrows read ────────────────────────────────────────────────

  get canGoBack(): boolean {
    return !!this.world && this.index > 0
  }
  get canGoForward(): boolean {
    return !!this.world && this.index < this.steps.length - 1
  }
  labelFor(delta: -1 | 1): string | null {
    const step = this.world ? this.steps[this.index + delta] : undefined
    return step ? placeLabel(step.place) : null
  }
  /** A step is being shown: nothing it moves is the person's doing. */
  get isLanding(): boolean {
    return this.applying
  }
  current(): TrailStep | undefined {
    return this.steps[this.index]
  }
  /** For tests. */
  all(): readonly TrailStep[] {
    return this.steps
  }
  get at(): number {
    return this.index
  }

  // ── Starting and stopping ───────────────────────────────────────────────

  /**
   * The dashboard is on screen. On an entry marked by this trail (a refresh, or
   * Back from a full page) it lands on that step, unless the address names a
   * page itself (`linked`).
   */
  start(world: TrailWorld, opts: { browser: boolean; linked?: boolean; canStore?: () => boolean }): void {
    this.world = world
    this.browser = opts.browser
    this.canStore = opts.canStore ?? (() => true)
    this.moves = world.chatMoves()
    this.arriving = !!opts.linked
    this.made = { press: -1, until: Number.NEGATIVE_INFINITY }
    const mark = this.browser ? markOf(window.history.state) : null
    const alive = this.steps.length > 0
    if (!alive && mark) this.adopt(mark)
    const now = world.read()
    const at = mark && mark.id === this.id ? this.steps.findIndex((s) => s.seq === mark.seq) : -1
    if (at >= 0) {
      this.index = this.shown = at
      if (opts.linked) this.steps[at] = { ...this.steps[at], ...now, scroll: undefined }
      else if (this.steps[at].workspaceId === now.workspaceId && isAtPlace(this.steps[at].place, now.place)) this.steps[at] = { ...this.steps[at], ...now }
      else void this.land(at)
    } else {
      // A new window's trail; or, back from a full page by a link, one more step of this one's.
      if (!alive) this.id = Math.random().toString(36).slice(2, 12)
      this.steps = [...(alive ? this.steps.slice(0, this.index + 1) : []), { seq: this.nextSeq++, ...now, rail: world.rail() }].slice(-MAX_TRAIL_STEPS)
      this.index = this.shown = this.steps.length - 1
    }
    this.stamp(true)
    this.store()
    if (this.browser) window.addEventListener('popstate', this.onPopState)
    this.emit()
  }

  stop(): void {
    window.removeEventListener('popstate', this.onPopState)
    this.landing++
    this.applying = false
    this.settleTraversal()
    this.world = null
    this.emit()
  }

  /** Take the steps this window kept before it was reloaded. */
  private adopt(mark: TrailMark): void {
    try {
      const kept = JSON.parse(window.sessionStorage.getItem(TRAIL_STORAGE_KEY) ?? 'null') as { id?: string; steps?: TrailStep[] } | null
      if (!kept || kept.id !== mark.id || !Array.isArray(kept.steps) || !kept.steps.length) return
      if (!kept.steps.every((s) => s && typeof s.seq === 'number' && s.place && typeof s.place.kind === 'string')) return
      this.id = kept.id
      this.steps = kept.steps
      this.nextSeq = Math.max(...kept.steps.map((s) => s.seq)) + 1
    } catch {
      // Storage blocked or unreadable: a trail of its own.
    }
  }

  private store(): void {
    if (!this.browser || !this.canStore()) return
    try {
      window.sessionStorage.setItem(TRAIL_STORAGE_KEY, JSON.stringify({ id: this.id, steps: this.steps }))
    } catch {
      // Storage blocked or full: a reload starts a new trail.
    }
  }

  /** The page is going (pagehide): the last scroll offsets with it. */
  save(): void {
    if (this.world) this.store()
  }

  /** The browser is already on another step's entry, and its popstate has yet to reach us (Next's own listener draws first). */
  private get browserMoved(): boolean {
    const mark = this.browser ? markOf(window.history.state) : null
    return !!mark && mark.id === this.id && mark.seq !== this.steps[this.index]?.seq
  }

  /**
   * The browser's current entry wears this step's mark: Next rewrites the entry
   * on a refresh or a route change. An entry with another step's mark keeps it,
   * unless we know it for ours (`force`): that step would be lost.
   */
  private stamp(force = false): void {
    const step = this.steps[this.index]
    if (!this.browser || !step || this.expected !== null) return
    const mark = markOf(window.history.state)
    if (mark && mark.id === this.id && (mark.seq === step.seq || !force)) return
    window.history.replaceState({ ...window.history.state, niTrail: { id: this.id, seq: step.seq } }, '')
  }

  // ── Recording ───────────────────────────────────────────────────────────

  /** A press (pointer or key) anywhere. `more`: the same press ending, not a new one. */
  notePress(more = false): void {
    if (!more) this.press.seq++
    this.press.at = clock()
  }
  get pressCount(): number {
    return this.press.seq
  }

  /** Something that may fill the main area moved. */
  note = (): void => {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.settle()
    })
  }

  /** The left bar's selected place moved for the step on screen. */
  noteRail = (): void => {
    // After the settle the same change scheduled, whichever was first.
    queueMicrotask(() =>
      queueMicrotask(() => {
        const step = this.steps[this.index]
        if (!this.world || this.applying || !step) return
        if (step.rail === this.world.rail()) return
        step.rail = this.world.rail()
        this.store()
      }),
    )
  }

  noteScroll(scroll: TrailScroll): void {
    const step = this.steps[this.index]
    if (!this.applying && step) step.scroll = scroll
  }

  private settle(): void {
    if (!this.world || this.applying || this.expected !== null || this.browserMoved) return
    this.stamp()
    const now = this.world.read()
    const was = this.steps[this.index]
    const moves = this.world.chatMoves()
    const chatMoved = moves !== this.moves
    this.moves = moves
    if (!was.workspaceId) was.workspaceId = now.workspaceId
    const sameWorkspace = !now.workspaceId || was.workspaceId === now.workspaceId
    if (sameWorkspace && samePlace(was.place, now.place)) {
      // The same place, as the card holds it now: landing on it finds the card's own step.
      was.place = now.place
      return
    }

    // Settings closed: back on the step it was opened from, not a new one.
    if (sameWorkspace && was.place.kind === 'settings' && now.place.kind !== 'settings') {
      let under = this.index - 1
      while (under >= 0 && this.steps[under].place.kind === 'settings') under--
      const step = this.steps[under]
      if (step && step.workspaceId === was.workspaceId && isAtPlace(step.place, now.place)) {
        const delta = under - this.index
        this.index = this.shown = under
        this.traverse(delta, under)
        this.store()
        this.emit()
        return
      }
      if (isAtPlace(was.place.under, now.place)) return this.replace(now)
    }

    if (this.arriving && this.press.seq === 0) {
      this.put(now)
      return
    }
    const at = clock()
    const pressed = this.press.seq !== this.made.press
    const samePress = !pressed && at <= this.made.until
    const insideCard = sameWorkspace && was.place.kind === 'card' && now.place.kind === 'card' && was.place.cardId === now.place.cardId
    const chatPutBack = was.place.kind === 'home' && now.place.kind === 'home' && sameWorkspace && !chatMoved
    // Nothing pressed yet in this load: the window learns which workspace it is in.
    const placed = !sameWorkspace && this.press.seq === 0
    if (samePress || chatPutBack || placed || (insideCard && !(pressed && at - this.press.at <= PRESS_MOVES_MS))) return this.replace(now)
    this.push(now, !sameWorkspace)
  }

  private replace(now: { workspaceId: string | null; place: TrailPlace }): void {
    const before = this.steps[this.index - 1]
    if (before && before.workspaceId === now.workspaceId && samePlace(before.place, now.place)) {
      // Back where it was before this step (an item gone from its list): that step, not the same place twice.
      this.index = this.shown = this.index - 1
      this.traverse(-1, this.index)
      this.store()
      this.emit()
      return
    }
    this.put(now)
  }

  /** The step we are on is this place. */
  private put(now: { workspaceId: string | null; place: TrailPlace }): void {
    this.steps[this.index] = { ...this.steps[this.index], ...now, scroll: undefined, rail: this.world?.rail() }
    this.store()
    this.emit()
  }

  private push(now: { workspaceId: string | null; place: TrailPlace }, newWorkspace: boolean): void {
    const step: TrailStep = { seq: this.nextSeq++, ...now, rail: this.world?.rail() }
    this.steps = [...this.steps.slice(0, this.index + 1), step].slice(-MAX_TRAIL_STEPS)
    this.index = this.shown = this.steps.length - 1
    const at = clock()
    this.made =
      at - this.press.at <= SAME_PRESS_MS
        ? { press: this.press.seq, until: at + (newWorkspace ? SAME_PRESS_WORKSPACE_MS : SAME_PRESS_MS) }
        : { press: -1, until: Number.NEGATIVE_INFINITY }
    if (this.browser) window.history.pushState({ ...window.history.state, niTrail: { id: this.id, seq: step.seq } }, '')
    this.store()
    this.emit()
  }

  // ── Back and Forward ────────────────────────────────────────────────────

  /** One step back (-1) or forward (1), as an arrow, a key or a side button asks. False when it goes nowhere. */
  go = (delta: -1 | 1): boolean => {
    if (!this.world) return false
    const target = (this.onwardTo ?? this.expected ?? this.index) + delta
    if (target < 0 || target >= this.steps.length || this.world.blocked()) return false
    if (this.expected !== null) {
      // One traversal at a time: browsers don't agree on what two asked at once do.
      this.onwardTo = target
    } else if (this.browser) {
      this.stamp()
      this.traverse(delta, target)
    } else void this.land(target)
    return true
  }

  /** Move the browser's own history by `delta`, to the entry of step `target`. */
  private traverse(delta: number, target: number): void {
    if (!this.browser || !delta) return
    if (this.expectedTimer) clearTimeout(this.expectedTimer)
    this.expected = target
    this.expectedTimer = setTimeout(() => {
      this.settleTraversal()
      // It never moved: the entry we are on is this step's.
      this.stamp(true)
      this.note()
    }, TRAVERSE_WAIT_MS)
    window.history.go(delta)
  }

  private settleTraversal(): void {
    if (this.expectedTimer) clearTimeout(this.expectedTimer)
    this.expectedTimer = null
    this.expected = this.onwardTo = null
  }

  private onPopState = (e: PopStateEvent): void => {
    if (!this.world) return
    const mark = markOf(e.state)
    if (!mark || mark.id !== this.id) {
      this.settleTraversal()
      return
    }
    let at = this.steps.findIndex((s) => s.seq === mark.seq)
    if (at < 0) {
      if (mark.seq > this.steps[0].seq) {
        this.stamp(true)
        return
      }
      // Older than the trail remembers: Home, rather than a Back that does nothing.
      this.steps = [{ seq: mark.seq, workspaceId: this.steps[this.index].workspaceId, place: HOME, rail: 'home' }, ...this.steps]
      this.index++
      this.shown++
      at = 0
    }
    const onwardTo = this.expected === at ? this.onwardTo : null
    if (this.expected === null || this.expected === at) this.settleTraversal()
    if (onwardTo !== null && onwardTo !== at && !this.world.blocked()) {
      this.traverse(onwardTo - at, onwardTo)
      return
    }
    if (at === this.index) {
      // Where the app already is (settings closed, a refused step undone).
      this.note()
      return
    }
    if (this.world.blocked()) {
      this.traverse(this.index - at, this.index)
      return
    }
    void this.land(at)
  }

  private async land(at: number): Promise<void> {
    const world = this.world
    if (!world) return
    const token = ++this.landing
    const isCurrent = () => token === this.landing
    const presses = this.press.seq
    const step = this.steps[at]
    this.applying = true
    this.arriving = false
    this.index = at
    this.emit()
    let landed = false
    try {
      landed = await world.show(step, isCurrent)
    } catch {
      landed = false
    }
    if (!isCurrent()) return
    this.applying = false
    this.moves = world.chatMoves()
    // What the page goes on to do by itself now belongs to this step.
    this.made = { press: presses, until: clock() + SAME_PRESS_MS }
    // Stopped by a press, but in the step's workspace by then: no refusal, there is no going back to the other.
    const switched = !!step.workspaceId && step.workspaceId !== this.steps[this.shown]?.workspaceId && world.read().workspaceId === step.workspaceId
    if (!landed && !switched && at !== this.shown) {
      this.index = this.shown
      this.traverse(this.shown - at, this.shown)
    } else {
      this.shown = at
      if (this.press.seq === presses) this.agree(at, world.read())
    }
    this.store()
    this.emit()
    this.note()
  }

  /** The step as it was shown: a card gone from the chat came back as another, for every step on it. */
  private agree(at: number, now: { workspaceId: string | null; place: TrailPlace }): void {
    const cardOf = (place: TrailPlace) => (place.kind === 'settings' ? place.under : place)
    const old = cardOf(this.steps[at].place)
    const real = cardOf(now.place)
    const cards = old.kind === 'card' && real.kind === 'card'
    const cameBack = cards && old.cardId !== real.cardId && old.spec.kind === real.spec.kind && old.spec.title === real.spec.title
    if (this.steps[at].place.kind !== now.place.kind || old.kind !== real.kind || (cards && old.cardId !== real.cardId && !cameBack)) {
      // Something else came in front meanwhile (a page the agent opened): a step of its own, not this one.
      this.made = { press: -1, until: Number.NEGATIVE_INFINITY }
      return
    }
    if (cameBack) {
      const swap = <P extends TrailPlace>(place: P): P =>
        place.kind === 'settings'
          ? { ...place, under: swap(place.under) }
          : place.kind === 'card' && place.cardId === old.cardId
            ? { ...place, cardId: real.cardId }
            : place
      this.steps = this.steps.map((s) => ({ ...s, place: swap(s.place) }))
    }
    this.steps[at] = { ...this.steps[at], ...now }
  }

  /** Tests: a new window. */
  reset(): void {
    if (this.world) this.stop()
    this.id = ''
    this.steps = []
    this.index = this.shown = 0
    this.nextSeq = 1
    this.press = { seq: 0, at: Number.NEGATIVE_INFINITY }
    this.scheduled = false
  }
}

/** This window's trail. */
export const appTrail = new AppTrail()

/** The trail as the arrows draw it (card-history.tsx CardHistoryButtons). */
export const trailWalk = {
  subscribe: appTrail.subscribe,
  getVersion: appTrail.getVersion,
  get canGoBack() {
    return appTrail.canGoBack
  },
  get canGoForward() {
    return appTrail.canGoForward
  },
  hopFor: (delta: -1 | 1) => {
    const label = appTrail.labelFor(delta)
    return label === null ? null : { label }
  },
  go: (delta: number) => (delta === -1 || delta === 1 ? appTrail.go(delta) : false),
}

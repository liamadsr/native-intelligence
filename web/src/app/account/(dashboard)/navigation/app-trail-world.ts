/**
 * What the window's trail (lib/navigation/app-trail.ts) reads and shows: the
 * card in front and where inside it, which chat Home is on, settings, the
 * workspace. Reading is a few module values; showing a step goes through the
 * same doors a press does (the chat's card store, the current chat's one
 * writer, the settings overlay, the workspace switch), then waits until the
 * place is really there.
 *
 * What only React holds (settings, the workspace switch) comes from
 * app-trail-mount.tsx; the chat's cards from main-chat-host.tsx (cardHost).
 */
import { frontCard, closeFrontCards } from '@/components/chat-cards/front-card'
import type { CardHistory } from '@/components/chat-cards/card-history'
import type { OpenCardRequest } from '@/lib/chat-cards/open-card'
import { leaveFullChat } from '@/lib/app-layout'
import {
  appTrail,
  isAtPlace,
  type CardPlace,
  type HomePlace,
  type TrailPlace,
  type TrailScroll,
  type TrailStep,
  type TrailWorld,
} from '@/lib/navigation/app-trail'
import { currentChatMoves, getCurrentChat, setCurrentChat } from '../chat/current-chat-store'
import { restoreSelectedPlace, selectedPlace, type SelectedPlace } from '../rail/selected-place'

/** The main chat's cards, as the trail asks for them. */
export interface TrailCards {
  /** The card is one of this chat's. */
  has: (id: string) => boolean
  /** Full screen, where it was left. */
  show: (id: string) => void
  history: (id: string) => CardHistory
  /** Open one that is gone from the chat; its new id. */
  open: (request: OpenCardRequest) => string | null
}

/** The main chat of a workspace, once its thread is in (at once when it holds `cardId`): null when that chat goes first. */
export type TrailCardHost = (workspaceId: string | null, cardId?: string) => Promise<TrailCards | null>

export interface TrailShell {
  /** The workspace whose chat is on screen. */
  workspaceId: () => string | null
  settings: () => { isOpen: boolean; subPath: string }
  openSettings: (subPath: string) => void
  closeSettings: () => void
  /** False when it was refused (a recording, a workspace no longer theirs). */
  switchWorkspace: (workspaceId: string) => boolean
  /** A switch is under way, its curtain included: another asked for meanwhile is ignored. */
  switching: () => boolean
}

/** The longest a step takes to be on screen; past it, it stands as it is. */
const ARRIVE_MS = 2000
/** The same with a workspace or a whole chat to load first. */
const LOAD_MS = 8000
/** When a list's rows may have been drawn, after the page is there (ms). */
const SCROLL_TRIES = [0, 50, 120, 250, 500, 800, 1200]

const LAYER = '[data-chat-card-fullscreen]'

let cardHost: TrailCardHost | null = null

/** The main chat says how to reach its cards. Returns its release. */
export function registerTrailCards(host: TrailCardHost): () => void {
  cardHost = host
  return () => {
    if (cardHost === host) cardHost = null
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Until `there()`, `ms` at most, or the person presses something else (what they asked for since is theirs).
 * `through`: presses don't end it (a workspace switch goes on whatever is pressed).
 */
async function until(there: () => boolean, isCurrent: () => boolean, ms: number, through = false): Promise<boolean> {
  const presses = appTrail.pressCount
  const end = Date.now() + ms
  while (!there()) {
    if (!isCurrent() || (!through && appTrail.pressCount !== presses) || Date.now() > end) return false
    await wait(16)
  }
  return true
}

/**
 * A modal dialog in front (Radix's, or one of our own): Back changes nothing
 * under it. Settings are a place of the trail; popovers and menus sit in a
 * popper's wrapper and are no dialog to answer.
 */
export function modalInFront(): boolean {
  if (typeof document === 'undefined') return false
  const open = document.querySelectorAll<HTMLElement>(
    '[role="dialog"][data-state="open"], [role="alertdialog"]:not([data-state="closed"]), [aria-modal="true"]:not([data-state="closed"])',
  )
  return Array.from(open).some((el) => {
    if (el.hasAttribute('data-settings-overlay') || el.closest('[data-radix-popper-content-wrapper]')) return false
    // One left open in a page put away is out of sight.
    return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })
  })
}

// ── Scroll ──────────────────────────────────────────────────────────────────

const frontLayer = () => {
  const front = frontCard()
  return front ? document.querySelector<HTMLElement>(`[data-chat-card-fullscreen="${CSS.escape(front.id)}"]`) : null
}

/** The page's main scroller moved: which one and how far. Null for anything smaller (a side list, a text box). */
export function mainScrollOf(target: EventTarget | null): TrailScroll | null {
  if (!(target instanceof HTMLElement)) return null
  const layer = target.closest<HTMLElement>(LAYER)
  if (!layer || layer !== frontLayer()) return null
  if (target.clientHeight < layer.clientHeight / 2 || target.clientWidth < layer.clientWidth / 3) return null
  const path: number[] = []
  for (let el: Element = target; el !== layer; ) {
    const parent: Element | null = el.parentElement
    if (!parent) return null
    path.unshift(Array.prototype.indexOf.call(parent.children, el))
    el = parent
  }
  return { path: path.join('.'), top: Math.round(target.scrollTop) }
}

/** Put the page back where it was scrolled, as its rows are drawn; the person's own scroll or press ends it. */
function restoreScroll(scroll: TrailScroll, isCurrent: () => boolean): void {
  const presses = appTrail.pressCount
  let over = false
  const stop = () => {
    over = true
    window.removeEventListener('wheel', stop, true)
    window.removeEventListener('touchmove', stop, true)
  }
  window.addEventListener('wheel', stop, { capture: true, passive: true })
  window.addEventListener('touchmove', stop, { capture: true, passive: true })
  const place = () => {
    if (over) return
    if (!isCurrent() || appTrail.pressCount !== presses) return stop()
    const el = scroll.path.split('.').reduce<Element | null>((at, i) => at?.children[Number(i)] ?? null, frontLayer())
    if (!el) return
    if (Math.abs(el.scrollTop - scroll.top) > 1) el.scrollTop = scroll.top
    if (Math.abs(el.scrollTop - scroll.top) <= 1) stop()
  }
  for (const ms of SCROLL_TRIES) setTimeout(place, ms)
  setTimeout(stop, SCROLL_TRIES[SCROLL_TRIES.length - 1] + 1)
}

// ── The world ───────────────────────────────────────────────────────────────

function mainPlace(): HomePlace | CardPlace {
  const front = frontCard()
  if (!front) return { kind: 'home', chat: getCurrentChat() }
  return { kind: 'card', cardId: front.id, spec: front.spec, entry: front.history?.currentEntry() }
}

export function createTrailWorld(shell: TrailShell): TrailWorld {
  const readPlace = (): TrailPlace => {
    const settings = shell.settings()
    return settings.isOpen ? { kind: 'settings', subPath: settings.subPath, under: mainPlace() } : mainPlace()
  }

  /** The place under settings, or the whole step. False when its card can't be opened. */
  const showMain = async (step: TrailStep, place: HomePlace | CardPlace, isCurrent: () => boolean, loading: boolean): Promise<boolean> => {
    const rail = (step.rail ?? 'home') as SelectedPlace
    if (place.kind === 'home') {
      // A new load's chat is being put back meanwhile (current-chat-store.ts): after it.
      if (loading) await cardHost?.(step.workspaceId)
      if (!isCurrent()) return false
      // Put away, not minimised: no flight into the tile.
      closeFrontCards()
      const chat = getCurrentChat()
      if (JSON.stringify(chat) !== JSON.stringify(place.chat)) setCurrentChat(place.chat, { from: 'history' })
      restoreSelectedPlace(rail, null)
      await until(() => !frontCard(), isCurrent, ARRIVE_MS)
      return true
    }
    await until(() => !!cardHost, isCurrent, LOAD_MS)
    const cards = await cardHost?.(step.workspaceId, place.cardId)
    if (!cards || !isCurrent()) return false
    let id = place.cardId
    leaveFullChat()
    if (cards.has(id)) {
      // Its place first, so it never shows where it was before.
      if (place.entry) cards.history(id).landOn(place.entry)
      restoreSelectedPlace(rail, id)
      if (frontCard()?.id !== id) cards.show(id)
    } else {
      const opened = cards.open({ spec: place.spec, from: 'history', flip: true })
      if (!opened) return false
      id = opened
      if (place.entry) cards.history(id).landOn(place.entry)
      restoreSelectedPlace(rail, id)
    }
    await until(() => frontCard()?.id === id, isCurrent, ARRIVE_MS)
    if (frontCard()?.id !== id) return false
    const target: CardPlace = { ...place, cardId: id }
    await until(() => isAtPlace(target, mainPlace()), isCurrent, ARRIVE_MS / 4)
    if (step.scroll && step.place.kind === 'card' && isCurrent()) restoreScroll(step.scroll, isCurrent)
    return true
  }

  return {
    read: () => ({ workspaceId: shell.workspaceId(), place: readPlace() }),
    rail: selectedPlace,
    chatMoves: currentChatMoves,
    blocked: modalInFront,
    show: async (step, isCurrent) => {
      // A load: the window learns its workspace first.
      const loading = !shell.workspaceId() || !cardHost
      if (step.workspaceId && !shell.workspaceId()) await until(() => !!shell.workspaceId(), isCurrent, LOAD_MS)
      // One switch at a time: until it is over, the workspace read may be the one being left.
      if (shell.switching() && !(await until(() => !shell.switching(), isCurrent, LOAD_MS, true))) return false
      let moved = false
      if (step.workspaceId && step.workspaceId !== shell.workspaceId()) {
        if (!shell.switchWorkspace(step.workspaceId)) return false
        moved = true
        if (!(await until(() => shell.workspaceId() === step.workspaceId, isCurrent, LOAD_MS, true))) return false
      }
      const { place } = step
      const inSettings = place.kind === 'settings'
      const under = inSettings ? place.under : place
      // From one settings section to another, what is under them stands.
      const underStands = inSettings && !moved && !loading && isAtPlace(under, mainPlace())
      if (!inSettings && shell.settings().isOpen) shell.closeSettings()
      if (!underStands && !(await showMain(step, under, isCurrent, loading || moved))) return false
      if (!isCurrent()) return false
      if (inSettings) shell.openSettings(place.subPath)
      await until(() => shell.settings().isOpen === inSettings, isCurrent, ARRIVE_MS)
      return true
    },
  }
}

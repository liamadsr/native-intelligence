// The slide deck presented during a take: which page is up, and every press on it (Back, Next, a press on the slide,
// leaving the Studio's page, other presses on the floating control), kept as wall-clock times (ms since the epoch)
// because the presses come from two windows (the Record dialog and the Mac's floating control) and the take's start on
// the screen file's clock is only known well once it has recorded a while. At Stop the log is placed on that clock:
// what the take's edit opens with (engine/take-project.ts takeDeck and firstCut). No UI here.
import { assetHref } from '@/lib/studio/engine/asset-base'
import type { EditorAsset } from '@/lib/studio/engine/contracts'
import type { TakeSlides } from '@/lib/studio/engine/take-project'

/**
 * A deck chosen for a take: its id, its name and a picture to show of each page, in order. A deck from the Studio's
 * library has its `pages` (the images the take's edit shows). A deck opened from this computer (local-deck.ts) has
 * pictures drawn here, and `saved`: its pages once the Studio's library holds it, null when it could not be saved.
 */
export type PresentedDeck = { deckId: string; name: string; pictures: string[]; pages?: EditorAsset[]; saved?: Promise<EditorAsset[] | null> }

/** A deck of the library's, presented from its pages. */
export const libraryDeck = (deckId: string, name: string, pages: EditorAsset[]): PresentedDeck =>
  ({ deckId, name, pages, pictures: pages.map((page) => assetHref(page.file)) })

/** A press on the deck: to a page, the slides shown again, back to the app, or another press on the control. */
export type SlideAction = { kind: 'go'; page: number } | { kind: 'show' } | { kind: 'hide' } | { kind: 'press' }

type Entry = SlideAction & { at: number }

/** The most of each kind the Studio takes (its recording schema). */
const MOST = 20_000

export class SlideLog {
  /** The page up now. */
  page: number
  private entries: Entry[] = []

  /** `at`: when the deck was chosen (before the countdown): the page it opens on counts from the take's first frame. */
  constructor(readonly deck: PresentedDeck, page = 0, at = Date.now()) {
    this.page = this.clamp(page)
    this.entries.push({ kind: 'go', page: this.page, at })
  }

  private clamp(page: number) {
    return Math.max(0, Math.min(this.deck.pictures.length - 1, Math.round(Number.isFinite(page) ? page : 0)))
  }

  /** Note a press; answers the page up after it. A move to the page already up only shows the slides again. */
  note(action: SlideAction, at = Date.now()): number {
    if (!Number.isFinite(at) || this.entries.length >= MOST * 3) return this.page
    if (action.kind === 'go') {
      const page = this.clamp(action.page)
      if (page === this.page) this.entries.push({ kind: 'show', at })
      else { this.page = page; this.entries.push({ kind: 'go', page, at }) }
    } else this.entries.push({ ...action, at })
    return this.page
  }

  /**
   * The log on the screen file's clock: `zero` is when its first frame was taken (ms since the epoch), `durationMs`
   * how long it is. Presses before the first frame (the countdown) count from 0, the last of them winning. `pages`:
   * the deck's in the library (a deck opened from this computer has them once saved there), else the deck's own.
   */
  onClock(zero: number, durationMs: number, pages = this.deck.pages ?? []): TakeSlides {
    const ms = (at: number) => Math.max(0, Math.min(Math.max(0, durationMs), Math.round(at - zero)))
    const of = (kind: Entry['kind']) => this.entries.filter((e) => e.kind === kind)
    // Before the first frame every press lands at 0, so the order they were made in says what the take opens on.
    let opensOn: 'slides' | 'screen' = 'slides'
    for (const e of this.entries) if (e.at <= zero && e.kind !== 'press') opensOn = e.kind === 'hide' ? 'screen' : 'slides'
    return {
      deckId: this.deck.deckId,
      name: this.deck.name,
      pages,
      changes: of('go').slice(-MOST).map((e) => ({ ms: ms(e.at), page: (e as { page: number }).page })),
      shows: of('show').slice(-MOST).map((e) => ms(e.at)),
      hides: of('hide').slice(-MOST).map((e) => ms(e.at)),
      presses: of('press').slice(-MOST).map((e) => ms(e.at)),
      ...(opensOn === 'screen' ? { opensOn } : {}),
    }
  }
}

/**
 * When the screen file's first frame was taken, from the recorder's reports of how long it has recorded: the earliest
 * `now - elapsed` (a report only arrives late, never early). `start` is the first guess, when the recorder said it
 * started.
 */
export function screenZero(start: number, samples: { now: number; elapsedMs: number }[]): number {
  let zero = start
  for (const s of samples) if (s.elapsedMs > 0 && Number.isFinite(s.now)) zero = Math.min(zero, s.now - s.elapsedMs)
  return zero
}

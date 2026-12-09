// The slide log of a take: presses kept as wall-clock times, placed on the screen file's clock at Stop.
import { describe, expect, it } from 'vitest'
import type { EditorAsset } from '@/lib/studio/engine/contracts'
import { SlideLog, libraryDeck, screenZero } from '../slides'

const hex = (n: number) => n.toString(16).padStart(64, '0')
const page = (n: number): EditorAsset => ({ id: `page-${n}`, name: `Slide ${n}.png`, kind: 'image', file: `assets/${hex(n)}.png`, sha256: hex(n), bytes: 100 + n, width: 1920, height: 1080, hasAudio: false, sourceCursorHidden: false })
const deck = libraryDeck('a'.repeat(64), 'Launch deck', [page(1), page(2), page(3)])

describe('SlideLog', () => {
  it('presents a library deck from its pages’ pictures', () => {
    expect(deck.pictures).toEqual([1, 2, 3].map((n) => `/assets/${hex(n)}.png`))
  })

  it('keeps a deck opened from this computer by its pictures, and takes the library’s pages at Stop', () => {
    const local = { deckId: 'b'.repeat(64), name: 'From the Mac', pictures: ['data:image/jpeg;base64,AA', 'data:image/jpeg;base64,BB'] }
    const log = new SlideLog(local, 0, 1_000)
    expect(log.note({ kind: 'go', page: 5 }, 2_000)).toBe(1)
    expect(log.onClock(1_000, 5_000).pages).toEqual([])
    expect(log.onClock(1_000, 5_000, [page(1), page(2)])).toMatchObject({ deckId: 'b'.repeat(64), pages: [page(1), page(2)], changes: [{ ms: 0, page: 0 }, { ms: 1_000, page: 1 }] })
  })

  it('places every press on the screen clock, the countdown’s at 0', () => {
    const log = new SlideLog(deck, 0, 1_000)
    log.note({ kind: 'go', page: 1 }, 2_000) // during the countdown
    log.note({ kind: 'go', page: 2 }, 9_000)
    log.note({ kind: 'show' }, 12_000)
    log.note({ kind: 'hide' }, 13_000)
    log.note({ kind: 'press' }, 14_000)
    const slides = log.onClock(4_000, 20_000)
    expect(slides).toMatchObject({ deckId: deck.deckId, name: 'Launch deck', changes: [{ ms: 0, page: 0 }, { ms: 0, page: 1 }, { ms: 5000, page: 2 }], shows: [8000], hides: [9000], presses: [10000] })
    expect(slides.pages).toHaveLength(3)
  })

  it('keeps to the deck’s pages; a move to the page already up only shows the slides again', () => {
    const log = new SlideLog(deck, 0, 0)
    expect(log.note({ kind: 'go', page: 9 }, 100)).toBe(2)
    expect(log.note({ kind: 'go', page: 2 }, 200)).toBe(2)
    expect(log.note({ kind: 'go', page: -3 }, 300)).toBe(0)
    const slides = log.onClock(0, 1_000)
    expect(slides.changes).toEqual([{ ms: 0, page: 0 }, { ms: 100, page: 2 }, { ms: 300, page: 0 }])
    expect(slides.shows).toEqual([200])
  })

  it('says what the take opens on from the order of the countdown’s presses', () => {
    // Left for the app during the countdown: opens on the app.
    const away = new SlideLog(deck, 0, 1_000)
    away.note({ kind: 'hide' }, 2_000)
    away.note({ kind: 'press' }, 2_500)
    expect(away.onClock(4_000, 10_000).opensOn).toBe('screen')
    // Then Next before the first frame: opens on the slides again.
    away.note({ kind: 'go', page: 1 }, 3_000)
    expect(away.onClock(4_000, 10_000).opensOn).toBeUndefined()
    // A hide after the first frame is a cut in the take, not its opening.
    const later = new SlideLog(deck, 0, 1_000)
    later.note({ kind: 'hide' }, 6_000)
    expect(later.onClock(4_000, 10_000)).toMatchObject({ hides: [2_000] })
    expect(later.onClock(4_000, 10_000).opensOn).toBeUndefined()
  })

  it('keeps presses after the end at the end', () => {
    const log = new SlideLog(deck, 0, 0)
    log.note({ kind: 'go', page: 1 }, 50_000)
    expect(log.onClock(0, 10_000).changes.at(-1)).toEqual({ ms: 10_000, page: 1 })
  })
})

describe('screenZero', () => {
  it('takes the earliest now − elapsed (a report only arrives late)', () => {
    expect(screenZero(10_000, [{ now: 10_500, elapsedMs: 900 }, { now: 11_000, elapsedMs: 1_350 }, { now: 11_300, elapsedMs: 0 }])).toBe(9_600)
    expect(screenZero(10_000, [])).toBe(10_000)
  })
})

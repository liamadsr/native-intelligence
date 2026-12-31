// The Studio page and the floating control: the deck handed over with the take's content, and presses on it sent back.
import { describe, expect, it } from 'vitest'
import { isHandoff, isSlidePress, listenSlidePresses, sendSlidePress, SLIDE_EVENT } from '../channel'
import { slideKey } from '@/components/studio/prompter/SlidesPresenter'
import { slidesWhere } from '@/components/studio/ui/RecordDialog'

const base = { sessionId: 's1', lines: [], items: [], following: 'on' }

describe('the deck in the handoff', () => {
  it('is optional, and when there its page is one of its pages', () => {
    expect(isHandoff(base)).toBe(true)
    expect(isHandoff({ ...base, slides: { name: 'Deck', pages: ['/a.png', '/b.png'], page: 1 } })).toBe(true)
    expect(isHandoff({ ...base, slides: { name: 'Deck', pages: ['/a.png'], page: 1 } })).toBe(false)
    expect(isHandoff({ ...base, slides: { name: 'Deck', pages: [], page: 0 } })).toBe(false)
  })
})

describe('slide presses', () => {
  it('are checked before the page takes them', () => {
    expect(isSlidePress({ sessionId: 's1', kind: 'go', page: 2, at: 1 })).toBe(true)
    expect(isSlidePress({ sessionId: 's1', kind: 'show', at: 1 })).toBe(true)
    expect(isSlidePress({ sessionId: 's1', kind: 'hide', at: 1 })).toBe(false)
    expect(isSlidePress({ sessionId: 's1', kind: 'go', page: -1, at: 1 })).toBe(false)
    expect(isSlidePress({ sessionId: 's1', kind: 'press', at: Number.NaN })).toBe(false)
  })

  it('reach the page of their own take only', async () => {
    const handlers: ((e: { payload: unknown }) => void)[] = []
    const events = Promise.resolve({
      emit: async (event: string, payload: unknown) => { if (event === SLIDE_EVENT) for (const h of handlers) h({ payload }) },
      listen: async (event: string, cb: (e: { payload: unknown }) => void) => { if (event === SLIDE_EVENT) handlers.push(cb); return () => {} },
    })
    const got: unknown[] = []
    listenSlidePresses('s1', (press) => got.push(press), events)
    await new Promise((r) => setTimeout(r, 0))
    sendSlidePress({ sessionId: 's2', kind: 'show', at: 5 }, events)
    sendSlidePress({ sessionId: 's1', kind: 'go', page: 1, at: 6 }, events)
    await new Promise((r) => setTimeout(r, 0))
    expect(got).toEqual([{ sessionId: 's1', kind: 'go', page: 1, at: 6 }])
  })
})

describe('the presenter', () => {
  it('pages with a presentation app’s keys', () => {
    expect(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].map(slideKey)).toEqual([1, 1, 1, 1, 1])
    expect(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].map(slideKey)).toEqual([-1, -1, -1, -1])
    expect(slideKey('a')).toBe(0)
  })

  it('says where the deck is presented, and warns when a whole-screen share would show it', () => {
    expect(slidesWhere('desktop', false, false, false).text).toMatch(/To present/)
    expect(slidesWhere('desktop', true, false, false).text).toMatch(/Choose a deck/)
    expect(slidesWhere('desktop', true, true, false).text).toMatch(/floating control/)
    expect(slidesWhere('browser', true, true, true)).toMatchObject({ warn: true })
    expect(slidesWhere('browser', true, true, false).text).toMatch(/Shown here/)
  })
})

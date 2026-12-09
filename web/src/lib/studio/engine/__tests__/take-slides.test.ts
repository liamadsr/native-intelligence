// A take that presented a slide deck: the deck goes into the take's edit, and the first cut moves between the slides
// and the app from what the person did. Made-up media: a 20 s screen take at 30 fps and a three-page deck.
import { describe, expect, it } from 'vitest'
import { EditorProjectSchema, type EditorAsset } from '../contracts'
import { buildTakeProject, firstCut, takeDeck, type TakeMedia, type TakeSlides } from '../take-project'
import { punchIn } from '../punch'
import { slideForClipFrame } from '../shots'
import { scheduleProject } from '../timeline'

const hex = (n: number) => n.toString(16).padStart(64, '0')
const DECK = 'd'.repeat(64)
const ID = '11111111-2222-4333-8444-555555555555'

function video(id: string, n: number, seconds: number, fps: number, extra: Partial<EditorAsset> = {}): EditorAsset {
  return { id, name: `${id}.mp4`, kind: 'video', file: `assets/${hex(n)}.mp4`, sha256: hex(n), bytes: 1000 + n, width: 1920, height: 1080,
    sourceFps: fps, sourceFrames: Math.round(seconds * fps), durationSeconds: seconds, hasAudio: false, sourceCursorHidden: false, ...extra }
}
function page(n: number): EditorAsset {
  return { id: `page-${n}`, name: `Slide ${n}.png`, kind: 'image', file: `assets/${hex(100 + n)}.png`, sha256: hex(100 + n), bytes: 2000 + n, width: 1920, height: 1080, hasAudio: false, sourceCursorHidden: false }
}
const pages = [page(1), page(2), page(3)]
const action = (t: number, kind: string) => ({ t, end: t, kind, label: kind, box: null })
const trace = (actions: ReturnType<typeof action>[], focus: Record<string, unknown>[] = []) => ({
  viewport: { x: 0, y: 0, width: 1920, height: 1080, scale: 2 }, cursor: [] as [number, number, number][], actions, focus,
})
const media = (screen: EditorAsset): TakeMedia => ({ screen, camera: null, microphone: null, systemAudio: null })
const slides = (events: Partial<TakeSlides> = {}): TakeSlides => ({ deckId: DECK, name: 'Launch deck', pages, changes: [{ ms: 0, page: 0 }], shows: [], hides: [], presses: [], ...events })
const cutOf = (screen: EditorAsset, deck: TakeSlides) => buildTakeProject({ id: ID, title: 'Take', media: media(screen), slides: deck })
const shots = (project: ReturnType<typeof cutOf>) => project.clips.map((c) => [c.view?.main, c.trimStartSourceFrame, c.trimEndSourceFrame])

describe('a take with a slide deck', () => {
  it('keeps the deck and its pages in the edit, on the take’s screen clock', () => {
    const screen = video('screen-1', 1, 20, 30)
    const project = cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 5000, page: 1 }, { ms: 9000, page: 2 }] }))
    expect(project.slideDeck).toEqual({ id: DECK, name: 'Launch deck', pageAssetIds: ['page-1', 'page-2', 'page-3'], screenAssetId: 'screen-1',
      changes: [{ ms: 0, page: 0 }, { ms: 5000, page: 1 }, { ms: 9000, page: 2 }] })
    expect(project.assets.filter((a) => a.kind === 'image').map((a) => a.id)).toEqual(['page-1', 'page-2', 'page-3'])
    expect(() => EditorProjectSchema.parse(project)).not.toThrow()
  })

  it('opens on the slides and stays on them while only the slides are used', () => {
    const screen = video('screen-1', 1, 20, 30)
    const project = cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 5000, page: 1 }] }))
    expect(shots(project)).toEqual([['slides', 0, 600]])
    // The slide shown follows the presses.
    const s = scheduleProject(project)[0]!
    expect(slideForClipFrame(project, s, 30)?.assetId).toBe('page-1')
    expect(slideForClipFrame(project, s, 200)?.assetId).toBe('page-2')
  })

  it('cuts to the app on a click or typing in it, and back to the slides on Next or a press on the slide', () => {
    const screen = video('screen-1', 1, 20, 30, { trace: trace([action(4000, 'click'), action(8000, 'type'), action(14500, 'click')]) })
    const project = cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 10000, page: 1 }], shows: [16000] }))
    // 0–4 s slides, 4–10 s the app (its click, then typing), 10 s Next, 14.5 s a click, 16 s the slide pressed.
    expect(shots(project)).toEqual([['slides', 0, 120], ['screen', 120, 300], ['slides', 300, 435], ['screen', 435, 480], ['slides', 480, 600]])
  })

  it('does not take a press on the floating control for a click in the app (a whole-display take sees it)', () => {
    // Next at 6 s was seen by the trace as a click at 6.3 s; a press on the control's script at 12 s, a click at 12.2 s.
    const screen = video('screen-1', 1, 20, 30, { trace: trace([action(6300, 'click'), action(12200, 'click')]) })
    const project = cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 6000, page: 1 }], presses: [12000] }))
    expect(shots(project)).toEqual([['slides', 0, 600]])
  })

  it('cuts to the app when the person switches apps, or leaves the Studio’s page (a browser take)', () => {
    // The first focus row is where the take began; the app switch at 7 s counts. Title changes in one app do not.
    const focus = [{ t: 0, pid: 10, app: 'Studio' }, { t: 3000, pid: 10, app: 'Studio', title: 'Other tab' }, { t: 7000, pid: 22, app: 'Demo' }]
    const desktop = video('screen-1', 1, 20, 30, { trace: trace([], focus) })
    expect(shots(cutOf(desktop, slides({ changes: [{ ms: 0, page: 0 }, { ms: 12000, page: 1 }] })))).toEqual([['slides', 0, 210], ['screen', 210, 360], ['slides', 360, 600]])
    const browser = video('screen-2', 2, 20, 30)
    expect(shots(cutOf(browser, slides({ hides: [5000], changes: [{ ms: 0, page: 0 }, { ms: 11000, page: 1 }] })))).toEqual([['slides', 0, 150], ['screen', 150, 330], ['slides', 330, 600]])
  })

  it('cleans the events: inside the take, in order, on pages the deck has, the opening page at 0', () => {
    const screen = video('screen-1', 1, 20, 30)
    const presented = takeDeck(slides({ changes: [{ ms: 25000, page: 2 }, { ms: 3000, page: 1 }, { ms: 4000, page: 7 }], shows: [30000, -5] }), screen, 20000)!
    expect(presented.deck.changes).toEqual([{ ms: 0, page: 0 }, { ms: 3000, page: 1 }, { ms: 20000, page: 2 }])
    expect(presented.events.shows).toEqual([0, 20000])
    // A deck without its pages, or with a page that is not a picture, is left out (the take is made without it).
    expect(takeDeck(slides({ pages: [] }), screen, 20000)).toBeNull()
    expect(takeDeck(slides({ pages: [pages[0]!, screen] }), screen, 20000)).toBeNull()
    expect(buildTakeProject({ id: ID, title: 'x', media: media(screen), slides: slides({ pages: [] }) }).slideDeck).toBeUndefined()
  })

  it('lists a page once when two pages look the same (one picture), keeping the deck’s order', () => {
    const screen = video('screen-1', 1, 20, 30)
    const project = cutOf(screen, slides({ pages: [pages[0]!, pages[1]!, pages[0]!], changes: [{ ms: 0, page: 0 }, { ms: 5000, page: 2 }] }))
    expect(project.slideDeck?.pageAssetIds).toEqual(['page-1', 'page-2', 'page-1'])
    expect(project.assets.filter((a) => a.kind === 'image').map((a) => a.id)).toEqual(['page-1', 'page-2'])
    expect(() => EditorProjectSchema.parse(project)).not.toThrow()
  })

  it('opens on the app when the person left for it during the countdown, then follows Next', () => {
    const screen = video('screen-1', 1, 20, 30)
    // Every countdown event lands at 0; the hide made last there says the take opens on what was shared.
    const project = cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 6000, page: 1 }], hides: [0], opensOn: 'screen' }))
    expect(shots(project)).toEqual([['screen', 0, 180], ['slides', 180, 600]])
    // Without it, a hide at 0 does not outrank the opening page (the order there is unknown).
    expect(shots(cutOf(screen, slides({ changes: [{ ms: 0, page: 0 }, { ms: 6000, page: 1 }], hides: [0] })))).toEqual([['slides', 0, 600]])
  })

  it('without slide events keeps the cut takes always had', () => {
    const screen = video('screen-1', 1, 20, 30, { trace: trace([action(4000, 'click')]) })
    const whole = buildTakeProject({ id: ID, title: 'x', media: media(screen) })
    expect(whole.slideDeck).toBeUndefined()
    expect(firstCut(whole.clips[0]!, screen, { camera: false, slides: true })).toHaveLength(1)
  })

  it('punched into a video that presents the same deck, follows its own slide timing there', () => {
    const first = video('screen-1', 1, 20, 30)
    const target = cutOf(first, slides({ changes: [{ ms: 0, page: 0 }, { ms: 5000, page: 1 }] }))
    const second = video('screen-2', 2, 10, 30)
    const take = buildTakeProject({ id: '22222222-2222-4333-8444-555555555555', title: 'Take 2', media: media(second), slides: slides({ changes: [{ ms: 0, page: 2 }] }) })
    const placed = punchIn(target, take, 600, 600)
    expect(placed.slideDeck?.takes).toEqual([{ screenAssetId: 'screen-2', changes: [{ ms: 0, page: 2 }] }])
    const punched = scheduleProject(placed).find((s) => s.asset.id === 'screen-2')!
    expect(slideForClipFrame(placed, punched, 10)?.assetId).toBe('page-3')
  })
})

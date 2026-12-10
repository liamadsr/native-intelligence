// @vitest-environment jsdom
/**
 * The timeline edits the main clips the way a real video editor does (../Timeline.tsx with the engine's storyline.ts):
 * a clip dragged to a new place moves there with what is on it and the others close up; a dragged edge ripples (Select)
 * or rolls (Trim); a drag with Trim slips; edges snap to markers; ⌘B cuts at the playhead; M adds a marker; I and O
 * mark a range that Delete takes out of everything. Each drag is one edit (one begin, one end). The film is the made-up
 * 30-second take of the engine's tests, drawn 900 px wide: one pixel a frame.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { EditorProject } from '@/lib/studio/engine/contracts'
import { projectDuration, scheduleProject } from '@/lib/studio/engine/timeline'
import type { TimelineItem } from '@/lib/studio/engine/timeline-selection'
import { storylineFixture } from '@/lib/studio/engine/__tests__/storyline-fixture'
import { setStudioRoot } from '../../studio-env'
import { Timeline } from '../Timeline'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null, host: HTMLElement | null = null
const rect = { left: 0, top: 0, right: 900, bottom: 400, width: 900, height: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect)
  HTMLElement.prototype.setPointerCapture ??= () => {}
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.releasePointerCapture ??= () => {}
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; live.keysAllowed = undefined; setStudioRoot(null); vi.restoreAllMocks() })

type Spies = { begin: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn>; split: ReturnType<typeof vi.fn>; shuttle: ReturnType<typeof vi.fn> }
const live: { project: EditorProject; frame: number; selected: string[]; keysAllowed?: (e: KeyboardEvent) => boolean } = { project: storylineFixture(), frame: 0, selected: [] }

function Harness({ frame: startFrame, spies }: { frame: number; spies: Spies }) {
  const [project, setProject] = useState(storylineFixture), [frame, setFrame] = useState(startFrame)
  const [selectedIds, setSelectedIds] = useState<string[]>([]), [items, setItems] = useState<TimelineItem[]>([])
  live.project = project; live.frame = frame; live.selected = selectedIds
  return <Timeline project={project} frame={frame} selectedIds={selectedIds} selectedZoom={null}
    selectClip={(id, multiple) => setSelectedIds(ids => multiple ? [...ids, id] : [id])} selectZoom={() => {}} seek={setFrame}
    split={spies.split} remove={() => {}} append={() => {}} reorder={() => {}} addZoom={() => {}} editZoom={() => {}} editClip={() => {}}
    beginEdit={spies.begin} endEdit={spies.end} disabled={false} words={[]} selectedWordIds={[]} selectWord={() => {}} deleteWords={() => {}}
    selectedMotionLayerId="primary" selectedMotionTrackId={null} selectMotion={() => {}} editMotion={() => {}} editMotionLayer={() => {}}
    changeProject={fn => setProject(p => fn(p))} selectedItems={items} selectItems={setItems}
    selectMixed={(ids, picked) => { setSelectedIds(ids); setItems(picked) }} shuttle={spies.shuttle} keysAllowed={live.keysAllowed} />
}

function render(frame = 0) {
  const spies: Spies = { begin: vi.fn(), end: vi.fn(), split: vi.fn(), shuttle: vi.fn() }
  host = document.createElement('div'); host.className = 'ni-studio'; document.body.appendChild(host)
  host.getClientRects = () => [rect] as unknown as DOMRectList
  setStudioRoot(host)
  root = createRoot(host)
  act(() => root!.render(<Harness frame={frame} spies={spies} />))
  return spies
}

const clipButton = (id: string) => host!.querySelector(`[data-clip="${id}"] .clip-select`) as HTMLElement
const handle = (id: string, side: 'start' | 'end') => host!.querySelector(`[data-clip="${id}"] .clip-trim.${side}`) as HTMLElement
const pointer = (type: string, x: number, buttons = type === 'pointerup' ? 0 : 1) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, pointerId: 1, clientX: x, clientY: 100 })
/** Press at `from`, move through the points, release at the last. */
function drag(el: HTMLElement, from: number, ...to: number[]) {
  act(() => { el.dispatchEvent(pointer('pointerdown', from)) })
  for (const x of to) act(() => { el.dispatchEvent(pointer('pointermove', x)) })
  act(() => { el.dispatchEvent(pointer('pointerup', to.at(-1) ?? from)) })
}
const key = (key: string, init: KeyboardEventInit = {}) => act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })) })
const starts = () => scheduleProject(live.project).map(s => [s.clip.id, s.startFrame])

describe('dragging clips', () => {
  it('moves a clip to where it is dropped, with what is on it, as one edit', () => {
    const spies = render()
    drag(clipButton('c3'), 750, 600, 300, 40)
    expect(starts()).toEqual([['c3', 0], ['c1', 300], ['c2', 600]])
    expect(live.project.layers!.find(l => l.name === 'A')).toMatchObject({ startFrame: 30, endFrame: 90 })
    expect(spies.begin).toHaveBeenCalledTimes(1)
    expect(spies.end).toHaveBeenCalledTimes(1)
    expect(spies.end).toHaveBeenCalledWith(false)
    // The clip lane draws each clip at its frames.
    expect(clipButton('c3').parentElement!.style.left).toBe('0%')
  })

  it('dragged past the end, a clip goes last (its copy stops at the end of the film)', () => {
    render()
    drag(clipButton('c1'), 150, 600, 1100, 1300)
    expect(starts()).toEqual([['c2', 0], ['c3', 300], ['c1', 600]])
  })

  it('a press without a drag only selects', () => {
    const spies = render()
    act(() => { clipButton('c2').dispatchEvent(pointer('pointerdown', 450)); clipButton('c2').dispatchEvent(pointer('pointerup', 451)); clipButton('c2').click() })
    expect(starts()).toEqual([['c1', 0], ['c2', 300], ['c3', 600]])
    expect(live.selected).toEqual(['c2'])
    expect(spies.begin).not.toHaveBeenCalled()
  })

  it('dragging an edge ripples: the clips after follow', () => {
    const spies = render()
    drag(handle('c2', 'end'), 600, 560, 540)
    expect(starts()).toEqual([['c1', 0], ['c2', 300], ['c3', 540]])
    expect(projectDuration(live.project)).toBe(840)
    expect(spies.begin).toHaveBeenCalledTimes(1)
    expect(spies.end).toHaveBeenCalledWith(false)
  })

  it('an edge near a marker snaps onto it', () => {
    render()
    // The marker m2 sits at 450; letting go 5 frames short lands on it.
    drag(handle('c2', 'end'), 600, 500, 455)
    expect(scheduleProject(live.project)[1]!.durationFrames).toBe(150)
  })

  it('Esc during a drag puts everything back', () => {
    const spies = render()
    act(() => { handle('c1', 'end').dispatchEvent(pointer('pointerdown', 300)); handle('c1', 'end').dispatchEvent(pointer('pointermove', 200)) })
    key('Escape')
    expect(spies.end).toHaveBeenCalledWith(true)
  })
})

describe('the Trim tool (T)', () => {
  it('an edge rolls the edit: the film keeps its length', () => {
    render()
    key('t')
    drag(handle('c1', 'end'), 300, 320, 340)
    expect(starts()).toEqual([['c1', 0], ['c2', 340], ['c3', 600]])
    expect(projectDuration(live.project)).toBe(900)
  })

  it('a drag on a clip slips its footage: same place, earlier footage when dragged right', () => {
    render()
    key('t')
    drag(clipButton('c2'), 450, 470, 490)
    expect(live.project.clips[1]).toMatchObject({ trimStartSourceFrame: 260, trimEndSourceFrame: 560 })
    expect(starts()).toEqual([['c1', 0], ['c2', 300], ['c3', 600]])
  })
})

describe('keys', () => {
  it('⌘B cuts at the playhead; ⇧⌘B cuts everything there', () => {
    const spies = render(450)
    key('b', { metaKey: true })
    key('B', { metaKey: true, shiftKey: true })
    expect(spies.split.mock.calls).toEqual([[false], [true]])
  })

  it('M adds a marker at the playhead', () => {
    render(200)
    key('m')
    expect(live.project.markers!.map(m => m.frame)).toEqual([120, 200, 450, 690])
  })

  it('↓ and ↑ go to the next and previous edit point', () => {
    render(100)
    key('ArrowDown')
    expect(live.frame).toBe(300)
    key('ArrowDown')
    expect(live.frame).toBe(600)
    key('ArrowUp')
    expect(live.frame).toBe(300)
  })

  it('X marks the clip under the playhead, and Delete takes that range out of everything', () => {
    render(450)
    key('x')
    key('Delete')
    expect(projectDuration(live.project)).toBe(600)
    expect(live.project.layers!.find(l => l.name === 'A')).toMatchObject({ startFrame: 330, endFrame: 390 })
    expect(live.frame).toBe(300)
  })

  it('I and O mark a range (O takes the frame under the playhead); ⌥X clears it', () => {
    render(300)
    key('i')
    key('ArrowDown')
    expect(live.frame).toBe(600)
    key('o')
    expect(host!.querySelector('.tl-range')).not.toBeNull()
    key('x', { altKey: true, code: 'KeyX' } as KeyboardEventInit)
    expect(host!.querySelector('.tl-range')).toBeNull()
    key('o')
    key('Delete')
    // From the film's start to the frame under the playhead: [0, 601).
    expect(projectDuration(live.project)).toBe(299)
  })

  it('J, K and L shuttle', () => {
    const spies = render()
    key('l'); key('j'); key('k')
    expect(spies.shuttle.mock.calls).toEqual([[1], [-1], [0]])
  })
})

describe('keys belong to the edit page', () => {
  /** A control outside the timeline (`role` given), holding the focus. */
  const outside = (className: string, role?: string) => {
    const box = document.createElement('div'); box.className = className; if (role) box.setAttribute('role', role)
    const button = document.createElement('button'); box.appendChild(button); host!.appendChild(box); return button
  }
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    act(() => { target.dispatchEvent(event) })
    return event
  }

  it('leaves every key alone when the Studio says the page is not the edit page (or a dialog is open)', () => {
    live.keysAllowed = () => false
    const spies = render(200)
    key('m'); key('b', { metaKey: true }); key('j'); key('ArrowDown')
    expect(live.project.markers!.map(m => m.frame)).toEqual([120, 450, 690])
    expect(spies.split).not.toHaveBeenCalled()
    expect(spies.shuttle).not.toHaveBeenCalled()
    expect(live.frame).toBe(200)
  })

  it('moves the playhead with arrows, Home and End only from the page or the timeline, never from another control', () => {
    const spies = render(450)
    const nudge = outside('preview-layer-controls')
    const event = press(nudge, 'ArrowUp')
    expect(live.frame).toBe(450)
    expect(event.defaultPrevented).toBe(false)
    const bar = outside('timeline-resize', 'separator')
    press(bar, 'Home')
    expect(live.frame).toBe(450)
    // The bar keeps its arrows, not the timeline's other keys.
    press(bar, 'j')
    expect(spies.shuttle).toHaveBeenCalledWith(-1)
    key('ArrowUp')
    expect(live.frame).toBe(300)
  })

  it('leaves menus their own keys', () => {
    render(200)
    const item = outside('context-menu', 'menu')
    press(item, 'ArrowDown'); press(item, 'm')
    expect(live.frame).toBe(200)
    expect(live.project.markers!.map(m => m.frame)).toEqual([120, 450, 690])
    // The same keys from the page do act.
    key('m')
    expect(live.project.markers!.map(m => m.frame)).toEqual([120, 200, 450, 690])
  })

  it('cuts with Ctrl+B too (Windows)', () => {
    const spies = render(450)
    key('b', { ctrlKey: true })
    expect(spies.split).toHaveBeenCalledWith(false)
  })
})

describe('a drag released outside the window', () => {
  it('ends where it was at the next move with no button held', () => {
    const spies = render()
    const el = clipButton('c3')
    act(() => { el.dispatchEvent(pointer('pointerdown', 750)) })
    act(() => { el.dispatchEvent(pointer('pointermove', 300)) })
    act(() => { el.dispatchEvent(pointer('pointermove', 40)) })
    // Back over the page with the button already up: the drag is over, and later moves change nothing.
    act(() => { window.dispatchEvent(pointer('pointermove', 600, 0)) })
    act(() => { window.dispatchEvent(pointer('pointermove', 800, 0)) })
    expect(spies.end).toHaveBeenCalledTimes(1)
    expect(spies.end).toHaveBeenCalledWith(false)
    expect(starts()).toEqual([['c3', 0], ['c1', 300], ['c2', 600]])
  })
})


describe('the Blade on the ruler', () => {
  const ruler = () => host!.querySelector('.timeline-ruler') as HTMLElement
  const press = (x: number) => act(() => { ruler().dispatchEvent(pointer('pointerdown', x)) })

  it('cuts every track where the ruler is clicked, one undo step each, without moving the playhead', () => {
    render()
    key('b')
    press(360); press(480)
    expect(scheduleProject(live.project).map(s => s.startFrame)).toEqual([0, 300, 360, 480, 600])
    expect(live.project.audioTracks.find(t => t.id === 'music')!.segments.map(s => s.startFrame)).toEqual([0, 360, 480])
    expect(live.project.layers!.filter(l => l.name === 'B').map(l => [l.startFrame, l.endFrame])).toEqual([[330, 360], [360, 420]])
    expect(projectDuration(live.project)).toBe(900)
    expect(live.frame).toBe(0)
  })

  it('snaps the cut to the playhead, and draws a solid line over the ruler', () => {
    render(450)
    key('b')
    act(() => { ruler().dispatchEvent(pointer('pointermove', 455)) })
    expect(host!.querySelector('.tl-blade-line.all')).not.toBeNull()
    press(455)
    expect(scheduleProject(live.project).map(s => s.startFrame)).toEqual([0, 300, 450, 600])
  })

  it('with the Select tool a press on the ruler moves the playhead and cuts nothing', () => {
    render()
    press(360)
    expect(live.frame).toBe(360)
    expect(scheduleProject(live.project)).toHaveLength(3)
  })
})

// @vitest-environment jsdom
/**
 * A video's pages as tabs across the top (../AppRail.tsx; Liam, 11-24, of the earlier column of icons down the left
 * edge: "the buttons are just floating on the sides"; he chose tabs on top). Since 12-10 the Studio has three levels
 * (Liam: "Studio › Project › Video"): the Studio's home and a Studio project's page are reached from the card header's
 * breadcrumb, and only a video has tabs, in the design's order (12-30): Overview, Scenes, Cast, Timeline. The page on
 * screen says so; everything is held while a presenter take records. And it is always there on a video: the editor
 * mounts it first, a row across the Studio's top, with the page's content under it (studio.css).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AppRail } from '../AppRail'
import type { FilmPage } from '../FilmPages'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null, host: HTMLElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.restoreAllMocks() })

type Props = Parameters<typeof AppRail>[0]
function render(over: Partial<Props> = {}) {
  const props: Props = { page: 'edit', locked: false, openPage: vi.fn(), ...over }
  host = host ?? document.body.appendChild(document.createElement('div'))
  root = root ?? createRoot(host)
  act(() => root!.render(<AppRail {...props} />))
  return props
}
const nav = () => host!.querySelector<HTMLElement>('[data-studio-rail]')!
const items = () => [...nav().querySelectorAll<HTMLButtonElement>('[data-rail-item]')]
const item = (id: string) => nav().querySelector<HTMLButtonElement>(`[data-rail-item="${id}"]`)!
const current = () => items().filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.dataset.railItem)

describe('a video’s page tabs', () => {
  it('are Overview, Scenes, Cast and Timeline, with how many scenes and cast there are', () => {
    render({ counts: { storyboard: 7, cast: 5 } })
    // The ids are what links, the agent's tab names and the card's place use: only the names changed.
    expect(items().map(b => b.dataset.railItem)).toEqual(['overview', 'storyboard', 'cast', 'edit'])
    expect(items().map(b => b.textContent)).toEqual(['Overview', 'Scenes7', 'Cast5', 'Timeline'])
  })

  it('says which page is on screen, and only that one', () => {
    for (const page of ['overview', 'cast', 'storyboard', 'edit'] as FilmPage[]) {
      render({ page })
      expect(current()).toEqual([page])
    }
    // A Studio project's page is not one of a video's: none of them.
    render({ page: 'project' })
    expect(current()).toEqual([])
  })

  it('opens what is pressed', () => {
    const props = render()
    act(() => item('storyboard').click())
    expect(props.openPage).toHaveBeenCalledWith('storyboard')
    act(() => item('overview').click())
    expect(props.openPage).toHaveBeenCalledWith('overview')
  })

  it('during a presenter take: opens nothing', () => {
    const props = render({ locked: true })
    act(() => item('overview').click())
    expect(props.openPage).not.toHaveBeenCalled()
  })

  it('puts what the open tab offers at the row’s right end, in the Studio’s own style scope', () => {
    render({ end: <button type="button">Details</button> })
    expect(host!.querySelector('[data-studio-tabs-end].ni-studio button')!.textContent).toBe('Details')
  })
})

// Mounting, order and the chooser as a page are checked on the rendered shell (./studio-shell.test.tsx). What jsdom
// cannot lay out is checked on the stylesheet's own rules here.
describe('the Studio’s ground', () => {
  const css = readFileSync(join(__dirname, '..', 'studio.css'), 'utf8')
  it('is the app’s card, not a fill of the Studio’s own (Liam, 11-14); a covered editor is not drawn', () => {
    expect(css).toMatch(/\.ni-studio \.chooser-backdrop\{padding:0;background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root\{background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root \.film-pages\{background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root \.app-main\[inert\]\{visibility:hidden\}/)
  })
})

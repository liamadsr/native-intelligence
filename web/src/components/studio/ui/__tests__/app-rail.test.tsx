// @vitest-environment jsdom
/**
 * A video's pages as tabs across the top (../AppRail.tsx; Liam, 11-24, of the earlier column of icons down the left
 * edge: "the buttons are just floating on the sides"; he chose tabs on top). Since 12-10 the Studio has three levels
 * (Liam: "Studio › Project › Video"): the Studio's home and a Studio project's page are reached from the card header's
 * breadcrumb, and only a video has tabs, in the order a video is made: Script, Cast, Storyboard, Edit. The page on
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
const nav = () => host!.querySelector<HTMLElement>('nav[data-studio-rail]')!
const items = () => [...nav().querySelectorAll<HTMLButtonElement>('[data-rail-item]')]
const item = (id: string) => nav().querySelector<HTMLButtonElement>(`[data-rail-item="${id}"]`)!
const current = () => items().filter(b => b.getAttribute('aria-current') === 'page').map(b => b.dataset.railItem)

describe('a video’s page tabs', () => {
  it('lists the video’s pages in the order a video is made: Script, Cast, Storyboard, Edit', () => {
    render()
    expect(nav().getAttribute('aria-label')).toBe('Video pages')
    // `overview` is the Script page's id: saved links, remembered pages and the agent's tab names keep working.
    expect(items().map(b => b.dataset.railItem)).toEqual(['overview', 'cast', 'storyboard', 'edit'])
    expect(items().map(b => b.textContent)).toEqual(['Script', 'Cast', 'Storyboard', 'Edit'])
    expect(items().map(b => b.getAttribute('title'))).toEqual(['Script', 'Cast', 'Storyboard', 'Edit'])
    // No tab for the Studio's home or a Studio project: the breadcrumb leads there.
    expect(item('projects')).toBeNull()
    expect(item('project')).toBeNull()
  })

  it('says which page is on screen, and only that one', () => {
    for (const page of ['overview', 'cast', 'storyboard', 'edit'] as FilmPage[]) {
      render({ page })
      expect(current()).toEqual([page])
      expect(item(page).classList.contains('active')).toBe(true)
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

  it('during a presenter take: nothing', () => {
    render({ locked: true })
    expect(items().every(b => b.disabled)).toBe(true)
  })
})

// Mounting, order and the chooser as a page are checked on the rendered shell (./studio-shell.test.tsx). What jsdom
// cannot lay out (where the tabs are drawn and how they look) is checked on the stylesheet's own rules here.
describe('the tabs’ stylesheet', () => {
  const css = readFileSync(join(__dirname, '..', 'studio.css'), 'utf8')

  it('are a row across the Studio’s top in the app’s page-tab look; the Studio’s home starts at the card’s top', () => {
    expect(css).toMatch(/\.ni-studio \.app\.with-tabs\{flex-direction:column;--st-tabs-h:48px\}/)
    const row = /\.ni-studio \.studio-tabs\{([^}]*)\}/.exec(css)![1]!
    expect(row).toContain('height:var(--st-tabs-h)')
    expect(row).toContain('padding:0 10px')
    expect(row).not.toMatch(/background|box-shadow|(^|;)order:/)
    const tab = /\.ni-studio \.studio-tabs \.studio-tab\{([^}]*)\}/.exec(css)![1]!
    expect(tab).toContain('height:28px')
    expect(tab).toContain('border-radius:999px')
    expect(tab).toContain('font-size:13px')
    // Only a video has the row, so nothing makes room for it on the home (ProjectChooser.tsx) or a project's page.
    expect(css).not.toMatch(/\.chooser-backdrop\{top:var\(--st-tabs-h\)\}/)
    expect(css).not.toMatch(/--st-rail-w|\.app-rail\b|\.rail-button\b/)
    // The Studio's home is a page of the Studio: no dim, no frame.
    // The ground is the app's card, not a fill of the Studio's own (Liam, 11-14): the root, the chooser and the pages
    // that fill the root paint nothing, and the editor a page covers is not drawn meanwhile.
    expect(css).toMatch(/\.ni-studio \.chooser-backdrop\{padding:0;background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root\{background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root \.film-pages\{background:transparent\}/)
    expect(css).toMatch(/\.ni-studio\.ni-studio-root \.app-main\[inert\]\{visibility:hidden\}/)
    // Colours from the Studio's tokens only.
    const rules = css.split('\n').filter(line => /\.studio-tab(s|s-sep|s-group)?\b/.test(line))
    expect(rules.length).toBeGreaterThan(3)
    for (const rule of rules) expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
  })
})

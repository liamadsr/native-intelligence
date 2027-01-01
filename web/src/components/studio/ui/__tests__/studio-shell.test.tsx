// @vitest-environment jsdom
/**
 * The Studio's shell as it mounts (studio-root.tsx and ./App.tsx, rendered for real; only the video player and the
 * server are stand-ins). Three levels (Liam, 12-10: "Studio › Project › Video"): on a video its page tabs are first in
 * the row and in the reading order; the Studio's home is a page over the video, and while it is shown the editor and
 * its header are inert (and hidden from assistive technology), so no Tab from the page lands on the covered Undo,
 * Record, Export or timeline; a Studio project's page has no tabs, its name and New video in the card's header.
 * jsdom does not skip inert subtrees when tabbing, so the order is checked by document position and the inert
 * attribute on every covered control's ancestry. Fixtures are made up.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { defaultCaptions, defaultPresentation, EditorProjectSchema, neutralMotion } from '@/lib/studio/engine/contracts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@remotion/player', async () => {
  const React = await import('react')
  const Player = React.forwardRef(function Player(_props: unknown, ref: React.Ref<unknown>) {
    React.useImperativeHandle(ref, () => ({ pause() {}, play() {}, seekTo() {}, isPlaying: () => false, getCurrentFrame: () => 0, addEventListener() {}, removeEventListener() {} }))
    return React.createElement('div', { 'data-player-stub': '' })
  })
  return { Player }
})

const ID = 'v-fernhill-teaser'
const frames = 600
const project = EditorProjectSchema.parse({
  schemaVersion: 4, id: ID, title: 'Fernhill spring teaser', output: { width: 1920, height: 1080, fps: 30 },
  assets: [{ id: 'screen-1', name: 'Screen take.mp4', kind: 'video', file: `assets/${'a'.repeat(64)}.mp4`, sha256: 'a'.repeat(64), bytes: 1000, width: 1920, height: 1080, sourceFps: 30, sourceFrames: frames, durationSeconds: 20, hasAudio: false, sourceCursorHidden: false }],
  clips: [{ id: 'clip-1', assetId: 'screen-1', trimStartSourceFrame: 0, trimEndSourceFrame: frames, audio: { muted: false, gain: 1 }, holdEndFrames: 0, zooms: [], motion: neutralMotion(), playbackRate: 1, dismissedActionIndices: [] }],
  presentation: structuredClone(defaultPresentation), cursor: { style: 'glass', size: 24, clickFeedback: true }, presenterTrack: null,
  audioTracks: [], transcripts: [], captions: { ...defaultCaptions }, captionCorrections: {}, voiceoverDraft: { text: '', targetClipIds: [] }, layers: [],
})
const now = '2026-12-01T10:00:00.000Z'
/** The Studio project the video is in, when a test puts it in one (`filed`); else the server's wrapper of a lone video. */
const fernhill = { id: 'camp-fernhill', title: 'Fernhill spring', single: false, castCount: 0, createdAt: now, updatedAt: now, notes: '',
  ads: [{ id: ID, title: project.title, updatedAt: now, durationSeconds: 20, clipCount: 1, hasCamera: false, hasSlides: false, thumbnail: { assetId: 'screen-1', seconds: 1 }, width: 1920, height: 1080, castCount: 0, status: 'draft' }] }
const lone = { ...fernhill, id: `single-${ID}`, title: project.title, single: true }
let filed = false
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const answer = (url: string) => {
  if (url.includes('/studio/bootstrap')) return json({ project, projectDigest: 'd1', projects: [{ id: ID, title: project.title }], presets: [], assets: project.assets, job: null })
  if (url.includes('/studio/campaigns/for/')) return json({ campaign: filed ? fernhill : lone })
  if (url.endsWith('/ad-batches')) return json({ batches: [], reels: [] })
  if (url.endsWith('/studio/campaigns')) return json({ campaigns: filed ? [fernhill] : [] })
  if (url.endsWith('/studio/projects')) return json({ projects: fernhill.ads })
  if (url.includes('/studio/fonts')) return json({ faces: [] })
  if (url.includes('/studio/app-profiles')) return json({ profiles: [] })
  if (url.includes('/browser/places')) return json({ places: [] })
  if (url.includes('/browser/list')) return json({ entries: [] })
  return json({})
}

let root: Root | null = null, host: HTMLElement | null = null
beforeEach(() => {
  filed = false
  localStorage.clear()
  localStorage.setItem(`ni:studio:page.${ID}`, 'edit')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => answer(String(input))))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.unstubAllGlobals(); vi.restoreAllMocks() })

// The whole Studio is one large module graph. It is loaded once, with time to spare: in a full suite on a busy
// machine the first import alone has taken longer than a test's default five seconds (seen twice, as timeouts).
let StudioRoot: typeof import('../../studio-root').default
beforeAll(async () => { StudioRoot = (await import('../../studio-root')).default }, 120_000)
/** A test that mounts the whole Studio: the default five seconds is not enough on a busy machine. */
const SLOW = 30_000

async function mount() {
  await act(async () => root!.render(<StudioRoot workspaceId="ws-fernhill" />))
  await vi.waitFor(() => { if (!host!.querySelector('.app-header .hdr-title')) throw new Error('not open yet') }, { timeout: 20_000 })
  for (let i = 0; i < 3; i++) await act(async () => {})
}
const main = () => host!.querySelector<HTMLElement>('main.app')!
const editor = () => main().querySelector<HTMLElement>(':scope > .app-main')!
const rail = () => main().querySelector<HTMLElement>('[data-studio-rail]')!
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => {}) }
/** The editor's More menu (its own header outside a card), and one of its items. */
async function more(label: string) {
  await act(async () => { host!.querySelector<HTMLButtonElement>('.app-header .hdr-more')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  const item = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find(b => b.textContent?.startsWith(label))
  expect(item, label).toBeDefined()
  await act(async () => item!.click())
  await settle()
}
const page = () => host!.querySelector<HTMLElement>('[data-studio-chooser]')
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
/** What the Tab key could land on in the editor: its controls not under an inert ancestor. */
const reachable = (within: HTMLElement) => [...within.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,[tabindex]:not([tabindex="-1"])')].filter(el => !el.closest('[inert]'))

describe('the Studio’s shell', () => {
  it('puts a video’s page tabs first in the row and the reading order, before the editor', async () => {
    await mount()
    expect(main().firstElementChild).toBe(rail())
    expect(before(rail(), editor())).toBe(true)
    expect([...rail().querySelectorAll<HTMLElement>('[data-rail-item]')].map(b => b.dataset.railItem)).toEqual(['overview', 'storyboard', 'cast', 'edit'])
    // It opens on its Overview, whatever tab it was left on (the design, 12-30).
    expect(rail().querySelector('[aria-selected="true"]')!.textContent).toBe('Overview')
    expect(editor().hasAttribute('inert')).toBe(false)
    expect(reachable(editor()).length).toBeGreaterThan(0)
  }, SLOW)

  const settings = () => [...document.querySelectorAll('[data-studio-side-panel] h2')].map(h => h.textContent)
  const press = async (selector: string) => { await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click()); await settle() }

  it('has a side panel of its own, inside its page: one thing at a time, closed by its button, the same button again, or another tab', async () => {
    await mount()
    expect(settings()).toEqual([])
    await press('[data-studio-panel="details"]')
    expect(settings()).toEqual(['Details'])
    // Studio's own: in its page, never drawn in the app's side column.
    expect(editor().querySelector('[data-studio-side-panel]')).not.toBeNull()
    expect(document.querySelector('[data-studio-panel="details"]')!.getAttribute('aria-pressed')).toBe('true')
    await press('[data-studio-panel="details"]')
    expect(settings()).toEqual([])
    await press('[data-rail-item="edit"]')
    await press('[data-studio-panel="settings"]')
    expect(settings()).toHaveLength(1)
    await press('[data-studio-panel="media"]')
    expect(settings()).toEqual(['Your media'])
    await press('[data-studio-side-panel] [aria-label="Close"]')
    expect(settings()).toEqual([])
    await press('[data-studio-panel="settings"]')
    await press('[data-rail-item="overview"]')
    expect(settings()).toEqual([])
  }, SLOW)

  it('Escape closes the panel wherever the focus is in Studio, and leaves one typed into the chat alone', async () => {
    await mount()
    // jsdom lays nothing out, and Studio's keys are heard only while it is on screen.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    const escape = async (from: Element) => { await act(async () => { from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) }); await settle() }
    const chat = document.body.appendChild(document.createElement('textarea'))
    await press('[data-studio-panel="details"]')
    await escape(chat)
    expect(settings()).toEqual(['Details'])
    await escape(document.body)
    expect(settings()).toEqual([])
    chat.remove()
  }, SLOW)

  it('leaving Studio closes the panel: it is closed on coming back', async () => {
    const show = async (front: boolean) => { await act(async () => root!.render(<StudioRoot workspaceId="ws-fernhill" front={front} />)); await settle() }
    await mount()
    await show(true)
    await press('[data-studio-panel="details"]')
    expect(settings()).toEqual(['Details'])
    await show(false)
    await show(true)
    expect(settings()).toEqual([])
  }, SLOW)

  it('the Studio’s home: a page after the editor in the reading order, no tabs, the editor and its header inert and hidden meanwhile; back to the video, all reachable again', async () => {
    await mount()
    await more('All videos')
    const chooser = page()!
    expect(chooser).not.toBeNull()
    // No tab row on the home: only a video has pages.
    expect(main().querySelector('[data-studio-rail]')).toBeNull()
    // The covered editor (skipped), then the page.
    expect(before(editor(), chooser)).toBe(true)
    expect(editor().hasAttribute('inert')).toBe(true)
    expect(editor().getAttribute('aria-hidden')).toBe('true')
    // The covered header's Undo, Record and Export, and every other editor control: none reachable.
    for (const label of ['Undo (⌘Z)', 'Export']) {
      const control = [...editor().querySelectorAll<HTMLElement>('button')].find(b => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)
      expect(control, label).toBeDefined()
      expect(control!.closest('[inert]'), label).not.toBeNull()
    }
    expect(reachable(editor())).toEqual([])
    // The page stays reachable.
    expect(reachable(chooser).length).toBeGreaterThan(0)
    // Esc leaves the page: the video, its tabs and the editor are live again. (The Studio hears keys only while it is
    // laid out, studio-env.ts; jsdom lays out nothing.)
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    await settle()
    expect(page()).toBeNull()
    expect(rail()).not.toBeNull()
    expect(editor().hasAttribute('inert')).toBe(false)
    expect(reachable(editor()).length).toBeGreaterThan(0)
  }, SLOW)
})

/**
 * In a card (pages/studio-card.tsx; Liam, 11-22: a page's controls live in its card's header, a place inside it is the
 * header's breadcrumb, no routine Saved): the breadcrumb names the three levels (Liam, 12-10): the card's title
 * ("Studio") back to the Studio's home, the video's Studio project to its page, and the video, renamed in place; a
 * video's Undo, Record and Export stand at the header's right, in the Studio's scope; the editor draws no header of its
 * own. The home's Search and New, and a Studio project's New video, stand there too.
 */
describe('the Studio in a card', () => {
  let right: HTMLDivElement, trail: HTMLDivElement, back: { go: () => void; label: string } | null
  beforeEach(() => {
    back = null
    right = document.body.appendChild(document.createElement('div'))
    trail = document.body.appendChild(document.createElement('div'))
  })
  afterEach(() => { right.remove(); trail.remove() })

  async function inCard(props: Partial<React.ComponentProps<typeof StudioRoot>> = {}) {
    const { CardHeaderSlotsProvider } = await import('@/components/chat-cards/card-header-slot')
    await act(async () => root!.render(
      <CardHeaderSlotsProvider value={{ left: null, right, trail, setBack: next => { back = next } }}>
        <StudioRoot workspaceId="ws-fernhill" {...props} />
      </CardHeaderSlotsProvider>,
    ))
  }
  /** The places the breadcrumb names after the card's title, in order. */
  const crumbs = () => [...trail.children].map(el => el.textContent?.trim()).filter(Boolean)

  it('puts a lone video’s name in the breadcrumb and the editor’s actions at the header’s right; the title goes to the Studio’s home', async () => {
    await inCard()
    await vi.waitFor(() => { if (!trail.querySelector('.hdr-title')) throw new Error('not open yet') }, { timeout: 20_000 })
    await settle()
    expect(trail.querySelector('.hdr-title')!.textContent).toBe('Fernhill spring teaser')
    // A lone video: no Studio project between the Studio and the video.
    expect(trail.querySelector('[data-studio-crumb="project"]')).toBeNull()
    expect(back!.label).toBe('Studio: all projects and videos')
    const actions = right.querySelector<HTMLElement>('[data-studio-header-actions]')!
    expect(actions.closest('.ni-studio')).not.toBeNull()
    expect(actions.querySelector('button[aria-label="Undo (⌘Z)"]')).not.toBeNull()
    expect([...actions.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Export')).toBe(true)
    // No header in the editor, and no routine Saved anywhere.
    expect(main().querySelector('header.app-header')).toBeNull()
    expect(right.textContent).not.toContain('Saved')
    // The title: back to the Studio's home. The breadcrumb goes with the video; the header's right holds the home's
    // Search and New instead of the editor's actions.
    await act(async () => back!.go())
    await settle()
    expect(page()).not.toBeNull()
    expect(trail.childElementCount).toBe(0)
    expect(right.querySelector('button[aria-label="Undo (⌘Z)"]')).toBeNull()
    expect(right.querySelector('input[type="search"]')!.getAttribute('aria-label')).toBe('Search videos')
    expect(right.querySelector('[data-studio-new="studio"]')!.textContent).toBe('New')
  }, SLOW)

  it('a video in a Studio project: the project in the breadcrumb opens its page, named in the header with New video there, no tabs; the place reported is the project', async () => {
    filed = true
    const onPlace = vi.fn()
    await inCard({ onPlace })
    await vi.waitFor(() => { if (!trail.querySelector('[data-studio-crumb="project"]')) throw new Error('no project yet') }, { timeout: 20_000 })
    await settle()
    expect(crumbs()).toEqual(['Fernhill spring', 'Fernhill spring teaser'])
    expect(onPlace).toHaveBeenLastCalledWith({ videoId: ID, title: project.title, page: 'overview', studioProject: { id: 'camp-fernhill', title: 'Fernhill spring' } })
    // The project's place: its page.
    await act(async () => trail.querySelector<HTMLButtonElement>('[data-studio-crumb="project"]')!.click())
    await vi.waitFor(() => { if (!host!.querySelector('.project-page [data-video-open]')) throw new Error('no project page yet') }, { timeout: 10_000 })
    await settle()
    expect(main().querySelector('[data-studio-rail]')).toBeNull()
    expect(crumbs()).toEqual(['Fernhill spring'])
    expect(trail.querySelector('[aria-label="Project name: Fernhill spring. Rename"]')).not.toBeNull()
    expect(right.querySelector('[data-studio-new="video"]')!.textContent).toBe('New video')
    expect(right.querySelector('button[aria-label="Undo (⌘Z)"]')).toBeNull()
    // No title row in the page: the header names it.
    expect(host!.querySelector('.project-page h1')).toBeNull()
    expect([...document.querySelectorAll('[data-detail-tablist][aria-label="Project"] [role="tab"]')].map(t => t.textContent)).toEqual(['Videos1', 'Cast', 'Brand', 'Notes'])
    expect(onPlace).toHaveBeenLastCalledWith(expect.objectContaining({ page: 'project', studioProject: { id: 'camp-fernhill', title: 'Fernhill spring' } }))
    // The card's title still goes back to the Studio's home, which takes the whole header: the project's name and its
    // New video go with its page.
    await act(async () => back!.go())
    await settle()
    expect(page()).not.toBeNull()
    expect(trail.childElementCount).toBe(0)
    expect(right.querySelector('[data-studio-new="video"]')).toBeNull()
    expect(right.querySelector('[data-studio-new="studio"]')!.textContent).toBe('New')
  }, SLOW)

  it('a link to a Studio project opens on its page, and reports no other place first', async () => {
    filed = true
    const onPlace = vi.fn()
    await inCard({ studioProjectId: 'camp-fernhill', ask: 1, onPlace })
    await vi.waitFor(() => { if (!host!.querySelector('.project-page [data-video-open]')) throw new Error('no project page yet') }, { timeout: 20_000 })
    await settle()
    expect(crumbs()).toEqual(['Fernhill spring'])
    expect(main().querySelector('[data-studio-rail]')).toBeNull()
    // The video the Studio opened on before the project's page came up is not a place of the card's.
    expect(onPlace.mock.calls.map(([where]) => where.page)).toEqual(['project'])
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ page: 'project', studioProject: { id: 'camp-fernhill', title: 'Fernhill spring' } }))
  }, SLOW)

  it('a link to a Studio project that is gone lands on the Studio’s home, and the card’s place is the video behind it', async () => {
    filed = true
    const onPlace = vi.fn()
    await inCard({ studioProjectId: 'camp-gone', ask: 1, onPlace })
    await vi.waitFor(() => { if (!page()) throw new Error('no home yet') }, { timeout: 20_000 })
    await settle()
    expect(host!.querySelector('.project-page')).toBeNull()
    expect(onPlace).toHaveBeenLastCalledWith(expect.objectContaining({ videoId: ID, page: 'overview' }))
  }, SLOW)

  it('a video remembered on its Studio project’s page (before the page moved a level up) opens on its own page', async () => {
    filed = true
    localStorage.setItem(`ni:studio:page.${ID}`, 'project')
    const onPlace = vi.fn()
    await inCard({ onPlace })
    await vi.waitFor(() => { if (!trail.querySelector('[data-studio-crumb="project"]')) throw new Error('no project yet') }, { timeout: 20_000 })
    await settle()
    expect(host!.querySelector('.project-page')).toBeNull()
    expect(main().querySelector('[data-studio-rail] [aria-selected="true"]')!.textContent).toBe('Overview')
    expect(onPlace).toHaveBeenLastCalledWith(expect.objectContaining({ videoId: ID, page: 'overview' }))
  }, SLOW)

  it('a lone video asked for on a Studio project’s page opens on its own first page instead', async () => {
    localStorage.setItem(`ni:studio:page.${ID}`, 'project')
    await inCard()
    await vi.waitFor(() => { if (!trail.querySelector('.hdr-title')) throw new Error('not open yet') }, { timeout: 20_000 })
    await settle()
    expect(host!.querySelector('.project-page')).toBeNull()
    expect(main().querySelector('[data-studio-rail] [aria-selected="true"]')!.textContent).toBe('Overview')
  }, SLOW)
})


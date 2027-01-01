// @vitest-environment jsdom
/** The floating control while it counts (nothing recorded yet), and its row of cameras while several record. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const h = vi.hoisted(() => ({ listeners: new Map<string, (e: { payload: unknown }) => void>(), emitted: [] as [string, unknown][], sizes: [] as [number, number][], previews: null as null | ((e: unknown) => void), source: null as null | ((e: unknown) => void), asked: [] as string[][], cancelled: [] as string[] }))
vi.mock('@tauri-apps/api/event', () => ({ emit: async (event: string, payload: unknown) => { h.emitted.push([event, payload]) }, listen: async (event: string, cb: (e: { payload: unknown }) => void) => { h.listeners.set(event, cb); return () => { h.listeners.delete(event) } } }))
vi.mock('@/lib/hud-theme', () => ({ useHudTheme: () => {} }))
vi.mock('@/lib/tauri-bridge', () => ({ StudioRecorderError: class extends Error {}, studioRecorder: {
  onStatus: () => () => {}, onLiveWords: () => () => {}, onStopped: () => () => {}, onError: () => () => {}, onPreviews: (cb: (e: unknown) => void) => { h.previews = cb; return () => {} },
  onSource: (cb: (e: unknown) => void) => { h.source = cb; return () => {} }, source: async (...args: string[]) => { h.asked.push(args); return { live: false } },
  controlSize: async (width: number, height: number) => { h.sizes.push([width, height]); return { width, height } }, hideControl: async () => {}, cancel: async (id: string) => { h.cancelled.push(id) } } }))
import Page from '../page'

const ID = '11111111-2222-4333-8444-555555555555'
const cameras = [{ slot: 'A', name: 'Front camera' }, { slot: 'B', name: 'Desk camera' }]
let root: Root | null = null, host: HTMLElement
const open = async () => { host = document.createElement('div'); document.body.appendChild(host); await act(async () => { root = createRoot(host); root.render(<Page />) }); await act(async () => { await new Promise((r) => setTimeout(r, 5)) }) }
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!
beforeEach(() => { localStorage.clear(); h.listeners.clear(); h.emitted.length = 0; h.sizes.length = 0; h.previews = null; window.history.replaceState(null, '', `/hud/studio-recorder?session=${ID}`) })
afterEach(() => { act(() => root?.unmount()); host.remove(); root = null })

describe('the count', () => {
  const count = { sessionId: ID, left: 5, cameras, microphone: true }
  it('shows the seconds left and what is ready, and its buttons are the count’s', async () => {
    localStorage.setItem('ni:studio:control-count', JSON.stringify(count))
    await open()
    expect(host.querySelector('[role="status"]')!.getAttribute('aria-label')).toBe('Recording starts in 5 seconds')
    expect(host.textContent).toContain('Recording starts in a moment')
    expect(host.textContent).toContain('2 cameras and your mic are ready.')
    expect(host.textContent).not.toContain('Stop')
    await act(async () => { h.listeners.get('studio-recorder-count://tick')!({ payload: { ...count, left: 1 } }) })
    expect(host.querySelector('[role="status"]')!.getAttribute('aria-label')).toBe('Recording starts in 1 second')
    await act(async () => { button('Start now').click() })
    await act(async () => { button('Cancel').click() })
    await vi.waitFor(() => expect(h.emitted.filter(([event]) => event.endsWith('://press'))).toEqual([['studio-recorder-count://press', { sessionId: ID, kind: 'start' }], ['studio-recorder-count://press', { sessionId: ID, kind: 'cancel' }]]))
    expect(h.cancelled).toEqual([])
  })
})

describe('several cameras recording', () => {
  it('shows each one’s picture as the recorder sends it, under the time and Stop', async () => {
    localStorage.setItem('ni:studio:control-cameras', JSON.stringify(cameras))
    await open()
    expect(host.textContent).toContain('Both are recording. Choose between them later.')
    expect(host.textContent).toContain('Stop')
    expect(h.sizes.at(-1)![1]).toBeGreaterThan(56)
    await act(async () => { h.previews!({ sessionId: ID, pictures: { camera: 'AAAA', 'camera-1': 'BBBB' } }); h.previews!({ sessionId: 'other', pictures: { camera: 'XXXX' } }) })
    expect([...host.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'])
  })
  it('one camera needs no row', async () => {
    localStorage.setItem('ni:studio:control-cameras', JSON.stringify(cameras.slice(0, 1)))
    await open()
    expect(host.textContent).not.toContain('recording.')
  })
})

describe('a camera or the microphone that drops out', () => {
  const lost = (role: string, name: string, state = 'lost') => act(async () => { h.source!({ sessionId: ID, role, state, name, atMs: 51000 }) })
  it('says which camera, that the rest goes on and that it joins again, and looks for it when asked', async () => {
    h.asked.length = 0
    localStorage.setItem('ni:studio:control-cameras', JSON.stringify(cameras))
    await open()
    const before = h.sizes.at(-1)![1]
    await lost('camera-1', 'Desk camera')
    expect(host.textContent).toContain('Desk camera dropped out at 0:51')
    expect(host.textContent).toContain('Everything else is still recording. It joins again by itself when it’s back.')
    expect(host.textContent).not.toContain('Both are recording')
    expect(h.sizes.at(-1)![1]).toBeGreaterThan(before)
    await act(async () => { button('Try again').click() })
    expect(h.asked).toEqual([[ID, 'camera-1', 'retry']])
    expect(host.textContent).toContain('Not there yet')
    await lost('camera-1', 'Desk camera', 'live')
    expect(host.textContent).not.toContain('dropped out')
    expect(host.textContent).toContain('Both are recording')
    expect(h.sizes.at(-1)![1]).toBe(before)
  })
  it('offers the Mac’s own microphone when the voice stops, in a take with no row of cameras too', async () => {
    h.asked.length = 0
    await open()
    await lost('microphone', 'Made-up pods')
    expect(host.textContent).toContain('Your voice stopped at 0:51')
    expect(host.textContent).toContain('Made-up pods disconnected. Everything else is still recording, without your voice.')
    await act(async () => { button('Use the Mac’s mic').click() })
    expect(h.asked).toEqual([[ID, 'microphone', 'own-microphone']])
  })
})

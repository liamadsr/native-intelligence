// @vitest-environment jsdom
// The Record dialog's decks: one opened from this computer is presented at once from its own pictures and saved to
// the library behind it; the take learns whether it got there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const client = vi.hoisted(() => ({ request: vi.fn(), importSlides: vi.fn() }))
const reader = vi.hoisted(() => ({ readLocalDeck: vi.fn() }))
vi.mock('@/lib/tauri-bridge', () => ({ studioRecorder: { hasControlPanel: async () => false } }))
vi.mock('@tauri-apps/api/event', () => ({ emit: async () => {}, listen: async () => () => {} }))
vi.mock('../client', async (original) => ({ ...(await original<typeof import('../client')>()), request: client.request, importSlides: client.importSlides }))
vi.mock('../../record/local-deck', async (original) => ({ ...(await original<typeof import('../../record/local-deck')>()), readLocalDeck: reader.readLocalDeck }))

import { useDecks } from '../RecordDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ID = 'd'.repeat(64), OTHER = 'e'.repeat(64)
const page = (n: number) => ({ id: `page-${n}`, name: `Slide ${n}.png`, kind: 'image' as const, file: `assets/${String(n).repeat(64)}.png`, sha256: String(n).repeat(64), bytes: 10, width: 1920, height: 1080, hasAudio: false, sourceCursorHidden: false })
const pictures = ['data:image/jpeg;base64,AA', 'data:image/jpeg;base64,BB']
const pdf = new File(['%PDF-1.7'], 'Launch plan.pdf', { type: 'application/pdf' })

let library: { id: string; name: string; pageAssetIds: string[]; createdAt: string }[] = []
let latest: ReturnType<typeof useDecks>
let root: Root, host: HTMLDivElement
function Probe({ deckId }: { deckId: string }) { latest = useDecks(true, deckId); return null }
const render = async (deckId: string) => { await act(async () => { root.render(<Probe deckId={deckId} />) }); await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  library = [{ id: OTHER, name: 'Quarterly review', pageAssetIds: ['page-9'], createdAt: '2026-12-01T10:00:00Z' }]
  client.request.mockImplementation(async (url: string) => {
    if (url.endsWith('/slides')) return { decks: library }
    const id = /slides\/([a-f0-9]{64})/.exec(url)?.[1]
    const deck = library.find((d) => d.id === id)
    if (!deck) throw new Error('That slide deck is no longer in the library.')
    return { deck, pages: [page(1), page(2)] }
  })
  reader.readLocalDeck.mockResolvedValue({ deckId: ID, name: 'Launch plan', pictures })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks() })

describe('useDecks: a PDF opened from this computer', () => {
  it('is presented at once from its pictures, saved behind it, then read from the library', async () => {
    let imported: () => void = () => {}
    client.importSlides.mockImplementation(() => new Promise((resolve) => { imported = () => { library = [{ id: ID, name: 'Launch plan', pageAssetIds: ['page-1', 'page-2'], createdAt: '2026-12-09T10:00:00Z' }, ...library]; resolve({}) } }))
    await render('')
    let id: string | null = null
    await act(async () => { id = await latest.openLocal(pdf) })
    expect(id).toBe(ID)
    expect(client.importSlides).toHaveBeenCalledWith(pdf)
    await render(ID)
    expect(latest.local).toMatchObject({ deckId: ID, state: 'saving' })
    expect(latest.chosen).toMatchObject({ deckId: ID, name: 'Launch plan', pictures })
    expect(latest.chosen?.pages).toBeUndefined()
    const saved = latest.chosen!.saved!
    await act(async () => { imported() })
    await flush()
    await expect(saved).resolves.toEqual([page(1), page(2)])
    expect(latest.local?.state).toBe('saved')
    // Now a deck of the library's: its pages, and their pictures from the Studio.
    expect(latest.chosen).toMatchObject({ deckId: ID, pages: [page(1), page(2)], pictures: ['/assets/' + '1'.repeat(64) + '.png', '/assets/' + '2'.repeat(64) + '.png'] })
    expect(latest.decks?.map((d) => d.id)).toEqual([ID, OTHER])
  })

  it('stays presentable when it could not be saved, and says why', async () => {
    client.importSlides.mockRejectedValue(new Error('The Studio could not draw this deck.'))
    await render('')
    await act(async () => { await latest.openLocal(pdf) })
    await render(ID)
    await flush()
    expect(latest.local).toMatchObject({ state: 'failed', error: 'The Studio could not draw this deck.' })
    expect(latest.chosen).toMatchObject({ deckId: ID, pictures })
    await expect(latest.chosen!.saved!).resolves.toBeNull()
  })

  it('is the library’s deck when the same file is there already, and turns away what it cannot open', async () => {
    reader.readLocalDeck.mockResolvedValue({ deckId: OTHER, name: 'Quarterly review', pictures })
    await render('')
    let id: string | null = null
    await act(async () => { id = await latest.openLocal(new File(['%PDF-1.7'], 'Quarterly review.pdf')) })
    expect(id).toBe(OTHER)
    expect(client.importSlides).not.toHaveBeenCalled()
    expect(latest.local).toBeNull()
    await act(async () => { id = await latest.openLocal(new File(['x'], 'Deck.pptx')) })
    expect(id).toBeNull()
    expect(latest.error).toMatch(/Save the PowerPoint deck as PDF first/)
    expect(reader.readLocalDeck).toHaveBeenCalledTimes(1)
  })
})

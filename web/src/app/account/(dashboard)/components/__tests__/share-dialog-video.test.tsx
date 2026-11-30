// @vitest-environment jsdom
/**
 * The Share dialog for a Studio video (docs/plans/studio-share-link.md §1, §5): the SAME dialog captures use, opened
 * from the Studio header. A video's link is view only (no "Can comment"), and the dialog says what the link plays:
 * preparing while its render is made (checking back), the current cut, or an earlier one with "Update to the
 * current cut", which asks for a new render. Liam, 11-30: "It should use the same sharing settings, not something
 * new." Made-up data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => null }))

import { ShareDialog, type ShareRender } from '../share-dialog'

const link = (render: ShareRender) => ({
  id: 'share-1',
  share_type: 'link',
  access_level: 'view',
  shared_with_email: null,
  share_token: 'tok',
  share_url: 'https://app.example.test/s/tok',
  is_active: true,
  expires_at: null,
  show_transcript: false,
  show_ai_summary: true,
  show_decisions: true,
  created_at: '2031-01-01T00:00:00Z',
  render,
})

let container: HTMLDivElement
let root: Root
let calls: { url: string; method: string }[]
let render: ShareRender

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' })
    if (String(url).endsWith('/render')) {
      render = { status: 'ready', updating: true, stale: true }
      return new Response(JSON.stringify({ render }), { status: 200 })
    }
    return new Response(JSON.stringify({ shares: [link(render)] }), { status: 200 })
  }))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function open() {
  await act(async () => {
    root.render(h(ShareDialog, { shareableType: 'studio_video', shareableId: 'video-1', open: true, onOpenChange: () => undefined }))
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

const text = () => document.body.textContent ?? ''

describe('the Share dialog for a Studio video', () => {
  it('is the same dialog: public link, people, view only', async () => {
    render = { status: 'ready', updating: false, stale: false }
    await open()
    expect(text()).toContain('Share Video')
    expect(text()).toContain('Public Link')
    expect(text()).toContain('Share with People')
    expect(text()).not.toContain('Can comment')
    expect(calls[0]!.url).toBe('/api/account/shares?shareable_type=studio_video&shareable_id=video-1')
    expect(document.querySelector('[data-share-video-render="ready"]')?.textContent).toContain('The link plays the current cut.')
    expect(document.querySelector('[data-share-video-update]')).toBeNull()
  })

  it('says preparing while the render is made', async () => {
    render = { status: 'preparing', updating: false, stale: false }
    await open()
    expect(document.querySelector('[data-share-video-render="preparing"]')?.textContent).toContain('Preparing the video for the link')
  })

  it('offers "Update to the current cut" when the video changed, and asks for a new render', async () => {
    render = { status: 'ready', updating: false, stale: true }
    await open()
    expect(text()).toContain('The link plays an earlier cut of this video.')
    const update = document.querySelector('[data-share-video-update]') as HTMLButtonElement
    expect(update.textContent).toContain('Update to the current cut')
    await act(async () => {
      update.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(calls).toContainEqual({ url: '/api/account/shares/share-1/render', method: 'POST' })
  })
})

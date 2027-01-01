// @vitest-environment jsdom
/**
 * Clicks in the menu bar's menu that the page finishes (tray.rs): an agent's
 * row opens its job (tray-agent-handler.tsx), and a meeting's row opens the
 * calendar on it (deep-link-handler.tsx). Only the main window acts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const m = vi.hoisted(() => ({
  label: 'main' as string | null,
  agent: null as null | ((e: unknown) => void),
  navigate: null as null | ((e: { payload: unknown }) => void),
  open: vi.fn(),
  push: vi.fn(),
  session: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push }) }))
vi.mock('@/lib/platform', () => ({ isDesktopApp: () => true }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }),
}))
vi.mock('@/lib/tauri-bridge', () => ({
  getThisWebviewLabel: async () => m.label,
  tauriBridge: {
    setAuthToken: async () => {},
    onTrayAgentClicked: async (cb: (e: unknown) => void) => {
      m.agent = cb
      return () => {}
    },
  },
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    if (name === 'navigate') m.navigate = cb
    return () => {}
  },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => undefined }))
vi.mock('@/hooks/use-open-teammate', () => ({ useOpenWorkItem: () => m.open }))
vi.mock('@/components/local-agent/session-api', () => ({ fetchSessionPage: m.session }))

import { DeepLinkHandler } from '../deep-link-handler'
import { TrayAgentHandler } from '../tray-agent-handler'

let container: HTMLDivElement
let root: Root
let cards: Array<Record<string, unknown>> = []
const onCard = (e: Event) => cards.push((e as CustomEvent).detail)
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  m.label = 'main'
  for (const f of [m.open, m.push, m.session]) f.mockReset()
  m.session.mockResolvedValue({ ok: true, value: { session: { trackedJobId: 'row-1' } } })
  cards = []
  window.addEventListener('ni:open-card', onCard)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  window.removeEventListener('ni:open-card', onCard)
  window.history.replaceState(null, '', '/')
})

describe('an agent’s row', () => {
  const click = async (payload: unknown) => {
    act(() => root.render(h(TrayAgentHandler)))
    await settle()
    act(() => m.agent!(payload))
    await settle()
  }

  it('opens its job by its session’s current row', async () => {
    await click({ jobId: JOB })
    expect(m.session).toHaveBeenCalledWith(JOB, Number.MAX_SAFE_INTEGER)
    expect(m.open).toHaveBeenCalledWith('row-1', [])
  })

  it('opens nothing for a job the server doesn’t have, a bad id, or in another window', async () => {
    m.session.mockResolvedValue({ ok: false, status: 404, message: '' })
    await click({ jobId: JOB })
    expect(m.open).not.toHaveBeenCalled()
    m.session.mockClear()
    act(() => m.agent!({ jobId: '../x' }))
    act(() => m.agent!(null))
    await settle()
    expect(m.session).not.toHaveBeenCalled()
  })

  it('leaves a pop-out alone', async () => {
    m.label = 'workspace-2'
    await click({ jobId: JOB })
    expect(m.session).not.toHaveBeenCalled()
  })
})

describe('a meeting’s row', () => {
  const PATH = '/account?event=dr&at=2026-12-30T14%3A00%3A00'
  const click = async (at: string) => {
    window.history.replaceState(null, '', at)
    act(() => root.render(h(DeepLinkHandler)))
    await settle()
    act(() => m.navigate!({ payload: PATH }))
    await settle()
  }

  it('opens the calendar on it where the chat is up, leaving the page as it is', async () => {
    await click('/account')
    expect(m.push).not.toHaveBeenCalled()
    expect(cards).toEqual([expect.objectContaining({ spec: expect.objectContaining({ kind: 'calendar' }), seed: { open: expect.objectContaining({ type: 'event', id: 'dr' }) } })])
  })

  it('goes to the chat from anywhere else, which opens it as it starts', async () => {
    await click('/account/settings')
    expect(m.push).toHaveBeenCalledWith(PATH)
    expect(cards).toEqual([])
  })
})

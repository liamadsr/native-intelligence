// @vitest-environment jsdom
/**
 * A record open over a page's list: the page's name in the card's header is the way back to the list, and the
 * page's own item pressed again goes there too (front-card.ts frontPageToTop).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, Suspense, type ReactNode } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/views/unified-view-layout', async () => {
  const React = await import('react')
  return {
    CardSurfaceContext: React.createContext(null),
    WindowFocusProvider: ({ children }: { children: ReactNode }) => children,
    UnifiedViewLayout: ({ onItemSelect }: { onItemSelect: (id: string, title: string) => void }) =>
      React.createElement('div', { 'data-list': '' }, React.createElement('button', { type: 'button', onClick: () => onItemSelect('p1', 'Priya Nair') }, 'Priya Nair')),
  }
})
const { stub } = vi.hoisted(() => ({ stub: (name: string) => () => ({ [name]: () => null }) }))
vi.mock('@/app/account/(dashboard)/views/action-detail-panel', stub('ActionDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/capture-detail-panel', stub('CaptureDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/document-detail-panel', stub('DocumentDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/contact-detail-panel', stub('ContactDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/company-detail-panel', stub('CompanyDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/project-detail-panel', stub('ProjectDetailPanel'))
vi.mock('@/app/account/(dashboard)/views/initiative-detail-panel', stub('InitiativeDetailPanel'))
vi.mock('../pages/page-card', () => ({ PageGate: () => null }))

import { ShowToolCard } from '../show-tool-card'
import { ChatCardHostProvider } from '../card-host'
import { ChatCardStore } from '../card-store'
import { frontPageToTop } from '../front-card'
import type { CardSpec } from '@/lib/chat-cards/kinds'

const spec: CardSpec = { kind: 'list', title: 'Contacts', entity_type: 'contact', filters: [] }

let container: HTMLDivElement
let stage: HTMLDivElement
let root: Root
let store: ChatCardStore

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 5)))
}

beforeEach(async () => {
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  container = document.createElement('div')
  stage = document.createElement('div')
  document.body.append(container, stage)
  root = createRoot(container)
  store = new ChatCardStore()
  store.setCards([{ id: 'c1', spec }])
  await act(async () => {
    root.render(h(Suspense, { fallback: null }, h(ChatCardHostProvider, { value: { wide: true, store, stage }, children: [h(ShowToolCard, { key: 'c1', toolCallId: 'c1', spec, count: 1 })] })))
  })
  for (let i = 0; i < 100 && !document.querySelector('[data-list]'); i++) await act(async () => new Promise((r) => setTimeout(r, 20)))
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  stage.remove()
  vi.unstubAllGlobals()
})

const back = () => document.querySelector<HTMLButtonElement>('[data-card-header-back]')
const openContact = async () => {
  await act(async () => document.querySelector<HTMLButtonElement>('[data-list] button')!.click())
  await settle()
  expect(store.state('c1').open).toMatchObject({ type: 'contact', id: 'p1' })
}

it('the page’s name goes back to the list, and Back opens the record again', async () => {
  expect(back()).toBeNull()
  await openContact()
  expect(back()?.textContent).toBe('Contacts')
  expect(back()?.getAttribute('aria-label')).toBe('Back to Contacts')
  await act(async () => back()!.click())
  await settle()
  expect(store.state('c1').open).toBeNull()
  expect(back()).toBeNull()
  await act(async () => void store.history('c1').go(-1))
  expect(store.state('c1').open).toMatchObject({ id: 'p1' })
})

it('full screen, the page asked for again goes back to the list', async () => {
  await act(async () => store.enterFullScreen('c1'))
  await settle()
  await openContact()
  await act(async () => frontPageToTop())
  await settle()
  expect(store.state('c1').open).toBeNull()
  expect(back()).toBeNull()
})

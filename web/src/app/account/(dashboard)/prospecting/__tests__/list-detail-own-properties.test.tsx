// @vitest-environment jsdom
/**
 * The pop-up keeps its own buttons. In a card, the page around the pop-up has
 * a Properties button that collects the toolbar of the page it is in; a panel
 * in the pop-up must not send its buttons there, behind the backdrop, where
 * nobody can press them.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({ open: null as null | ((item: unknown) => void), fetchList: vi.fn() }))
vi.mock('@/components/views/unified-view-layout', () => ({
  UnifiedViewLayout: (props: { onItemSelect?: (id: string, title: string, e: undefined, item: unknown) => void }) => {
    h.open = (item) => props.onItemSelect?.((item as { id: string }).id, 'row', undefined, item)
    return null
  },
}))
// The CRM's own panel puts its buttons in WindowActions; this one does the same.
vi.mock('../../views/company-detail-panel', async () => {
  const { WindowActions } = await vi.importActual<typeof import('@/components/views/window-properties')>('@/components/views/window-properties')
  return { CompanyDetailPanel: () => <WindowActions><button type="button">Edit company</button></WindowActions> }
})
vi.mock('../api', async () => ({
  ...(await vi.importActual<typeof import('../api')>('../api')),
  fetchPress: () => Promise.resolve({ press: null, runs: [], next: null }),
  fetchReady: () => Promise.reject(new Error('not under test')),
  fetchList: h.fetchList,
}))

import { WindowPropertiesProvider } from '@/components/views/window-properties'
import { ListDetail } from '../list-detail'
import { EMPTY_COUNTS, LIST, entry } from './fixtures'
import { button, mount, unmount } from './search-dom'

const FOUND = entry({ id: 'entry-1', candidate: { name: 'Alder Hotel', domain: 'alderhotel.example' } })
const IN_CONTACTS = entry({ id: 'entry-2', stage: 'saved', published_at: '2026-12-01T00:00:00Z', company_id: 'company-9', candidate: { name: 'Birch Inn', domain: 'birchinn.example' } })
const popUp = () => document.querySelector('[data-testid="prospect-detail-pane"]')!

beforeEach(async () => {
  h.fetchList.mockReset().mockResolvedValue({ list: LIST, entries: [FOUND, IN_CONTACTS], entry_counts: EMPTY_COUNTS })
  await mount(
    <WindowPropertiesProvider>
      <ListDetail listId="list-1" onBack={() => {}} />
    </WindowPropertiesProvider>,
  )
  await act(async () => {})
})
afterEach(unmount)

it('has a candidate’s verbs in the pop-up', async () => {
  await act(async () => h.open!(FOUND))
  expect(popUp().contains(button('Save')!)).toBe(true)
  expect(popUp().contains(button('Dismiss')!)).toBe(true)
})

it('has a Contacts record’s own buttons in the pop-up', async () => {
  await act(async () => h.open!(IN_CONTACTS))
  if (!button('Edit company')) await act(async () => button('Open in Contacts')?.click())
  expect(button('Edit company'), 'the record is open and shows its button').toBeTruthy()
  expect(popUp().contains(button('Edit company')!)).toBe(true)
})

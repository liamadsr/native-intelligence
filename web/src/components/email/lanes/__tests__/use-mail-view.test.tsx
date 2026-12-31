/** What a saved view of mail shows: what is done to a row shows at once, and a later read has the last word. @vitest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ data: [] as Record<string, unknown>[], refetch: vi.fn(), scope: [] as Array<{ field: string }> }))
vi.mock('@/components/views/hooks/use-view', () => ({
  useViewResults: (...a: unknown[]) => {
    h.scope = a[4] as typeof h.scope
    return { data: h.data, loading: false, hasMore: false, loadMore: () => {}, refetch: h.refetch }
  },
}))
vi.mock('@/lib/email/header-cache', () => ({ fillHeaders: async () => {}, withCachedHeaders: (r: unknown) => r }))
const { useMailView } = await import('../use-mail-view')

const row = (id: string, folder: string, over = {}) => ({ id: `i-${id}`, provider_thread_id: id, folder, is_unread: false, is_starred: false, last_message_at: '2026-12-29T09:00:00Z', ...over })
const CONFIG = (filters: unknown[] = []) => ({ layout: 'list', filters, ordering: [], grouping: null, sub_grouping: null, display_properties: [] }) as never
const SENT = CONFIG([{ id: 'f', field: 'folder', operator: 'is', value: 'sent' }])
const NONE: never[] = []
let got: ReturnType<typeof useMailView>
let props = { config: CONFIG(), version: 0, unreadOnly: false }
const Probe = () => ((got = useMailView({ on: true, activeViewId: 'v', accountIds: null, known: NONE, ...props })), null)
let root: Root
const show = (over = {}) => act(async () => root.render(((props = { ...props, ...over }), <Probe key="p" />)))
const ids = () => got.rows.map((r) => r.provider_thread_id)
type Change = Parameters<typeof got.change>[0]
const patch = (id: string, data: object) => act(async () => got.change(((rows) => rows.map((t) => (t.provider_thread_id === id ? { ...t, ...data } : t))) as Change))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T15:00:00Z') })
  props = { config: CONFIG(), version: 0, unreadOnly: false }
  h.data = [row('a', 'sent'), row('b', 'sent')]
  h.refetch.mockClear()
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

it('a star shows at once, and a later read has the last word', async () => {
  await show()
  await patch('a', { is_starred: true })
  expect(got.rows[0].is_starred).toBe(true)
  vi.setSystemTime(Date.now() + 60_000)
  await show({ version: 1 })
  expect(h.refetch).toHaveBeenCalledWith({ coalesce: true, keepPages: true })
  h.data = [row('a', 'sent'), row('b', 'sent')]
  await show()
  expect(got.rows[0].is_starred).toBe(false)
})

it('one archived leaves a view of its folder, stays in a view of everything, and Undo brings it back', async () => {
  await show({ config: SENT })
  await patch('a', { folder: 'archive' })
  expect(ids()).toEqual(['b'])
  await patch('a', { folder: 'sent' })
  expect(ids()).toEqual(['a', 'b'])
  await show({ config: CONFIG() })
  await patch('a', { folder: 'archive' })
  expect(ids()).toEqual(['a', 'b'])
})

it('one deleted is gone, and Unread is asked of the server', async () => {
  await show({ unreadOnly: true })
  await act(async () => got.change((rows) => rows.filter((t) => t.provider_thread_id !== 'a')))
  expect(ids()).toEqual(['b'])
  expect(h.scope.map((f) => f.field)).toEqual(['is_unread', 'folder'])
})

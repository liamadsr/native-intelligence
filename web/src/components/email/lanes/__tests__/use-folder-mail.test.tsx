/** What a folder, a tag and a search list: read by the page, kept while it is read again, and never one list's rows in another. @vitest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderPlace } from '@/lib/email/folder-view'

vi.mock('@/lib/email/header-cache', () => ({ fillHeaders: async () => {}, withCachedHeaders: (r: unknown) => r }))
const { useFolderMail } = await import('../use-folder-mail')

const SENT: FolderPlace = { kind: 'folder', id: 'sent', name: 'Sent' }
const TRASH: FolderPlace = { kind: 'folder', id: 'trash', name: 'Trash' }
const find = (words: string): FolderPlace => ({ kind: 'search', id: words, name: words, within: 'all' })
const NONE: never[] = []
let got: ReturnType<typeof useFolderMail>
let props: { place: FolderPlace | null; accountIds: string[] | null; version: number; known: never[] }
const Probe = () => ((got = useFolderMail({ unreadOnly: false, ...props })), null)
let root: Root
let asked: URLSearchParams[]
let answer: (q: URLSearchParams) => unknown
const row = (id: string, folder: string) => ({ id: `i-${id}`, provider_thread_id: id, folder })
const page = (folder: string, from: number, n: number) => Array.from({ length: n }, (_, i) => row(`${folder}${from + i}`, folder))
const show = async (over: Partial<typeof props> = {}) => {
  props = { ...props, ...over }
  await act(async () => root.render(<Probe />))
  await act(async () => void (await vi.advanceTimersByTimeAsync(400)))
}
beforeEach(() => {
  vi.useFakeTimers()
  asked = []
  props = { place: SENT, accountIds: null, version: 0, known: NONE }
  answer = (q) => {
    const from = (Number(q.get('page')) - 1) * Number(q.get('per_page'))
    const n = Math.min(Number(q.get('per_page')), 70 - from)
    return { threads: page(q.get('folder')!, from, n), total: 70, has_more: from + n < 70 }
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const q = new URLSearchParams(String(url).split('?')[1])
    asked.push(q)
    const body = answer(q)
    return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 500 })
  }))
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('fifty at a time, all of them again when the mailbox changed, and one put back leaves', async () => {
  await show()
  expect([got.rows.length, got.total]).toEqual([50, 70])
  await act(async () => got.more!())
  await act(async () => {})
  expect([got.rows.length, got.more]).toEqual([70, null])
  await show({ version: 1 })
  expect(asked.at(-1)!.get('per_page')).toBe('100')
  expect(got.rows).toHaveLength(70)
  await act(async () => got.change((rows) => rows.map((t) => (t.provider_thread_id === 'sent0' ? { ...t, folder: 'trash' } : t))))
  expect([got.rows.length, got.total]).toEqual([69, 69])
})

it('another folder or address starts empty, never with the last one’s rows', async () => {
  await show()
  props = { ...props, place: TRASH }
  await act(async () => root.render(<Probe />))
  expect(got.rows.every((r) => r.folder === 'trash')).toBe(true)
  await show({ accountIds: ['work'] })
  expect(asked.at(-1)!.get('accountIds')).toBe('work')
})

it('a search waits for the typing to stop, keeps what it found meanwhile, and isn’t asked again when mail comes in', async () => {
  answer = (q) => ({ threads: [row(q.get('search')!, 'archive')], has_more: true, cursor: 'c2' })
  await show({ place: find('in') })
  const before = asked.length
  props = { ...props, place: find('inv') }
  await act(async () => root.render(<Probe />))
  expect(got.rows.map((r) => r.provider_thread_id)).toEqual(['in'])
  expect(got.place!.name).toBe('in')
  await show({ place: find('invoice') })
  expect(asked.slice(before).map((q) => q.get('search'))).toEqual(['invoice'])
  expect(got.total).toBeNull()
  await show({ version: 2 })
  expect(asked).toHaveLength(before + 1)
  await act(async () => got.more!())
  expect(asked.at(-1)!.get('cursor')).toBe('c2')
})

it('a list that didn’t load says so, and can be asked again', async () => {
  const good = answer
  answer = () => null
  await show()
  expect([got.failed, got.loading]).toEqual([true, true])
  answer = good
  await act(async () => got.retry!())
  await act(async () => {})
  expect([got.failed, got.rows.length]).toEqual([false, 50])
})

it('more of a search leaves what was done to the first ones, and what failed shows again', async () => {
  answer = (q) => ({ threads: q.get('page') === '1' ? page('archive', 0, 50) : page('archive', 50, 5), has_more: q.get('page') === '1' })
  await show({ place: find('invoice') })
  const drop = (id: string) => act(async () => got.change((rows) => rows.filter((t) => t.provider_thread_id !== id)))
  await drop('archive0')
  await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)))
  await act(async () => got.more!())
  await act(async () => {})
  expect(got.rows).toHaveLength(54)
  await act(async () => got.forget('archive0'))
  expect(got.rows).toHaveLength(55)
})

it('scrolled far down, a change in the mailbox takes nothing off the end', async () => {
  answer = (q) => {
    const from = (Number(q.get('page')) - 1) * Number(q.get('per_page')), n = Math.min(Number(q.get('per_page')), 400 - from)
    return { threads: page('sent', from, n), total: 400, has_more: from + n < 400 }
  }
  await show()
  for (let i = 0; i < 4; i++) {
    await act(async () => got.more!())
    await act(async () => {})
  }
  expect(got.rows).toHaveLength(250)
  await show({ version: 1 })
  expect(got.rows).toHaveLength(250)
  await act(async () => got.more!())
  await act(async () => {})
  expect(got.rows).toHaveLength(300)
})

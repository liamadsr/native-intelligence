/** A view's filters, order and groups over the emails Mail holds (lane-view.ts). */
import { describe, expect, it } from 'vitest'
import type { ViewFilter } from '@/lib/views/types'
import { groupMail, looksInJunk, looksPastInbox, reshapes, serverFilters, unasked, viewMail } from '../lane-view'

const f = (field: string, operator: ViewFilter['operator'], value: ViewFilter['value']): ViewFilter => ({ id: field, field, operator, value })
const now = new Date(2026, 11, 30, 12)
const day = (d: number) => new Date(2026, 11, d, 9).toISOString()
const mail = [
  { id: 'a', from_email: 'ann@larkspur.example', message_count: 14, last_message_at: day(30), is_starred: true, labels: [{ id: 'vip', name: 'VIP', color: '#000' }] },
  { id: 'b', from_email: 'bo@brightwell.example', message_count: 2, last_message_at: day(29), is_unread: true, folder: 'archive' },
  { id: 'c', from_email: 'cy@larkspur.example', message_count: null, last_message_at: day(10), auto_classified: 'newsletter' },
]
const ids = (filters: ViewFilter[]) => viewMail(mail, { filters, ordering: [] }, now.getTime()).map((t) => t.id)

describe('viewMail', () => {
  it('reads every kind of field, and yes or no is never missing', () => {
    expect(ids([])).toEqual(['a', 'b', 'c'])
    expect(ids([f('is_starred', 'is', true)])).toEqual(['a'])
    expect(ids([f('is_starred', 'is', false)])).toEqual(['b', 'c'])
    expect(ids([f('labels', 'includes', ['vip'])])).toEqual(['a'])
    expect(ids([f('from_email', 'contains', 'larkspur')])).toEqual(['a', 'c'])
    expect(ids([f('folder', 'is', 'archive')])).toEqual(['b'])
    expect(ids([f('folder', 'is', 'starred')])).toEqual(['a'])
    expect(ids([f('message_count', 'gt', 2)])).toEqual(['a'])
    expect(ids([f('message_count', 'between', { from: 1, to: 5 })])).toEqual(['b'])
  })
  it('orders by what View settings say, newest first when they say nothing', () => {
    expect(viewMail(mail, { filters: [], ordering: [{ field: 'last_message_at', direction: 'asc' }] }).map((t) => t.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('groupMail', () => {
  const by = (field: string, over = {}) => groupMail(mail, { grouping: { field, direction: 'desc' }, sub_grouping: null, show_empty_groups: false, ...over }, new Map(), now)
  it('names days, and keeps what has no value last', () => {
    expect(by('last_message_at').map((g) => g.label)).toEqual(['Today', 'Yesterday', 'December 10'])
    expect(by('auto_classified').map((g) => [g.label, g.rows.length])).toEqual([['Newsletter', 1], ['Not classified', 2]])
  })
  it('groups inside groups, and shows the empty ones when asked', () => {
    expect(by('is_unread', { sub_grouping: { field: 'is_starred', direction: 'asc' }, show_empty_groups: true, grouping: { field: 'is_unread', direction: 'asc' } }).map((g) => [g.label, g.groups!.map((s) => `${s.label} ${s.rows.length}`)])).toEqual([
      ['Unread', ['Starred 0', 'Not starred 1']],
      ['Read', ['Starred 1', 'Not starred 1']],
    ])
  })
})

it('knows when a view changes a lane, and when it looks past the inbox', () => {
  const plain = { filters: [], ordering: [{ field: 'last_message_at', direction: 'desc' as const }], grouping: null, sub_grouping: null, show_empty_groups: false, layout: 'list' }
  expect(reshapes(plain)).toBe(false)
  expect(reshapes({ ...plain, layout: 'board' })).toBe(true)
  expect(reshapes({ ...plain, ordering: [{ field: 'last_message_at', direction: 'asc' }] })).toBe(true)
  expect(looksPastInbox([f('folder', 'is', '')])).toBe(false)
  expect(looksPastInbox([f('folder', 'is', 'sent')])).toBe(true)
  expect(serverFilters([f('folder', 'is', 'starred'), f('folder', 'is', 'sent')]).map((x) => [x.field, x.value])).toEqual([['is_starred', true], ['folder', 'sent']])
})

it('Starred or a folder is looked for on the page, and neither of them is asked as both', () => {
  const f = (operator: string, value: unknown) => ({ id: 'x', field: 'folder', operator, value }) as never
  expect(serverFilters([f('is_any_of', ['starred', 'sent'])])).toEqual([])
  expect(unasked([f('is_any_of', ['starred', 'sent'])])).toHaveLength(1)
  expect(serverFilters([f('is_none_of', ['starred', 'sent'])]).map((x) => [x.field, x.operator, x.value])).toEqual([['folder', 'is_none_of', ['sent']], ['is_starred', 'is', false]])
  expect(unasked([f('is_none_of', ['starred', 'sent'])])).toEqual([])
})

it('only a view that names Spam or Trash shows them', () => {
  const f = (operator: string, value: unknown) => ({ id: 'x', field: 'folder', operator, value }) as never
  expect(looksInJunk([f('is', 'trash')])).toBe(true)
  expect(looksInJunk([f('is_not', 'archive')])).toBe(false)
  expect(looksInJunk([f('is_none_of', ['spam'])])).toBe(false)
})

/** What Incoming leaves out for being in For you (../for-you-doubles.ts). Fixtures are made up. */
import { describe, expect, it } from 'vitest'
import { NO_DOUBLES, forYouDoubles, withoutDoubles } from '../for-you-doubles'
import type { ColumnEntry } from '@/lib/bots/for-you-column'
import type { InboxItem } from '../items'

const review = (id: string) => ({ kind: 'review', id, row: { id } }) as unknown as ColumnEntry
const draft = (thread: string | null) => ({ kind: 'draft', id: `d-${thread}`, draft: { provider_thread_id: thread } }) as unknown as ColumnEntry
const notice = (id: string, type = 'work_needs_you') => ({ key: `n:${id}`, type, open: { kind: 'none' }, row: { target_type: 'work_item', target_id: id } }) as unknown as InboxItem
const mail = (thread: string) => ({ key: `mail:${thread}`, type: 'mail', open: { kind: 'mail', providerThreadId: thread } }) as unknown as InboxItem

describe('forYouDoubles', () => {
  const data = { items: [notice('w1'), notice('w1', 'work_failed'), notice('w2'), mail('t1'), mail('t2')], held: [mail('t1')] }

  it('leaves out the notice of work in For you and the thread with a draft there, held ones too; nothing else', () => {
    const out = withoutDoubles(data, forYouDoubles([review('w1'), draft('t1'), draft(null)]))
    expect(out!.items).toEqual([data.items[1], data.items[2], data.items[4]])
    expect(out!.held).toEqual([])
  })

  it('with nothing for you it is the same list', () => {
    expect(forYouDoubles([])).toBe(NO_DOUBLES)
    expect(withoutDoubles(data, NO_DOUBLES)).toBe(data)
  })

  it('work settled from For you keeps its old notice out, until it waits again; unknown while the work is not read', () => {
    const seen = new Set(['w1'])
    expect(withoutDoubles(data, forYouDoubles([], seen, []))!.items[0]).toBe(data.items[1])
    expect(forYouDoubles([], seen, []).work.has('w1')).toBe(true)
    expect(forYouDoubles([], seen, [{ id: 'w1', status: 'needs_input' }])).toBe(NO_DOUBLES)
    expect(forYouDoubles([], seen, null)).toBe(NO_DOUBLES)
  })
})

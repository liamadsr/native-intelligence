/**
 * What Incoming leaves out of its list because For you, on top of it, has it
 * already (the wide layout): the notice that a piece of work needs the person,
 * and the mail thread whose reply the agent drafted. Left out of the view
 * alone: nothing is archived or read, so each is back by itself once its For
 * you item is settled, if it still needs the person.
 *
 * Pure and client-safe.
 */
import type { ColumnEntry } from '@/lib/bots/for-you-column'
import { workNeedsYou } from '@/lib/work/types'
import type { InboxItem } from './items'

export interface ForYouDoubles {
  /** Work items in For you, and those settled from it. */
  work: ReadonlySet<string>
  /** Mail threads (the mailbox's own ids) with a draft in For you. */
  threads: ReadonlySet<string>
}

export const NO_DOUBLES: ForYouDoubles = { work: new Set(), threads: new Set() }

/**
 * `seen`: the work For you has shown this session. One that has left it and
 * waits no more (`open`, the rows still open; null: not known) keeps its
 * notice out: "needs you" is no longer so.
 */
export function forYouDoubles(entries: readonly ColumnEntry[], seen: ReadonlySet<string> = new Set(), open: ReadonlyArray<{ id: string; status: string }> | null = null): ForYouDoubles {
  const work = new Set<string>()
  const threads = new Set<string>()
  for (const e of entries) {
    if (e.kind === 'review') work.add(e.row.id)
    else if (e.kind === 'draft' && e.draft.provider_thread_id) threads.add(e.draft.provider_thread_id)
  }
  if (open && seen.size) {
    const waiting = new Set(open.filter((r) => workNeedsYou(r.status)).map((r) => r.id))
    for (const id of seen) if (!waiting.has(id)) work.add(id)
  }
  return work.size || threads.size ? { work, threads } : NO_DOUBLES
}

export function isForYouDouble(item: InboxItem, { work, threads }: ForYouDoubles): boolean {
  if (item.open.kind === 'mail') return threads.has(item.open.providerThreadId)
  return item.type === 'work_needs_you' && item.row?.target_type === 'work_item' && !!item.row.target_id && work.has(item.row.target_id)
}

/** The inbox's lists without them. */
export function withoutDoubles<T extends { items: InboxItem[]; held: InboxItem[] }>(data: T | null, doubles: ForYouDoubles): T | null {
  if (!data || doubles === NO_DOUBLES) return data
  const keep = (item: InboxItem) => !isForYouDouble(item, doubles)
  return { ...data, items: data.items.filter(keep), held: data.held.filter(keep) }
}

/**
 * Mail's rows under the views bar (components/email/lanes/lanes-view.tsx): a
 * view's filters, order and groups applied to the emails the page holds.
 * Every field the bar offers for mail (FILTERABLE_FIELDS.email_thread) is read
 * here. Pure.
 */
import { filterLocalRows, sortLocalRows, type LocalRow } from '@/lib/views/local-rows'
import { FILTERABLE_FIELDS, type GroupConfig, type SortConfig, type ViewFilter } from '@/lib/views/types'
import type { MailLabel } from './mail-labels'

export interface ViewableMail {
  id: string
  folder?: string | null
  is_unread?: boolean | null
  is_starred?: boolean | null
  needs_reply?: boolean | null
  has_attachments?: boolean | null
  auto_classified?: string | null
  labels?: MailLabel[]
  from_email?: string | null
  linked_contact_id?: string | null
  linked_capture_id?: string | null
  linked_project_id?: string | null
  message_count?: number | null
  last_message_at?: string | null
  created_at?: string | null
}

export interface MailGroup<T> {
  key: string
  label: string
  rows: T[]
  groups?: MailGroup<T>[]
}

export interface MailShape {
  filters: readonly ViewFilter[]
  ordering: readonly SortConfig[]
  grouping: GroupConfig | null
  sub_grouping: GroupConfig | null
  show_empty_groups: boolean
}

const NEWEST: SortConfig[] = [{ field: 'last_message_at', direction: 'desc' }]
const DATES: ReadonlySet<string> = new Set(['last_message_at', 'created_at'])
const FLAGS = ['is_unread', 'is_starred', 'needs_reply', 'has_attachments'] as const

/** An email as the filters read it: yes or no is never missing, and starred mail is in Starred too. */
function fields(t: ViewableMail): LocalRow {
  return {
    ...t,
    ...Object.fromEntries(FLAGS.map((f) => [f, !!t[f]])),
    labels: (t.labels ?? []).map((l) => l.id),
    folder: [t.folder ?? 'inbox', ...(t.is_starred ? ['starred'] : [])],
  }
}

/** The emails a view shows, in its order. */
export function viewMail<T extends ViewableMail>(rows: readonly T[], shape: Pick<MailShape, 'filters' | 'ordering'>, now = Date.now()): T[] {
  const by = new Map(rows.map((t) => [t.id, t]))
  // Sorting by folder or a flag reads the email's own value, not the filters' list.
  const kept = filterLocalRows(rows.map(fields), shape.filters, DATES, now).map((r) => by.get(r.id)!)
  return sortLocalRows(kept as unknown as LocalRow[], shape.ordering, NEWEST) as unknown as T[]
}

const WORDS: Record<string, readonly [yes: string, no: string]> = {
  is_unread: ['Unread', 'Read'],
  is_starred: ['Starred', 'Not starred'],
  needs_reply: ['Needs a reply', 'No reply needed'],
  has_attachments: ['With files', 'No files'],
}
const NONE = '__none__'
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

function groupOf(t: ViewableMail, field: string, now: Date): { key: string; label: string } {
  const flag = WORDS[field]
  const value = (t as unknown as Record<string, unknown>)[field]
  if (flag) return { key: value ? 'true' : 'false', label: flag[value ? 0 : 1] }
  if (DATES.has(field)) {
    const at = typeof value === 'string' ? new Date(value) : null
    if (!at || Number.isNaN(at.getTime())) return { key: NONE, label: 'No date' }
    const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
    const label = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : at.toLocaleDateString('en-US', { ...(days > 0 && days < 7 ? { weekday: 'long' } : {}), month: 'long', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
    return { key: String(midnight(at)), label }
  }
  if (value === null || value === undefined || value === '') return { key: NONE, label: field === 'linked_project_id' ? 'No project' : field === 'auto_classified' ? 'Not classified' : 'None' }
  return { key: String(value), label: capital(String(value)) }
}

/** Grouped as View settings say, inside each other when there are two. Names for ids come from `names`. */
export function groupMail<T extends ViewableMail>(
  rows: readonly T[],
  { grouping, sub_grouping, show_empty_groups }: Pick<MailShape, 'grouping' | 'sub_grouping' | 'show_empty_groups'>,
  names: ReadonlyMap<string, string> = new Map(),
  now = new Date(),
): MailGroup<T>[] {
  if (!grouping) return []
  const { field, direction } = grouping
  const groups = new Map<string, MailGroup<T>>()
  if (show_empty_groups) {
    const options = WORDS[field] ? ['true', 'false'] : (FILTERABLE_FIELDS.email_thread.find((f) => f.field === field)?.options ?? [])
    for (const key of options) groups.set(key, { key, label: WORDS[field]?.[key === 'true' ? 0 : 1] ?? capital(key), rows: [] })
  }
  for (const t of rows) {
    const { key, label } = groupOf(t, field, now)
    const group = groups.get(key) ?? { key, label: names.get(key) ?? label, rows: [] }
    group.rows.push(t)
    groups.set(key, group)
  }
  const turn = direction === 'desc' ? -1 : 1
  const out = [...groups.values()].sort((a, b) => {
    if (a.key === NONE || b.key === NONE) return a.key === b.key ? 0 : a.key === NONE ? 1 : -1
    if (DATES.has(field)) return turn * (Number(a.key) - Number(b.key))
    // Yes before no.
    if (WORDS[field]) return turn * b.key.localeCompare(a.key)
    return turn * a.label.localeCompare(b.label)
  })
  if (!sub_grouping || sub_grouping.field === field) return out
  return out.map((g) => ({ ...g, groups: groupMail(g.rows, { grouping: sub_grouping, sub_grouping: null, show_empty_groups }, names, now) }))
}

/** The view asks for more than a lane as it is: another order, a filter, groups or a board. */
export function reshapes(shape: MailShape & { layout: string }): boolean {
  const own = NEWEST[0]
  const by = shape.ordering[0]
  return shape.filters.length > 0 || !!shape.grouping || shape.layout === 'board' || (!!by && (by.field !== own.field || by.direction !== own.direction))
}

/** Filters that look past the inbox: a lane has only inbox mail, so these read all of it. */
export const looksPastInbox = (filters: readonly ViewFilter[]) => filters.some((f) => f.field === 'folder' && f.value != null && f.value !== '' && !(Array.isArray(f.value) && !f.value.length))
/** It names Spam or Trash, which no other view shows. */
export const looksInJunk = (filters: readonly ViewFilter[]) => filters.some((f) => f.field === 'folder' && (f.operator === 'is' || f.operator === 'is_any_of') && [f.value].flat().some((v) => v === 'spam' || v === 'trash'))
/** Starred or a folder: the server can't be asked for one or the other, so the page looks. */
const starredOrFolder = (f: ViewFilter) => f.field === 'folder' && Array.isArray(f.value) && f.value.length > 1 && (f.value as unknown[]).includes('starred')
/** The filters the server wasn't asked, for the page to apply. */
export const unasked = (filters: readonly ViewFilter[]) => filters.filter((f) => starredOrFolder(f) && (f.operator === 'is' || f.operator === 'is_any_of'))
/** Asked of the server: Starred is a mark there, not a folder. */
export function serverFilters(filters: readonly ViewFilter[]): ViewFilter[] {
  return filters.flatMap((f): ViewFilter | ViewFilter[] => {
    if (f.field !== 'folder') return f
    if (starredOrFolder(f)) {
      if (f.operator === 'is' || f.operator === 'is_any_of') return []
      return [{ ...f, value: (f.value as string[]).filter((v) => v !== 'starred') }, { ...f, id: `${f.id}-starred`, field: 'is_starred', operator: 'is', value: false }]
    }
    const only = Array.isArray(f.value) ? (f.value.length === 1 ? f.value[0] : null) : f.value
    if (only !== 'starred' || !['is', 'is_not', 'is_any_of', 'is_none_of'].includes(f.operator)) return f
    return { ...f, field: 'is_starred', operator: 'is', value: f.operator === 'is' || f.operator === 'is_any_of' }
  })
}

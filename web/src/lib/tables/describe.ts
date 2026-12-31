/**
 * Tables: a change and a value in words, for the page's history and its cells.
 * Client-safe and pure.
 */
import { formatFieldValue, type CustomFieldType, type CustomFieldValue } from '@/lib/crm/custom-field-types'
import { COLUMN_TYPE_LABELS } from './computed'
import type { DataChange, DataChangeEntry, DataColumn } from './types'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function entryWords(e: DataChangeEntry, label: (key: string) => string): string | null {
  switch (e.op) {
    case 'create_table':
      return 'made the table'
    case 'update_table': {
      const fields = Object.keys(e.fields ?? {})
      if (fields.includes('name')) return `renamed the table to “${e.fields.name?.to ?? ''}”`
      if (fields.includes('visibility')) return e.fields.visibility?.to === 'private' ? 'made the table private' : 'shared the table with the workspace'
      return `changed the table's ${fields.join(' and ')}`
    }
    case 'archive_table':
      return 'archived the table'
    case 'restore_table':
      return 'brought the table back'
    case 'create_column':
      return `added column ${label(e.key)}`
    case 'update_column':
      if (e.fields?.label) return `renamed column “${e.fields.label.from}” to “${e.fields.label.to}”`
      return e.fields?.options ? `changed column ${label(e.key)}'s options` : `changed column ${label(e.key)}'s settings`
    case 'change_column_type':
      return `made column ${label(e.key)} ${e.fields?.field_type?.to ? COLUMN_TYPE_LABELS[e.fields.field_type.to] : 'another type'}`
    case 'delete_column':
      return `deleted column ${label(e.key)}`
    case 'restore_column':
      return `brought back column ${label(e.key)}`
    case 'reorder_columns':
      return 'reordered the columns'
    case 'insert_rows':
      return `added ${plural(e.row_ids?.length ?? 0, 'row')}`
    case 'update_row':
      return null
    case 'archive_rows':
      return `archived ${plural(e.row_ids?.length ?? 0, 'row')}`
    case 'restore_rows':
      return `brought back ${plural(e.row_ids?.length ?? 0, 'row')}`
    case 'move_row':
      return 'moved a row'
    default:
      return null
  }
}

/**
 * "Added 3 rows", "Edited 2 rows", "Added column “Status” and 3 rows": one
 * line per change, the first part capitalized.
 */
export function describeChange(change: Pick<DataChange, 'changes' | 'undo_of'>, columns: readonly Pick<DataColumn, 'key' | 'label'>[] = []): string {
  const byKey = new Map(columns.map((c) => [c.key, c.label]))
  const label = (key: string) => `“${byKey.get(key) ?? key}”`
  const entries = Array.isArray(change.changes) ? change.changes : []
  const parts: string[] = []
  const edited = new Set(entries.filter((e) => e?.op === 'update_row').map((e) => (e as { row_id: string }).row_id))
  for (const e of entries) {
    const words = e ? entryWords(e, label) : null
    if (words && !parts.includes(words)) parts.push(words)
  }
  if (edited.size) parts.push(`edited ${plural(edited.size, 'row')}`)
  // A new table's first rows and columns are part of making it.
  const shown = parts.includes('made the table') ? ['made the table'] : parts
  const text = shown.length > 2 ? `${shown.slice(0, 2).join(', ')} and ${shown.length - 2} more` : shown.join(' and ')
  const line = text || 'changed nothing'
  const sentence = line.charAt(0).toUpperCase() + line.slice(1)
  return change.undo_of ? `Undid a change: ${line}` : sentence
}

/** An amount without its cents when they are zero ("$5,400"): a card and a record's page, not a column of figures. */
export function wholeMoney(text: string): string {
  return text.replace(/[.,]00(?=\D*$)/, '')
}

/** One piece of an activity line; a strong one is a value, drawn darker. */
export interface ActivityPart {
  text: string
  strong?: boolean
}
export type RowActivityKind = 'added' | 'moved' | 'date' | 'edited' | 'archived' | 'restored' | 'undone'

/** The most fields one line names; the rest are counted. */
const LINE_FIELDS = 2

/**
 * What one change did to ONE row, in words that follow the person's name on
 * its page's Activity ("moved it from Qualified to Proposal", "set Expected
 * close to Jan 15", "added it"). Null when it did nothing to that row that
 * the page shows (its place among the others).
 */
export function describeRowChange(
  change: Pick<DataChange, 'changes' | 'undo_of'>,
  rowId: string,
  columns: readonly DataColumn[],
  labels: Record<string, string> = {},
  opts: { stageKey?: string | null } = {},
): { kind: RowActivityKind; parts: ActivityPart[] } | null {
  const entries = Array.isArray(change.changes) ? change.changes : []
  const has = (op: 'insert_rows' | 'archive_rows' | 'restore_rows') => entries.some((e) => e?.op === op && (e.row_ids ?? []).includes(rowId))
  const fields: Record<string, { from?: unknown; to?: unknown }> = {}
  for (const e of entries) if (e?.op === 'update_row' && e.row_id === rowId) Object.assign(fields, e.fields ?? {})
  const only = (kind: RowActivityKind, text: string) => ({ kind: change.undo_of ? ('undone' as const) : kind, parts: [{ text }] })
  // Its first values are part of adding it.
  if (has('insert_rows')) return only('added', 'added it')
  if (has('archive_rows')) return only('archived', change.undo_of ? 'took it back' : 'archived it')
  if (has('restore_rows')) return only('restored', 'brought it back')
  const keys = Object.keys(fields)
  if (!keys.length) return null

  let kind: RowActivityKind = 'edited'
  const lines = keys.map((k): ActivityPart[] => {
    const { from, to } = fields[k] ?? {}
    if (k === 'title') return to ? [{ text: 'renamed it to ' }, { text: String(to), strong: true }] : [{ text: 'cleared its name' }]
    const key = k.replace(/^values\./, '')
    const c = columns.find((x) => x.key === key)
    const label = c?.label ?? 'a deleted field'
    const type = c && c.field_type !== 'formula' && c.field_type !== 'rollup' ? c.field_type : undefined
    const was = cellText(from as CustomFieldValue, type, labels)
    const now = cellText(to as CustomFieldValue, type, labels)
    if (type === 'date' && keys.length === 1) kind = 'date'
    if (key === opts.stageKey && was && now) {
      kind = 'moved'
      return [{ text: 'moved it from ' }, { text: was, strong: true }, { text: ' to ' }, { text: now, strong: true }]
    }
    if (type === 'checkbox') return [{ text: to === true ? `ticked ${label}` : `unticked ${label}` }]
    if (to === null || to === undefined || to === '' || (Array.isArray(to) && !to.length)) return [{ text: `cleared ${label}` }]
    // A linked record or a person nobody here can name.
    if (!now) return [{ text: `changed ${label}` }]
    return [{ text: was ? `changed ${label} to ` : `set ${label} to ` }, { text: now, strong: true }]
  })
  const shown = lines.slice(0, LINE_FIELDS)
  const parts = shown.flatMap((l, i) => (i === 0 ? l : [{ text: i === lines.length - 1 ? ' and ' : ', ' }, ...l]))
  if (lines.length > LINE_FIELDS) parts.push({ text: ` and ${lines.length - LINE_FIELDS} more` })
  return change.undo_of ? { kind: 'undone', parts: [{ text: 'took a change back: ' }, ...parts] } : { kind, parts }
}

/** Can the page offer Undo on this change? (The server decides; this only hides what it would refuse.) */
export function canOfferUndo(change: Pick<DataChange, 'changes' | 'undo_of' | 'undone_at'>): boolean {
  if (change.undo_of || change.undone_at) return false
  return !(Array.isArray(change.changes) ? change.changes : []).some((e) => e?.op === 'create_table')
}

/**
 * A cell's value as text, read for its column's type (custom-field-types.ts
 * formatFieldValue): an empty cell is empty, and so is a person or a linked
 * record `labels` can't name.
 */
export function cellText(value: CustomFieldValue | undefined, fieldType?: CustomFieldType, labels?: Record<string, string>): string {
  if (value === null || value === undefined) return ''
  if (!fieldType) return typeof value === 'number' ? value.toLocaleString() : typeof value === 'object' ? '' : String(value)
  return formatFieldValue(fieldType, value, { labels })
}

import { describe, expect, it } from 'vitest'
import { canOfferUndo, cellText, describeChange, describeRowChange } from '../describe'
import type { DataChangeEntry, DataColumn } from '../types'

const c = (changes: DataChangeEntry[], undo_of: string | null = null) => ({ changes, undo_of, undone_at: null })
const cols = [{ key: 'status', label: 'Status' }]

describe('describeChange', () => {
  it('says a table’s first batch made it, whatever else it held', () => {
    expect(describeChange(c([{ op: 'create_table' }, { op: 'insert_rows', row_ids: ['a', 'b', 'c'] }]))).toBe('Made the table')
  })

  it('counts edited rows once each, and names columns by their label', () => {
    expect(describeChange(c([{ op: 'update_row', row_id: 'a', fields: {} }, { op: 'update_row', row_id: 'a', fields: {} }, { op: 'update_row', row_id: 'b', fields: {} }]))).toBe('Edited 2 rows')
    expect(describeChange(c([{ op: 'create_column', key: 'status', column_id: 'x', label: 'Status', field_type: 'select', options: [] }, { op: 'insert_rows', row_ids: ['a'] }]), cols)).toBe('Added column “Status” and added 1 row')
  })

  it('says an undo is one', () => {
    expect(describeChange(c([{ op: 'archive_rows', row_ids: ['a'] }], 'c1'))).toBe('Undid a change: archived 1 row')
  })
})

describe('canOfferUndo', () => {
  it('offers it on a change that can be taken back only', () => {
    expect(canOfferUndo(c([{ op: 'insert_rows', row_ids: ['a'] }]))).toBe(true)
    expect(canOfferUndo(c([{ op: 'create_table' }]))).toBe(false)
    expect(canOfferUndo(c([{ op: 'insert_rows', row_ids: ['a'] }], 'c1'))).toBe(false)
    expect(canOfferUndo({ ...c([{ op: 'archive_table' }]), undone_at: '2026-11-10' })).toBe(false)
  })
})

describe('cellText', () => {
  it('shows an empty cell as empty', () => {
    expect(cellText(null)).toBe('')
    expect(cellText(undefined)).toBe('')
    expect(cellText('Done')).toBe('Done')
  })
})

describe('describeRowChange', () => {
  const columns = [
    { key: 'stage', label: 'Stage', field_type: 'select' },
    { key: 'close', label: 'Expected close', field_type: 'date' },
    { key: 'notes', label: 'Notes', field_type: 'text' },
  ] as DataColumn[]
  const edit = (fields: Record<string, { from?: unknown; to?: unknown }>, row = 'a') => c([{ op: 'update_row', row_id: row, fields } as DataChangeEntry])
  const say = (change: ReturnType<typeof c>, stageKey: string | null = 'stage') => {
    const said = describeRowChange(change, 'a', columns, {}, { stageKey })
    return said && { kind: said.kind, text: said.parts.map((p) => (p.strong ? `*${p.text}*` : p.text)).join('') }
  }

  it('says a deal’s stage as a move, any other table’s as a change', () => {
    const move = edit({ 'values.stage': { from: 'Qualified', to: 'Proposal' } })
    expect(say(move)).toEqual({ kind: 'moved', text: 'moved it from *Qualified* to *Proposal*' })
    expect(say(move, null)).toEqual({ kind: 'edited', text: 'changed Stage to *Proposal*' })
  })

  it('says a value set, changed and cleared', () => {
    expect(say(edit({ 'values.notes': { from: null, to: 'Call first' } }))?.text).toBe('set Notes to *Call first*')
    expect(say(edit({ 'values.notes': { from: 'Call first', to: 'Write first' } }))?.text).toBe('changed Notes to *Write first*')
    expect(say(edit({ 'values.notes': { from: 'Call first', to: null } }))?.text).toBe('cleared Notes')
    expect(say(edit({ 'values.close': { from: null, to: '2027-01-15' } }))?.kind).toBe('date')
    expect(say(edit({ title: { from: 'A', to: 'B' } }))?.text).toBe('renamed it to *B*')
  })

  it('names two fields and counts the rest', () => {
    expect(say(edit({ title: { from: 'A', to: 'B' }, 'values.notes': { from: null, to: 'x' }, 'values.close': { from: '2027-01-15', to: null } }))?.text).toBe('renamed it to *B*, set Notes to *x* and 1 more')
  })

  it('speaks of this row alone', () => {
    expect(say(c([{ op: 'insert_rows', row_ids: ['a', 'b'] }]))).toEqual({ kind: 'added', text: 'added it' })
    expect(say(edit({ 'values.notes': { from: null, to: 'x' } }, 'b'))).toBeNull()
    expect(say(c([{ op: 'archive_rows', row_ids: ['a'] }]))?.text).toBe('archived it')
    expect(say({ ...edit({ 'values.stage': { from: 'Proposal', to: 'Qualified' } }), undo_of: 'c1' })?.text).toBe('took a change back: moved it from *Proposal* to *Qualified*')
  })
})

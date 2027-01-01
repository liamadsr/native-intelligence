import type { DataTable } from '@/lib/tables/types'

/** What one row is called: a pipeline's is a deal, or the company or contact it tracks; any other table's is a row. */
export function rowNoun(table: Pick<DataTable, 'kind' | 'record_kind'> | null | undefined): string {
  return table?.kind === 'pipeline' ? (table.record_kind ?? 'deal') : 'row'
}

/** The glyph a row wears (EntityIcon): its record's, a deal's, or a table's. */
export function rowIconKind(table: Pick<DataTable, 'kind' | 'record_kind'> | null | undefined): string {
  return table?.kind === 'pipeline' ? (table.record_kind ?? 'deal') : 'data_table'
}

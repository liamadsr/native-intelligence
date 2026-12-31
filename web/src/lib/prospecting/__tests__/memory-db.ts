/**
 * A small in-memory stand-in for the Supabase client: real rows, the filters
 * and writes prospecting uses, and the unique indexes that settle its races.
 * For tests of a whole press, where the engines, the hand-offs and the endings
 * run one after another against the same rows. No network, no database.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export type Row = Record<string, unknown>
interface Unique {
  name: string
  columns: string[]
  where?: (row: Row) => boolean
}

const UNIQUES: Record<string, Unique[]> = {
  prospect_list: [{ name: 'name', columns: ['workspace_id', 'name'] }],
  prospect_list_entry: [{ name: 'key', columns: ['list_id', 'candidate_key'] }],
  prospecting_run: [{ name: 'one_live', columns: ['list_id'], where: (r) => r.status === 'queued' || r.status === 'running' }],
  prospecting_press: [{ name: 'key', columns: ['started_by', 'idempotency_key'] }],
  prospect_run_candidate: [{ name: 'key', columns: ['run_id', 'identity_key'] }],
}

const DEFAULTS: Record<string, Row> = {
  prospecting_run: { press_id: null, skip_searches: 0, error: null, finished_at: null, started_at: null },
  prospecting_press: { status: 'live', stop_requested_at: null, error: null, spent_dollars: 0, summary: {}, settled_at: null, list_id: null },
  prospect_list_entry: { fit_score: null, fit_rationale: null, parent_entry_id: null, company_id: null, contact_id: null, published_at: null, research: {}, sources: [] },
}

const like = (a: unknown, b: unknown) => (a === undefined ? null : a) === (b === undefined ? null : b)

export class MemoryDb {
  readonly tables: Record<string, Row[]> = {}
  /** Every statement, for tests that count writes. */
  readonly log: Array<{ table: string; op: string }> = []
  private tick = 0

  rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }

  seed(table: string, row: Row): Row {
    const full = { id: randomUUID(), created_at: this.now(), ...structuredClone(DEFAULTS[table] ?? {}), ...row }
    this.rows(table).push(full)
    return full
  }

  /** Strictly rising, so "newest first" is decided. */
  private now(): string {
    this.tick += 1
    return new Date(Date.now() + this.tick).toISOString()
  }

  private clash(table: string, row: Row, self?: Row): boolean {
    return (UNIQUES[table] ?? []).some(
      (u) => (!u.where || u.where(row)) && this.rows(table).some((r) => r !== self && (!u.where || u.where(r)) && u.columns.every((c) => like(r[c], row[c]))),
    )
  }

  private value(row: Row, column: string): unknown {
    const json = /^(\w+)->>(\w+)$/.exec(column)
    if (!json) return row[column]
    const v = (row[json[1]] as Row | null)?.[json[2]]
    return v === undefined || v === null ? null : String(v)
  }

  private cascade(table: string, gone: Row) {
    if (table === 'prospect_list') {
      for (const t of ['prospect_list_entry', 'prospecting_run', 'prospect_run_candidate']) this.tables[t] = this.rows(t).filter((r) => r.list_id !== gone.id)
      for (const r of this.rows('prospecting_press')) if (r.list_id === gone.id) r.list_id = null
    }
    if (table === 'prospecting_press') for (const r of this.rows('prospecting_run')) if (r.press_id === gone.id) r.press_id = null
  }

  from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    const orders: Array<{ column: string; asc: boolean }> = []
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
    let payload: Row | Row[] | null = null
    let limit = Infinity
    let range: [number, number] | null = null
    let one: 'single' | 'maybe' | null = null
    let head = false
    let returning = false

    const settle = async () => {
      this.log.push({ table, op })
      const match = () => this.rows(table).filter((r) => filters.every((f) => f(r)))
      let out: Row[]
      if (op === 'insert') {
        const made: Row[] = []
        for (const raw of Array.isArray(payload) ? payload : [payload!]) {
          const row = { id: randomUUID(), created_at: this.now(), ...structuredClone(DEFAULTS[table] ?? {}), ...structuredClone(raw) }
          if (this.clash(table, row)) return { data: null, count: null, error: { code: '23505', message: `duplicate key on ${table}` } }
          this.rows(table).push(row)
          made.push(row)
        }
        out = made
      } else if (op === 'update') {
        out = match()
        for (const row of out) {
          const next = { ...row, ...structuredClone(payload as Row) }
          if (this.clash(table, next, row)) return { data: null, count: null, error: { code: '23505', message: `duplicate key on ${table}` } }
          Object.assign(row, next)
        }
      } else if (op === 'delete') {
        out = match()
        this.tables[table] = this.rows(table).filter((r) => !out.includes(r))
        for (const gone of out) this.cascade(table, gone)
      } else {
        out = match()
      }
      const count = out.length
      if (orders.length > 0) {
        out = [...out].sort((a, b) => {
          for (const { column, asc } of orders) {
            const [x, y] = [this.value(a, column), this.value(b, column)] as [never, never]
            if (like(x, y)) continue
            if (x === null || x === undefined) return 1
            if (y === null || y === undefined) return -1
            return (x < y ? -1 : 1) * (asc ? 1 : -1)
          }
          return 0
        })
      }
      if (range) out = out.slice(range[0], range[1] + 1)
      out = out.slice(0, limit)
      if (head) return { data: null, count, error: null }
      if ((op !== 'select' && !returning) || (!one && op !== 'select' && !returning)) return { data: null, count, error: null }
      const data = structuredClone(out)
      if (one === 'maybe') return { data: data[0] ?? null, count, error: null }
      if (one === 'single') return data[0] ? { data: data[0], count, error: null } : { data: null, count, error: { code: 'PGRST116', message: 'no rows' } }
      return { data, count, error: null }
    }

    const q: Record<string, unknown> = {}
    const keep = (f: (row: Row) => boolean) => {
      filters.push(f)
      return q
    }
    const cmp = (test: (a: never, b: never) => boolean) => (column: string, value: unknown) =>
      keep((r) => {
        const v = this.value(r, column)
        return v !== null && v !== undefined && test(v as never, value as never)
      })
    Object.assign(q, {
      select: (_columns?: string, opts?: { head?: boolean }) => {
        returning = true
        head = opts?.head === true
        return q
      },
      insert: (p: Row | Row[]) => ((op = 'insert'), (payload = p), q),
      update: (p: Row) => ((op = 'update'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      eq: (c: string, v: unknown) =>
        keep((r) => {
          const mine = this.value(r, c)
          return Array.isArray(mine) ? `{${mine.join(',')}}` === v : like(mine, v)
        }),
      neq: (c: string, v: unknown) => keep((r) => !like(this.value(r, c), v)),
      in: (c: string, vs: unknown[]) => keep((r) => vs.includes(this.value(r, c))),
      is: (c: string, v: unknown) => keep((r) => like(this.value(r, c), v)),
      not: (c: string, _is: string, v: unknown) => keep((r) => !like(this.value(r, c), v)),
      contains: (c: string, vs: unknown[]) => keep((r) => Array.isArray(r[c]) && vs.every((v) => (r[c] as unknown[]).includes(v))),
      gte: cmp((a, b) => a >= b),
      gt: cmp((a, b) => a > b),
      lte: cmp((a, b) => a <= b),
      lt: cmp((a, b) => a < b),
      or: () => q,
      order: (column: string, o?: { ascending?: boolean }) => (orders.push({ column, asc: o?.ascending !== false }), q),
      limit: (n: number) => ((limit = n), q),
      range: (a: number, b: number) => ((range = [a, b]), q),
      single: () => ((one = 'single'), q),
      maybeSingle: () => ((one = 'maybe'), q),
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => settle().then(ok, no),
    })
    return q
  }

  client(): SupabaseClient {
    return {
      from: (t: string) => this.from(t),
      rpc: async () => ({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: null } }), admin: { getUserById: async () => ({ data: { user: null }, error: null }) } },
    } as unknown as SupabaseClient
  }
}

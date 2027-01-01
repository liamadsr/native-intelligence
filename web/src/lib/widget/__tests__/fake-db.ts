/**
 * A small in-memory database behind the supabase-js calls src/lib/widget
 * makes, so its tests run the real filters: a fence that is missing lets a
 * row through here as it would there. Embedded records are kept on the row
 * (`workflow_state: { category }`) and filtered by their dotted path.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type Row = Record<string, unknown>
export interface FakeDb {
  tables: Record<string, Row[]>
  /** Tables whose next calls answer with an error. */
  broken: Set<string>
  client: SupabaseClient
}

const at = (row: Row, path: string): unknown => path.split('.').reduce<unknown>((v, key) => (v && typeof v === 'object' ? (v as Row)[key] : undefined), row) ?? null
const same = (a: unknown, b: unknown) => a === b || (a !== null && b !== null && String(a) === String(b))

function compare(a: unknown, b: unknown): number {
  const [x, y] = [a, b].map((v) => (typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : Number.isFinite(Date.parse(String(v))) ? Date.parse(String(v)) : String(v)))
  return x < y ? -1 : x > y ? 1 : 0
}

type Test = (row: Row) => boolean

function test(path: string, op: string, value: string): Test {
  const v = value === 'null' ? null : value === 'true' ? true : value === 'false' ? false : value
  return (row) => {
    const got = at(row, path)
    if (op === 'is') return got === v
    if (got === null) return false
    if (op === 'eq') return same(got, v)
    if (op === 'lt') return compare(got, v) < 0
    if (op === 'lte') return compare(got, v) <= 0
    if (op === 'gt') return compare(got, v) > 0
    throw new Error(`fake-db: ${op}`)
  }
}

/** Splits on the commas that aren't inside parentheses. */
function parts(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if (i === text.length || (text[i] === ',' && depth === 0)) {
      out.push(text.slice(from, i))
      from = i + 1
    }
  }
  return out
}

function either(text: string): Test {
  const tests = parts(text).map((part): Test => {
    const both = /^and\((.*)\)$/.exec(part)
    if (both) {
      const all = parts(both[1]).map((p) => either(p))
      return (row) => all.every((t) => t(row))
    }
    const [path, op, ...value] = part.split('.')
    return test(path, op, value.join('.'))
  })
  return (row) => tests.some((t) => t(row))
}

export function fakeDb(tables: Record<string, Row[]>): FakeDb {
  const db = { tables, broken: new Set<string>() } as FakeDb
  let ids = 0
  const from = (table: string) => {
    const rows = () => (db.tables[table] ??= [])
    const tests: Test[] = []
    const orders: Array<{ path: string; up: boolean; nullsFirst: boolean }> = []
    let limit = Infinity
    let one: 'single' | 'maybe' | null = null
    let counting = false
    let act: () => Row[] = () => rows().filter((row) => tests.every((t) => t(row)))
    const run = () => {
      if (db.broken.has(table)) return { data: null, count: null, error: { message: `${table} is down` } }
      const all = act()
      const sorted = [...all].sort((a, b) => {
        for (const o of orders) {
          const [x, y] = [at(a, o.path), at(b, o.path)]
          if (x === null || y === null) {
            if (x === y) continue
            return (x === null) === o.nullsFirst ? -1 : 1
          }
          const c = compare(x, y)
          if (c) return o.up ? c : -c
        }
        return 0
      })
      const data = sorted.slice(0, limit).map((row) => ({ ...row }))
      if (one) return data.length === 1 || one === 'maybe' ? { data: data[0] ?? null, error: null } : { data: null, error: { message: 'no rows' } }
      return { data, count: counting ? all.length : null, error: null }
    }
    const q = {
      select(_columns?: string, options?: { count?: string }) {
        if (options?.count) counting = true
        return q
      },
      eq: (path: string, value: unknown) => (tests.push((r) => at(r, path) !== null && same(at(r, path), value)), q),
      neq: (path: string, value: unknown) => (tests.push((r) => at(r, path) !== null && !same(at(r, path), value)), q),
      in: (path: string, values: unknown[]) => (tests.push((r) => values.some((v) => same(at(r, path), v))), q),
      is: (path: string, value: unknown) => (tests.push((r) => at(r, path) === value), q),
      lt: (path: string, value: string) => (tests.push(test(path, 'lt', value)), q),
      gt: (path: string, value: unknown) => (tests.push(test(path, 'gt', String(value))), q),
      not(path: string, op: string, value: unknown) {
        if (op === 'is') tests.push((r) => at(r, path) !== value)
        else tests.push((r) => at(r, path) !== null && !String(value).slice(1, -1).split(',').includes(String(at(r, path))))
        return q
      },
      or: (text: string) => (tests.push(either(text)), q),
      order: (path: string, o: { ascending?: boolean; nullsFirst?: boolean } = {}) => (orders.push({ path, up: o.ascending !== false, nullsFirst: o.nullsFirst ?? o.ascending === false }), q),
      limit: (n: number) => ((limit = n), q),
      single: () => ((one = 'single'), q),
      maybeSingle: () => ((one = 'maybe'), q),
      update(values: Row) {
        const find = act
        act = () => find().map((row) => Object.assign(row, values))
        return q
      },
      delete() {
        const find = act
        act = () => {
          const gone = new Set(find())
          db.tables[table] = rows().filter((row) => !gone.has(row))
          return [...gone]
        }
        return q
      },
      upsert(values: Row, { onConflict }: { onConflict: string }) {
        act = () => {
          const there = rows().find((row) => same(row[onConflict], values[onConflict]))
          if (there) return [Object.assign(there, values)]
          const row = { id: `row-${++ids}`, ...values }
          rows().push(row)
          return [row]
        }
        return q
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    }
    return q
  }
  db.client = { from } as unknown as SupabaseClient
  return db
}

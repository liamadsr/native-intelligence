/**
 * The booking engine on PGlite with a Supabase-shaped client over it, so the
 * code under test runs its real queries, functions and triggers. Runs where
 * PGlite resolves (PGLITE_MODULE, see lib/ai/jobs/__tests__/pglite-migrations.ts).
 */
import { runFile, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ENGINE, MIGRATION_761 } from './schema'

export async function openEngine(extra = ''): Promise<Db | null> {
  const spec = process.env.PGLITE_MODULE || '@electric-sql/pglite'
  try {
    const { PGlite } = (await import(/* @vite-ignore */ spec)) as { PGlite: new (o: unknown) => Db }
    const { btree_gist } = (await import(/* @vite-ignore */ spec.endsWith('index.js') ? spec.replace('index.js', 'contrib/btree_gist.js') : `${spec}/contrib/btree_gist`)) as { btree_gist: unknown }
    const db = new PGlite({ extensions: { btree_gist } })
    await db.exec('create extension if not exists btree_gist')
    await db.exec(ENGINE)
    if (extra) await db.exec(extra)
    await runFile(db, MIGRATION_761)
    await runFile(db, MIGRATION_761)
    return db
  } catch (err) {
    if (/Cannot find|Failed to load|Failed to resolve|ERR_MODULE/i.test(String(err))) return null
    throw err
  }
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error(`not a column: ${s}`)
  return `"${s}"`
}
const plain = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)

const OPS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', gt: '>', lte: '<=', gte: '>=', ilike: 'ilike' }
const unknownOp = (op: string): never => { throw new Error(`or: ${op} is not known here`) }

type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number }

/** What the code uses of supabase-js, as SQL. */
class Query implements PromiseLike<Result> {
  private verb = 'select'
  private columns = '*'
  private rows: Record<string, unknown>[] = []
  private conflict: { on: string; ignore: boolean } | null = null
  private wheres: string[] = []
  private params: unknown[] = []
  private tail = ''
  private one: 'single' | 'maybe' | null = null
  private counting = false
  private head = false
  private returning = false
  constructor(private db: Db, private table: string) {}
  private p(v: unknown) { this.params.push(plain(v)); return `$${this.params.length}` }
  select(columns = '*', o?: { count?: string; head?: boolean }) { this.columns = columns; this.returning = true; this.counting = !!o?.count; this.head = !!o?.head; return this }
  insert(rows: Record<string, unknown> | Record<string, unknown>[]) { this.verb = 'insert'; this.rows = [rows].flat(); this.returning = false; return this }
  upsert(rows: Record<string, unknown> | Record<string, unknown>[], o: { onConflict: string; ignoreDuplicates?: boolean }) { this.insert(rows); this.conflict = { on: o.onConflict, ignore: !!o.ignoreDuplicates }; return this }
  update(row: Record<string, unknown>) { this.verb = 'update'; this.rows = [row]; this.returning = false; return this }
  delete() { this.verb = 'delete'; this.returning = false; return this }
  private cmp(c: string, op: string, v: unknown) { this.wheres.push(`${ident(c)} ${op} ${this.p(v)}`); return this }
  eq(c: string, v: unknown) { return this.cmp(c, '=', v) }
  neq(c: string, v: unknown) { return this.cmp(c, '<>', v) }
  gt(c: string, v: unknown) { return this.cmp(c, '>', v) }
  gte(c: string, v: unknown) { return this.cmp(c, '>=', v) }
  lt(c: string, v: unknown) { return this.cmp(c, '<', v) }
  lte(c: string, v: unknown) { return this.cmp(c, '<=', v) }
  ilike(c: string, v: unknown) { return this.cmp(c, 'ilike', v) }
  /** `a.is.null,a.neq.x`, as far as the code uses it. */
  or(list: string) {
    this.wheres.push(`(${list.split(',').map((t) => { const [c, op, ...v] = t.split('.'); const val = v.join('.'); if (op === 'cs') return `${ident(c)} @> ${this.p(val)}::text[]`; if (op === 'is') return `${ident(c)} is ${val === 'null' ? 'null' : 'not null'}`; return `${ident(c)} ${OPS[op] ?? unknownOp(op)} ${this.p(val)}` }).join(' or ')})`)
    return this
  }
  is(c: string, v: null | boolean) { this.wheres.push(`${ident(c)} is ${v}`); return this }
  not(c: string, op: string, v: null) { if (op !== 'is') throw new Error('not: is only'); this.wheres.push(`${ident(c)} is not ${v}`); return this }
  in(c: string, vs: unknown[]) { this.wheres.push(vs.length ? `${ident(c)} in (${vs.map((v) => this.p(v)).join(',')})` : 'false'); return this }
  order(c: string, o?: { ascending?: boolean }) { this.tail = `${this.tail ? `${this.tail},` : ' order by'} ${ident(c)} ${o?.ascending === false ? 'desc' : 'asc'}`; return this }
  private max: number | null = null
  limit(n: number) { this.max = n; return this }
  single() { this.one = 'single'; return this }
  maybeSingle() { this.one = 'maybe'; return this }
  private async run(): Promise<Result> {
    const cols = this.columns === '*' ? '*' : this.columns.split(',').map((c) => ident(c.trim())).join(', ')
    let sql: string
    const t = `public.${ident(this.table)}`
    if (this.verb === 'insert') {
      const keys = [...new Set(this.rows.flatMap((r) => Object.keys(r)))]
      sql = `insert into ${t} (${keys.map(ident).join(',')}) values ${this.rows.map((r) => `(${keys.map((k) => (r[k] === undefined ? 'default' : this.p(r[k]))).join(',')})`).join(',')}`
      if (this.conflict) sql += ` on conflict (${this.conflict.on.split(',').map((c) => ident(c.trim())).join(',')}) ${this.conflict.ignore ? 'do nothing' : `do update set ${keys.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(',')}`}`
    } else {
      const sets = this.verb === 'update' ? Object.entries(this.rows[0]).filter(([, v]) => v !== undefined).map(([k, v]) => `${ident(k)} = ${this.p(v)}`).join(',') : ''
      const where = this.wheres.length ? ` where ${this.wheres.join(' and ')}` : ''
      sql = this.verb === 'select' ? `select ${this.head ? 'count(*)::int as n' : cols} from ${t}${where}${this.head ? '' : this.tail}${this.max === null || this.head ? '' : ` limit ${this.max}`}` : this.verb === 'update' ? `update ${t} set ${sets}${where}` : `delete from ${t}${where}`
    }
    if (this.verb !== 'select' && this.returning) sql += ` returning ${cols}`
    try {
      const { rows } = await this.db.query<Record<string, unknown>>(sql, this.params)
      if (this.head) return { data: null, error: null, count: rows[0].n as number }
      const data = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])))
      if (this.one) {
        if (data.length > 1 || (this.one === 'single' && !data.length)) return { data: null, error: { message: `${data.length} rows`, code: 'PGRST116' } }
        return { data: data[0] ?? null, error: null }
      }
      return { data: this.verb === 'select' || this.returning ? data : null, error: null, ...(this.counting ? { count: data.length } : {}) }
    } catch (err) {
      return { data: null, error: { message: err instanceof Error ? err.message : String(err), code: (err as { code?: string }).code } }
    }
  }
  then<A, B>(ok?: ((r: Result) => A | PromiseLike<A>) | null, no?: ((e: unknown) => B | PromiseLike<B>) | null) { return this.run().then(ok, no) }
}

/** A Supabase client over the engine: `from` and `rpc`, no more. */
export function clientOf(db: Db): SupabaseClient {
  return {
    from: (table: string) => new Query(db, table),
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      const keys = Object.keys(args)
      try {
        const { rows } = await db.query<{ r: unknown }>(`select public.${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => plain(args[k])))
        return { data: rows[0]?.r ?? null, error: null }
      } catch (err) {
        return { data: null, error: { message: err instanceof Error ? err.message : String(err), code: (err as { code?: string }).code } }
      }
    },
  } as unknown as SupabaseClient
}

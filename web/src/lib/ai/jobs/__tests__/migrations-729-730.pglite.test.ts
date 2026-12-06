/**
 * Migrations 729 (ai_job_setting) and 730 (the usage ledger's columns), RUN on
 * PGlite: a real Postgres 17 engine, in-process, no network. The text checks
 * of the same files are migration-729.test.ts and migration-730.test.ts.
 *
 * Each file is run as `psql -v ON_ERROR_STOP=1 -f` runs it (statement by
 * statement, pglite-migrations.ts runFile), twice, over stand-ins for what
 * they touch (Supabase's roles, auth.users and auth.uid(), 410's user_device,
 * 158's ai_usage_logs with its RLS, agent_run, and log_ai_usage /
 * log_ai_usage_once cut to their insert).
 *
 * What PGlite cannot prove: 730's CREATE INDEX CONCURRENTLY. PGlite is one
 * backend and cannot build an index concurrently: the statement fails there
 * ("tuple concurrently updated"), leaves an INVALID index it then cannot
 * drop (the pglite-limits test). runFile runs that one statement without
 * CONCURRENTLY, and the first test below says so. Locking
 * (lock_timeout, writes not blocked during the build) needs a real Postgres
 * with a second connection.
 *
 * PGlite is not a dependency of this repository: these run only where it
 * resolves (PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js
 * for a scratch install), and are skipped otherwise.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JOB_KEYS } from '../catalog'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db, type RunReport } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_729 = readFileSync(join(DIR, '729_ai_job_settings.sql'), 'utf8')
const SQL_730 = readFileSync(join(DIR, '730_ai_usage_job_columns.sql'), 'utf8')

// Made-up people and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const CAL = '0c000000-0000-4000-8000-00000000000c'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const ANA_PC = 'aa000000-0000-4000-8000-0000000000a2'
const BEN_MAC = 'bb000000-0000-4000-8000-0000000000b1'
const RUN_1 = 'dd000000-0000-4000-8000-0000000000d1'
const SESSION_1 = 'ee000000-0000-4000-8000-0000000000e1'

const [K1, K2] = JOB_KEYS

const PGlite = await loadPglite()

async function freshDb(): Promise<Db> {
  const db = new PGlite!()
  await db.exec(SUPABASE_BASE)
  await db.exec(USER_DEVICE)
  await db.exec(USAGE_BASE)
  await db.exec(`
    insert into auth.users values ('${ANA}'), ('${BEN}'), ('${CAL}');
    insert into public.user_device (user_id, id, name) values
      ('${ANA}', '${ANA_MAC}', 'Ana''s Mac'), ('${ANA}', '${ANA_PC}', 'Ana''s PC'), ('${BEN}', '${BEN_MAC}', 'Ben''s Mac');
  `)
  return db
}

describe.skipIf(!PGlite)('migrations 729 and 730 (run on PGlite)', () => {
  let db: Db
  const reports: Record<string, RunReport> = {}

  beforeAll(async () => {
    db = await freshDb()
    // A usage row from before 730, carrying ledger keys in its metadata.
    await db.exec(`
      insert into public.ai_usage_logs (user_id, provider, model, feature, metadata, created_at)
      values ('${ANA}', 'anthropic', 'm-before', 'ai_chat', '{"job_key": "${K1}", "engine": "ours"}', '2026-11-01T00:00:00Z');
    `)
    reports['729a'] = await runFile(db, SQL_729)
    reports['729b'] = await runFile(db, SQL_729)
    reports['730a'] = await runFile(db, SQL_730)
    reports['730b'] = await runFile(db, SQL_730)
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('both files run twice without an error; only 730’s CONCURRENTLY build ran without the word', () => {
    expect(reports['729a'].substituted).toEqual([])
    expect(reports['729b'].substituted).toEqual([])
    for (const run of ['730a', '730b']) {
      expect(reports[run].substituted).toHaveLength(1)
      expect(reports[run].substituted[0].ranInstead).toMatch(/^create index if not exists ai_usage_logs_user_created_job_idx\s+on public\.ai_usage_logs/)
    }
  })

  it('pglite-limits: why: PGlite cannot build CONCURRENTLY, leaves the INVALID index, cannot drop it, and IF NOT EXISTS then skips it (the header’s warning)', async () => {
    const other = new PGlite!()
    try {
      await other.exec('create table t (a int)')
      expect(await attempt(other, 'create index concurrently if not exists t_a on t (a)')).toMatch(/tuple concurrently updated/)
      expect(await attempt(other, 'drop index if exists t_a')).toMatch(/tuple concurrently updated/)
      expect(await attempt(other, 'create index if not exists t_a on t (a)')).toBeNull()
      expect((await other.query("select indisvalid from pg_index where indexrelid = 't_a'::regclass")).rows).toEqual([{ indisvalid: false }])
    } finally {
      await other.close()
    }
  })

  it('730 refuses to run in one transaction (psql --single-transaction / -1), as its header warns', async () => {
    const other = await freshDb()
    try {
      const err = await attempt(other, `begin; ${SQL_730.replace(/\bbegin;|\bcommit;/gi, '')}; commit;`)
      expect(err).toMatch(/CREATE INDEX CONCURRENTLY cannot run inside a transaction block/)
    } finally {
      await other.close()
    }
  }, 30_000)

  // ── 729 ────────────────────────────────────────────────────────────────

  describe('729: ai_job_setting', () => {
    const insert = (cols: Record<string, string | number | null>) => {
      const keys = Object.keys(cols)
      const vals = keys.map((k) => (cols[k] === null ? 'null' : typeof cols[k] === 'number' ? String(cols[k]) : `'${String(cols[k]).replace(/'/g, "''")}'`))
      return attempt(db, `insert into public.ai_job_setting (${keys.join(', ')}) values (${vals.join(', ')})`)
    }
    const clear = () => db.exec('delete from public.ai_job_setting')

    it('row-level security is on, with the one SELECT policy; authenticated may only select, anon nothing', async () => {
      const { rows } = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'public.ai_job_setting'::regclass")
      expect(rows).toEqual([{ relrowsecurity: true }])
      const { rows: policies } = await db.query<{ policyname: string; cmd: string; roles: string }>(
        "select policyname, cmd, roles::text from pg_policies where tablename = 'ai_job_setting'",
      )
      expect(policies).toEqual([{ policyname: 'ai_job_setting_select_own', cmd: 'SELECT', roles: '{authenticated}' }])
      const priv = async (role: string, p: string) =>
        (await db.query<{ ok: boolean }>(`select has_table_privilege('${role}', 'public.ai_job_setting', '${p}') as ok`)).rows[0].ok
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect(await priv('anon', p), `anon ${p}`).toBe(false)
        expect(await priv('authenticated', p), `authenticated ${p}`).toBe(p === 'SELECT')
        expect(await priv('service_role', p), `service_role ${p}`).toBe(true)
      }
    })

    it('the service role writes; a person reads only their own rows and cannot write', async () => {
      await clear()
      await asRole(db, 'service_role', null, async () => {
        expect(await insert({ user_id: ANA, job_key: K1 })).toBeNull()
        expect(await insert({ user_id: ANA, job_key: K2, engine: 'local', device_id: ANA_MAC, model: 'qwen3', effort: 'high' })).toBeNull()
        expect(await insert({ user_id: BEN, job_key: K1, engine: 'chatgpt_plan' })).toBeNull()
        expect(await attempt(db, `update public.ai_job_setting set model = 'opus' where user_id = '${ANA}' and job_key = '${K1}'`)).toBeNull()
      })
      const anaSees = await asRole(db, 'authenticated', ANA, async () =>
        (await db.query<{ user_id: string; job_key: string }>('select user_id, job_key from public.ai_job_setting order by job_key')).rows,
      )
      expect(anaSees.map((r) => r.user_id)).toEqual([ANA, ANA])
      expect(new Set(anaSees.map((r) => r.job_key))).toEqual(new Set([K1, K2]))
      await asRole(db, 'authenticated', ANA, async () => {
        expect(await insert({ user_id: ANA, job_key: 'own_write' })).toMatch(/permission denied for table ai_job_setting/)
        expect(await attempt(db, `update public.ai_job_setting set model = 'x' where user_id = '${ANA}'`)).toMatch(/permission denied/)
        expect(await attempt(db, `delete from public.ai_job_setting where user_id = '${ANA}'`)).toMatch(/permission denied/)
      })
      // Nobody signed in reads nothing (and anon has no grant at all).
      expect(await asRole(db, 'authenticated', null, async () => (await db.query('select * from public.ai_job_setting')).rows)).toEqual([])
      expect(await asRole(db, 'anon', null, () => attempt(db, 'select * from public.ai_job_setting'))).toMatch(/permission denied/)
      // The service role deletes.
      expect(await asRole(db, 'service_role', null, () => attempt(db, `delete from public.ai_job_setting where user_id = '${BEN}'`))).toBeNull()
    })

    it('every CHECK refuses what it should', async () => {
      await clear()
      const refused: [Record<string, string | number | null>, RegExp][] = [
        [{ job_key: 'Main' }, /ai_job_setting_job_key_check/],
        [{ job_key: 'a' }, /ai_job_setting_job_key_check/],
        [{ job_key: '1st_job' }, /ai_job_setting_job_key_check/],
        [{ job_key: 'has-dash' }, /ai_job_setting_job_key_check/],
        [{ job_key: `a${'b'.repeat(64)}` }, /ai_job_setting_job_key_check/],
        [{ job_key: 'ok_key\n' }, /ai_job_setting_job_key_check/],
        [{ engine: 'gpt' }, /ai_job_setting_engine_check/],
        [{ engine: 'OURS' }, /ai_job_setting_engine_check/],
        [{ engine: 'claude_code' }, /ai_job_setting_device_check/], // a computer engine without its computer
        [{ engine: 'codex' }, /ai_job_setting_device_check/],
        [{ engine: 'local' }, /ai_job_setting_device_check/],
        [{ engine: 'ours', device_id: ANA_MAC }, /ai_job_setting_device_check/], // a server engine naming one
        [{ model: '' }, /ai_job_setting_model_check/],
        [{ model: 'm'.repeat(201) }, /ai_job_setting_model_check/],
        [{ effort: 'High' }, /ai_job_setting_effort_check/],
        [{ effort: 'e'.repeat(41) }, /ai_job_setting_effort_check/],
        [{ if_unavailable: 'later' }, /ai_job_setting_if_unavailable_check/],
        [{ if_unavailable: 'wait' }, /ai_job_setting_wait_check/],
        [{ if_unavailable: 'wait', wait_minutes: 30 }, /ai_job_setting_wait_check/],
        [{ if_unavailable: 'wait', wait_then: 'skip' }, /ai_job_setting_wait_check/],
        [{ if_unavailable: 'fallback', wait_minutes: 30, wait_then: 'skip' }, /ai_job_setting_wait_check/],
        [{ wait_minutes: 30, wait_then: 'skip' }, /ai_job_setting_wait_check/],
        [{ if_unavailable: 'wait', wait_minutes: 0, wait_then: 'skip' }, /ai_job_setting_wait_minutes_check/],
        [{ if_unavailable: 'wait', wait_minutes: 10081, wait_then: 'skip' }, /ai_job_setting_wait_minutes_check/],
        [{ if_unavailable: 'wait', wait_minutes: 30, wait_then: 'wait' }, /ai_job_setting_wait_then_check/],
        [{ engine: null }, /null value in column "engine"/],
      ]
      const wrong: string[] = []
      for (const [cols, error] of refused) {
        const got = await insert({ user_id: ANA, job_key: K1, ...cols })
        if (!got || !error.test(got)) wrong.push(`${JSON.stringify(cols)}: ${got ?? 'ACCEPTED'}`)
      }
      expect(wrong).toEqual([])
      expect((await db.query('select * from public.ai_job_setting')).rows).toEqual([])
    })

    it('and takes every valid row', async () => {
      await clear()
      const valid: Record<string, string | number | null>[] = [
        { job_key: K1 },
        { job_key: K2, engine: 'chatgpt_plan', model: 'gpt-5.3', effort: 'x-high_2' },
        { job_key: 'ab', engine: 'claude_code', device_id: ANA_MAC, if_unavailable: 'wait', wait_minutes: 1, wait_then: 'fallback' },
        { job_key: `a${'b'.repeat(63)}`, engine: 'codex', device_id: ANA_PC, if_unavailable: 'wait', wait_minutes: 10080, wait_then: 'skip' },
        { job_key: 'job_fallback', engine: 'local', device_id: ANA_MAC, if_unavailable: 'fallback' },
        { job_key: 'job_skip', if_unavailable: 'skip', model: 'm'.repeat(200), effort: 'e'.repeat(40) },
      ]
      for (const cols of valid) expect(await insert({ user_id: ANA, ...cols }), JSON.stringify(cols)).toBeNull()
      for (const key of JOB_KEYS) expect(await insert({ user_id: BEN, job_key: key }), key).toBeNull()
      const { rows } = await db.query<{ engine: string; updated_at: Date }>(`select engine, updated_at from public.ai_job_setting where job_key = '${K1}' and user_id = '${ANA}'`)
      expect(rows[0].engine).toBe('ours') // the default
      expect(rows[0].updated_at).toBeInstanceOf(Date)
      // One row per person and job.
      expect(await insert({ user_id: ANA, job_key: K1 })).toMatch(/duplicate key value violates unique constraint "ai_job_setting_pkey"/)
    })

    it('the computer must be the person’s own, and removing it (or the person) takes the setting with it', async () => {
      await clear()
      expect(await insert({ user_id: ANA, job_key: K1, engine: 'local', device_id: BEN_MAC })).toMatch(/ai_job_setting_device_fkey/)
      expect(await insert({ user_id: ANA, job_key: K1, engine: 'local', device_id: '99999999-0000-4000-8000-000000000000' })).toMatch(/ai_job_setting_device_fkey/)
      expect(await insert({ user_id: ANA, job_key: K1, engine: 'local', device_id: ANA_PC })).toBeNull()
      expect(await insert({ user_id: ANA, job_key: K2, engine: 'claude_code', device_id: ANA_MAC })).toBeNull()
      expect(await insert({ user_id: ANA, job_key: 'kept_job' })).toBeNull()
      await db.exec(`delete from public.user_device where user_id = '${ANA}' and id = '${ANA_PC}'`)
      const keys = async (who: string) =>
        (await db.query<{ job_key: string }>(`select job_key from public.ai_job_setting where user_id = '${who}' order by job_key`)).rows.map((r) => r.job_key)
      expect(await keys(ANA)).toEqual([K2, 'kept_job'].sort())
      // The person removed: every row of theirs goes (auth.users cascade).
      await db.exec(`insert into auth.users values ('ff000000-0000-4000-8000-0000000000f1')`)
      expect(await insert({ user_id: 'ff000000-0000-4000-8000-0000000000f1', job_key: K1 })).toBeNull()
      await db.exec(`delete from auth.users where id = 'ff000000-0000-4000-8000-0000000000f1'`)
      expect(await keys('ff000000-0000-4000-8000-0000000000f1')).toEqual([])
      expect(await insert({ user_id: CAL, job_key: K1 })).toBeNull()
      expect(await insert({ user_id: 'ff000000-0000-4000-8000-0000000000f1', job_key: K1 })).toMatch(/ai_job_setting_user_id_fkey/)
    })
  })

  // ── 730 ────────────────────────────────────────────────────────────────

  describe('730: the ledger columns, trigger, functions and index', () => {
    const LEDGER = ['job_key', 'engine', 'place', 'device_id', 'payer', 'fell_back_from'] as const
    type Ledger = Record<(typeof LEDGER)[number], string | null>
    const ledgerOf = async (id: string): Promise<Ledger> =>
      (await db.query<Ledger>(`select ${LEDGER.join(', ')} from public.ai_usage_logs where id = $1`, [id])).rows[0]
    const NONE: Ledger = { job_key: null, engine: null, place: null, device_id: null, payer: null, fell_back_from: null }

    /** A usage row written as the code writes it: the service role calling log_ai_usage. */
    const logUsage = async (metadata: unknown, user = CAL): Promise<string> =>
      asRole(db, 'service_role', null, async () => {
        const { rows } = await db.query<{ log_id: string }>(
          `select log_id from public.log_ai_usage($1, 'anthropic', 'm1', 'f1', 10, 20, null, null, $2::jsonb, 0.01, 0)`,
          [user, metadata === undefined ? null : JSON.stringify(metadata)],
        )
        return rows[0].log_id
      })

    it('adds the six nullable columns and agent_run.job_key; the checks are NOT VALID; the row from before is untouched', async () => {
      const { rows } = await db.query<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
        `select column_name, data_type, is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'ai_usage_logs' and column_name = any($1) order by column_name`,
        [[...LEDGER]],
      )
      expect(rows.map((r) => [r.column_name, r.data_type, r.is_nullable, r.column_default])).toEqual(
        [...LEDGER].sort().map((c) => [c, c === 'device_id' ? 'uuid' : 'text', 'YES', null]),
      )
      const { rows: checks } = await db.query<{ conname: string; convalidated: boolean }>(
        `select conname, convalidated from pg_constraint where contype = 'c' and conrelid in ('public.ai_usage_logs'::regclass, 'public.agent_run'::regclass) order by conname`,
      )
      expect(checks).toEqual(
        ['agent_run_job_key_check', ...['engine', 'fell_back_from', 'job_key', 'payer', 'place'].map((c) => `ai_usage_logs_${c}_check`)].map((conname) => ({ conname, convalidated: false })),
      )
      const before = await db.query<Ledger & { model: string }>(`select model, ${LEDGER.join(', ')} from public.ai_usage_logs where model = 'm-before'`)
      expect(before.rows).toEqual([{ model: 'm-before', ...NONE }])
      expect((await db.query(`select job_key from public.agent_run`)).rows).toEqual([])
      expect(await attempt(db, `insert into public.agent_run (job_key) values ('${K1}'), (null)`)).toBeNull()
      expect(await attempt(db, `insert into public.agent_run (job_key) values ('Bad Key')`)).toMatch(/agent_run_job_key_check/)
    })

    it('the index is valid, on (user_id, created_at desc) carrying the grouped columns', async () => {
      const { rows } = await db.query<{ indisvalid: boolean; def: string }>(
        `select i.indisvalid, pg_get_indexdef(i.indexrelid) as def from pg_index i where i.indexrelid = 'public.ai_usage_logs_user_created_job_idx'::regclass`,
      )
      expect(rows).toEqual([
        {
          indisvalid: true,
          def: 'CREATE INDEX ai_usage_logs_user_created_job_idx ON public.ai_usage_logs USING btree (user_id, created_at DESC) INCLUDE (job_key, feature, provider, model, estimated_cost_usd)',
        },
      ])
    })

    it('the trigger copies every valid metadata value, through log_ai_usage and log_ai_usage_once', async () => {
      const full = { job_key: K1, engine: 'claude_code', place: 'device', device_id: ANA_MAC.toUpperCase(), payer: 'own_agent', fell_back_from: 'codex' }
      expect(await ledgerOf(await logUsage(full))).toEqual({ ...full, device_id: ANA_MAC })
      const once = await asRole(db, 'service_role', null, async () =>
        (await db.query<{ log_id: string; duplicate: boolean }>(
          `select * from public.log_ai_usage_once('turn-1', $1, 'openai', 'm2', 'ai_chat', 1, 1, null, null, $2::jsonb, 0.02, 0)`,
          [CAL, JSON.stringify({ job_key: K2, engine: 'ours', place: 'server', payer: 'credits', total_cost_usd: 0.02 })],
        )).rows[0],
      )
      expect(once.duplicate).toBe(false)
      expect(await ledgerOf(once.log_id)).toEqual({ ...NONE, job_key: K2, engine: 'ours', place: 'server', payer: 'credits' })
      // Each list, value by value.
      for (const engine of ['ours', 'chatgpt_plan', 'claude_code', 'codex', 'local']) {
        expect((await ledgerOf(await logUsage({ engine, fell_back_from: engine }))).engine).toBe(engine)
        expect((await ledgerOf(await logUsage({ fell_back_from: engine }))).fell_back_from).toBe(engine)
      }
      for (const place of ['server', 'sandbox', 'device']) expect((await ledgerOf(await logUsage({ place }))).place).toBe(place)
      for (const payer of ['credits', 'own_key', 'chatgpt_plan', 'own_agent', 'local']) expect((await ledgerOf(await logUsage({ payer }))).payer).toBe(payer)
    })

    it('a bad value is dropped, never refused: the insert always lands', async () => {
      const huge = 'x'.repeat(1_000_000)
      const bad: unknown[] = [
        undefined, // null metadata
        null, // JSON null
        [],
        'a string',
        42,
        { job_key: 'Bad Key', engine: 'gpt', place: 'moon', device_id: 'not-a-uuid', payer: 'stripe', fell_back_from: 'nobody' },
        { job_key: 42, engine: true, place: { a: 1 }, device_id: 12345, payer: [1], fell_back_from: null },
        { job_key: `${K1}\n`, engine: 'ours\n', device_id: `${ANA_MAC}\n` },
        { job_key: 'a', device_id: `{${ANA_MAC}}` },
        { job_key: `a${'b'.repeat(64)}`, device_id: ANA_MAC.replace(/-/g, '') },
        { job_key: huge, engine: huge, place: huge, device_id: huge, payer: huge, fell_back_from: huge },
        { device_id: 'gggggggg-0000-4000-8000-000000000000' },
        { device_id: ' ' + ANA_MAC },
      ]
      for (const metadata of bad) {
        const id = await logUsage(metadata)
        expect(await ledgerOf(id), JSON.stringify(metadata)?.slice(0, 120)).toEqual(NONE)
      }
      // The metadata itself is kept as written.
      const id = await logUsage({ job_key: 'Bad Key', note: 'kept' })
      expect((await db.query<{ metadata: unknown }>(`select metadata from public.ai_usage_logs where id = $1`, [id])).rows[0].metadata).toEqual({ job_key: 'Bad Key', note: 'kept' })
      // Valid and invalid side by side: each key on its own.
      expect(await ledgerOf(await logUsage({ job_key: K1, engine: 'gpt', place: 'server', device_id: 'nope' }))).toEqual({ ...NONE, job_key: K1, place: 'server' })
    })

    it('a value the insert set itself is kept (the trigger fills only nulls); a bad one set by name is refused by its check', async () => {
      const keep = async (sql: string) =>
        asRole(db, 'service_role', null, async () => (await db.query<{ id: string }>(sql)).rows[0].id)
      const id = await keep(
        `insert into public.ai_usage_logs (user_id, provider, model, feature, job_key, engine, metadata)
         values ('${CAL}', 'p', 'm', 'f', '${K2}', 'local', '{"job_key": "${K1}", "engine": "ours", "payer": "local"}') returning id`,
      )
      expect(await ledgerOf(id)).toEqual({ ...NONE, job_key: K2, engine: 'local', payer: 'local' })
      // Only by name: no writer in the code does this (they all write metadata).
      expect(
        await asRole(db, 'service_role', null, () =>
          attempt(db, `insert into public.ai_usage_logs (user_id, provider, model, feature, engine) values ('${CAL}', 'p', 'm', 'f', 'gpt')`),
        ),
      ).toMatch(/ai_usage_logs_engine_check/)
    })

    describe('the read functions', () => {
      const SINCE = '2026-12-01T00:00:00Z'
      const row = (user: string, at: string, cost: string, provider: string, model: string, feature: string, metadata: Record<string, string>) =>
        `('${user}', '${provider}', '${model}', '${feature}', ${cost}, '${JSON.stringify(metadata)}'::jsonb, '${at}')`

      beforeAll(async () => {
        await db.exec(`delete from public.ai_usage_logs where user_id in ('${ANA}', '${BEN}')`)
        await db.exec(`
          insert into public.ai_usage_logs (user_id, provider, model, feature, estimated_cost_usd, metadata, created_at) values
          ${row(ANA, '2026-11-30T23:59:59Z', '9.99', 'anthropic', 'm1', 'f1', { job_key: K1 })},
          ${row(ANA, '2026-12-02T10:05:00Z', '0.10', 'anthropic', 'm1', 'f1', { job_key: K1, agent_run_id: RUN_1 })},
          ${row(ANA, '2026-12-02T10:20:00Z', '0.05', 'anthropic', 'm1', 'f1', { job_key: K1, agent_run_id: RUN_1 })},
          ${row(ANA, '2026-12-02T10:40:00Z', '0.01', 'anthropic', 'm1', 'f1', { job_key: K1 })},
          ${row(ANA, '2026-12-02T10:50:00Z', '0.02', 'anthropic', 'm1', 'f1', { job_key: K1 })},
          ${row(ANA, '2026-12-02T11:10:00Z', '0.03', 'anthropic', 'm1', 'f1', { job_key: K1 })},
          ${row(ANA, '2026-12-03T09:00:00Z', '0.50', 'openai', 'm2', 'ai_chat', {})},
          ${row(ANA, '2026-12-03T09:30:00Z', '0.25', 'openai', 'm2', 'ai_chat', { local_agent_session_id: SESSION_1, engine: 'claude_code', place: 'device', payer: 'own_agent' })},
          ${row(ANA, '2026-12-03T12:00:00Z', '0', 'openai', 'm2', 'f2', { job_key: K2 })},
          ${row(BEN, '2026-12-02T10:00:00Z', '7.00', 'anthropic', 'm1', 'f1', { job_key: K1 })};
        `)
        // 1,100 calls in 1,100 hours, for the limit's bounds.
        await db.exec(`
          insert into public.ai_usage_logs (user_id, provider, model, feature, estimated_cost_usd, created_at)
          select '${CAL}', 'p', 'm', 'bulk', 0.001, timestamptz '2026-12-01T00:00:00Z' - make_interval(hours => g)
            from generate_series(1, 1100) g;
        `)
      })

      const asService = <T,>(sql: string, params: unknown[]) => asRole(db, 'service_role', null, async () => (await db.query<T>(sql, params)).rows)

      it('ai_usage_cost_by_job: one row per job, feature, provider and model since the date, rows with no job apart', async () => {
        const rows = await asService<{ job_key: string | null; feature: string; provider: string; model: string; calls: number; cost_usd: string }>(
          'select job_key, feature, provider, model, calls::int as calls, cost_usd::text as cost_usd from public.ai_usage_cost_by_job($1, $2) order by feature',
          [ANA, SINCE],
        )
        expect(rows).toEqual([
          { job_key: null, feature: 'ai_chat', provider: 'openai', model: 'm2', calls: 2, cost_usd: '0.75' },
          { job_key: K1, feature: 'f1', provider: 'anthropic', model: 'm1', calls: 5, cost_usd: '0.21' },
          { job_key: K2, feature: 'f2', provider: 'openai', model: 'm2', calls: 1, cost_usd: '0' },
        ])
        expect(await asService('select * from public.ai_usage_cost_by_job($1, $2)', [ANA, '2027-01-01T00:00:00Z'])).toEqual([])
      })

      it('ai_usage_activity: one row per run, else per job, model and hour; newest first; the ledger columns carried', async () => {
        const rows = await asService<Record<string, unknown>>(
          `select job_key, feature, engine, place, payer, run_id, hour, calls::int as calls, cost_usd::text as cost_usd, started_at, ended_at
             from public.ai_usage_activity($1, $2)`,
          [ANA, SINCE],
        )
        const t = (s: string) => new Date(s)
        const base = { engine: null, place: null, payer: null }
        expect(rows).toEqual([
          { ...base, job_key: K2, feature: 'f2', run_id: null, hour: t('2026-12-03T12:00:00Z'), calls: 1, cost_usd: '0', started_at: t('2026-12-03T12:00:00Z'), ended_at: t('2026-12-03T12:00:00Z') },
          { job_key: null, feature: 'ai_chat', engine: 'claude_code', place: 'device', payer: 'own_agent', run_id: `local_agent_session:${SESSION_1}`, hour: null, calls: 1, cost_usd: '0.25', started_at: t('2026-12-03T09:30:00Z'), ended_at: t('2026-12-03T09:30:00Z') },
          { ...base, job_key: null, feature: 'ai_chat', run_id: null, hour: t('2026-12-03T09:00:00Z'), calls: 1, cost_usd: '0.50', started_at: t('2026-12-03T09:00:00Z'), ended_at: t('2026-12-03T09:00:00Z') },
          { ...base, job_key: K1, feature: 'f1', run_id: null, hour: t('2026-12-02T11:00:00Z'), calls: 1, cost_usd: '0.03', started_at: t('2026-12-02T11:10:00Z'), ended_at: t('2026-12-02T11:10:00Z') },
          { ...base, job_key: K1, feature: 'f1', run_id: null, hour: t('2026-12-02T10:00:00Z'), calls: 2, cost_usd: '0.03', started_at: t('2026-12-02T10:40:00Z'), ended_at: t('2026-12-02T10:50:00Z') },
          { ...base, job_key: K1, feature: 'f1', run_id: `agent_run:${RUN_1}`, hour: null, calls: 2, cost_usd: '0.15', started_at: t('2026-12-02T10:05:00Z'), ended_at: t('2026-12-02T10:20:00Z') },
        ])
        const limited = await asService<{ cost_usd: string }>('select cost_usd::text as cost_usd from public.ai_usage_activity($1, $2, 2)', [ANA, SINCE])
        expect(limited).toEqual([{ cost_usd: '0' }, { cost_usd: '0.25' }])
      })

      it('ai_usage_activity: the limit is held between 1 and 1,000, 300 when null or left out', async () => {
        const count = async (limit: string) =>
          (await asService<{ n: number }>(`select count(*)::int as n from public.ai_usage_activity($1, $2${limit})`, [CAL, '2026-01-01T00:00:00Z']))[0].n
        expect(await count('')).toBe(300)
        expect(await count(', null')).toBe(300)
        expect(await count(', 0')).toBe(1)
        expect(await count(', -5')).toBe(1)
        expect(await count(', 5000')).toBe(1000)
        expect(await count(', 1000')).toBe(1000)
      })

      it('anon and authenticated cannot execute either function; the service role can', async () => {
        for (const role of ['anon', 'authenticated'] as const) {
          for (const call of ['ai_usage_cost_by_job($1, $2)', 'ai_usage_activity($1, $2)']) {
            const err = await asRole(db, role, ANA, () => attempt(db, `select * from public.${call}`, [ANA, SINCE]))
            expect(err, `${role} ${call}`).toMatch(/permission denied for function ai_usage_/)
          }
        }
        const { rows } = await db.query<{ role: string; cost: boolean; activity: boolean }>(
          `select r as role, has_function_privilege(r, 'public.ai_usage_cost_by_job(uuid, timestamptz)', 'execute') as cost,
                  has_function_privilege(r, 'public.ai_usage_activity(uuid, timestamptz, integer)', 'execute') as activity
             from unnest(array['anon', 'authenticated', 'service_role']) r`,
        )
        expect(rows).toEqual([
          { role: 'anon', cost: false, activity: false },
          { role: 'authenticated', cost: false, activity: false },
          { role: 'service_role', cost: true, activity: true },
        ])
      })

      it('another person’s id: the service role gets that person’s rows (the function trusts its caller, the route keyed on the verified user); were a person ever granted it, RLS would give them nothing', async () => {
        const ben = await asService<{ calls: number; cost_usd: string }>('select calls::int as calls, cost_usd::text as cost_usd from public.ai_usage_cost_by_job($1, $2)', [BEN, SINCE])
        expect(ben).toEqual([{ calls: 1, cost_usd: '7.00' }])
        // Security invoker: a grant to authenticated (which the file does not
        // make) would still read through ai_usage_logs' owner policy.
        await db.exec('begin')
        try {
          await db.exec('grant execute on function public.ai_usage_cost_by_job(uuid, timestamptz) to authenticated')
          const asAna = (who: string) =>
            asRole(db, 'authenticated', ANA, async () => (await db.query<{ calls: number }>('select calls::int as calls from public.ai_usage_cost_by_job($1, $2)', [who, SINCE])).rows)
          expect(await asAna(BEN)).toEqual([])
          expect((await asAna(ANA)).reduce((n, r) => n + r.calls, 0)).toBe(8)
        } finally {
          await db.exec('rollback')
        }
      })
    })
  })
})

describe.skipIf(!PGlite)('730 before 729, and 730 without 729 (run on PGlite)', () => {
  it('either order applies, twice each; 730 needs nothing of 729', async () => {
    const db = await freshDb()
    try {
      const first = await runFile(db, SQL_730)
      expect(first.substituted).toHaveLength(1) // the CONCURRENTLY build, as above
      expect((await db.query<{ n: number }>(`select count(*)::int as n from pg_index where not indisvalid`)).rows).toEqual([{ n: 0 }])
      // 730 alone: the ledger works with no ai_job_setting at all.
      expect((await db.query(`select to_regclass('public.ai_job_setting') as t`)).rows).toEqual([{ t: null }])
      const { rows } = await db.query<{ job_key: string }>(
        `insert into public.ai_usage_logs (user_id, provider, model, feature, metadata) values ('${ANA}', 'p', 'm', 'f', '{"job_key": "${K1}"}') returning job_key`,
      )
      expect(rows).toEqual([{ job_key: K1 }])
      await runFile(db, SQL_730)
      await runFile(db, SQL_729)
      await runFile(db, SQL_729)
      expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine, device_id) values ('${ANA}', '${K1}', 'local', '${ANA_MAC}')`)).toBeNull()
      const { rows: objects } = await db.query<{ n: number }>(
        `select count(*)::int as n from pg_class where relname in ('ai_job_setting', 'ai_usage_logs_user_created_job_idx')`,
      )
      expect(objects).toEqual([{ n: 2 }])
    } finally {
      await db.close()
    }
  }, 30_000)
})

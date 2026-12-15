/**
 * Migration 737 (GitHub Copilot, engine 'copilot', in every list of engines),
 * RUN on PGlite after 729, 730 and 732, twice, and its rules asserted. Plus
 * text checks that run everywhere: its lists are the code's.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js),
 * and are skipped otherwise (pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COMPUTER_ENGINES, JOB_ENGINES } from '../catalog'
import { asRole, attempt, loadPglite, runFile, splitStatements, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SQL_737 = read('737_copilot_engine.sql')
const FLAT = SQL_737.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const list = (xs: readonly string[]) => xs.map((s) => `'${s}'`).join(', ')
/** As the DO block spells its lists: each quote doubled inside the string literal. */
const quotedList = (xs: readonly string[]) => xs.map((s) => `''${s}''`).join(', ')

// Made-up people and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const S1 = 'c1000000-0000-4000-8000-0000000000c1'
const S2 = 'c2000000-0000-4000-8000-0000000000c2'

describe('migration 737 (text checks)', () => {
  it('is the only 737, changes no rows, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 737)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|update public\.|insert into/i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema';")
  })

  it('its lists are the code’s, with copilot', () => {
    expect(JOB_ENGINES).toContain('copilot')
    expect(COMPUTER_ENGINES).toContain('copilot')
    expect(FLAT).toContain(`engines constant text := '${quotedList(JOB_ENGINES)}'`)
    expect(FLAT).toContain(`(engine in (${quotedList(COMPUTER_ENGINES)})) = (device_id is not null)`)
    // The trigger's two lists (engine, fell_back_from).
    expect(FLAT.split(`if v in (${list(JOB_ENGINES)})`).length - 1).toBe(2)
  })

  it('adds every check NOT VALID inside the transaction, and validates only the ones that were valid, after it', () => {
    const statements = splitStatements(SQL_737).map((s) => s.replace(/\s+/g, ' '))
    const commit = statements.indexOf('commit')
    expect(commit).toBeGreaterThan(0)
    expect(FLAT).toContain("execute format('alter table %s add constraint %I check (%s) not valid', t.tbl, t.conname, t.def)")
    const validates = statements.filter((s) => /validate constraint/.test(s))
    expect(validates).toEqual([
      'alter table public.ai_job_setting validate constraint ai_job_setting_engine_check',
      'alter table public.ai_job_setting validate constraint ai_job_setting_device_check',
      'alter table public.ai_job_wait validate constraint ai_job_wait_engine_check',
    ])
    for (const v of validates) expect(statements.indexOf(v)).toBeGreaterThan(commit)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 737 on PGlite (after 729, 730 and 732; applied twice)', () => {
  let db: Db

  const constraint = async (name: string) =>
    (await db.query<{ def: string; valid: boolean }>(`select pg_get_constraintdef(oid) as def, convalidated as valid from pg_constraint where conname = $1`, [name])).rows

  const ledger = async (metadata: unknown) =>
    asRole(db, 'service_role', null, async () => {
      const id = (await db.query<{ log_id: string }>(`select * from public.log_ai_usage($1, 'local', 'm1', 'ai_chat', 1, 1, null, null, $2::jsonb, 0, 0)`, [ANA, JSON.stringify(metadata)])).rows[0].log_id
      return (await db.query<{ engine: string | null; fell_back_from: string | null }>(`select engine, fell_back_from from public.ai_usage_logs where id = $1`, [id])).rows[0]
    })

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(USER_DEVICE)
    await db.exec(USAGE_BASE)
    await db.exec(`
      insert into auth.users values ('${ANA}');
      insert into public.user_device (user_id, id, name) values ('${ANA}', '${ANA_MAC}', 'Ana''s Studio');
    `)
    await runFile(db, read('729_ai_job_settings.sql'))
    await runFile(db, read('730_ai_usage_job_columns.sql'))
    await runFile(db, read('732_ai_job_wait.sql'))
  })

  afterAll(async () => {
    await db?.close()
  })

  it('before it, every list refuses copilot (or drops it, the trigger)', async () => {
    expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine, device_id) values ('${ANA}', 'dreamer', 'copilot', '${ANA_MAC}')`)).toMatch(/ai_job_setting_(engine|device)_check/)
    expect(await attempt(db, `insert into public.agent_run (fell_back_from) values ('copilot')`)).toMatch(/agent_run_fell_back_from_check/)
    expect(await ledger({ engine: 'copilot', fell_back_from: 'copilot' })).toEqual({ engine: null, fell_back_from: null })
    // A row from before, which stays valid after.
    expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine, device_id) values ('${ANA}', 'helpers', 'codex', '${ANA_MAC}')`)).toBeNull()
  })

  it('runs twice', async () => {
    await runFile(db, SQL_737)
    await runFile(db, SQL_737)
  })

  it('every list takes copilot, keeps the others, and still refuses what it refused', async () => {
    expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine, device_id) values ('${ANA}', 'dreamer', 'copilot', '${ANA_MAC}')`)).toBeNull()
    // A computer engine names its computer.
    expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine) values ('${ANA}', 'main_scheduled', 'copilot')`)).toMatch(/ai_job_setting_device_check/)
    expect(await attempt(db, `insert into public.ai_job_setting (user_id, job_key, engine) values ('${ANA}', 'main_scheduled', 'github')`)).toMatch(/ai_job_setting_engine_check/)
    for (const engine of JOB_ENGINES) {
      expect(await attempt(db, `insert into public.agent_run (fell_back_from) values ('${engine}')`), engine).toBeNull()
      expect(await ledger({ engine, fell_back_from: engine }), engine).toEqual({ engine, fell_back_from: engine })
    }
    expect(await attempt(db, `insert into public.agent_run (fell_back_from) values ('github')`)).toMatch(/agent_run_fell_back_from_check/)
    expect(await ledger({ engine: 'github', fell_back_from: 'github' })).toEqual({ engine: null, fell_back_from: null })
    const wait = (subject: string, engine: string) =>
      `insert into public.ai_job_wait (user_id, job_key, device_id, subject_kind, subject_id, then_action, expires_at, engine)
       values ('${ANA}', 'dreamer', '${ANA_MAC}', 'agent_run', '${subject}', 'fallback', now() + interval '1 hour', '${engine}')`
    expect(await attempt(db, wait(S1, 'copilot'))).toBeNull()
    expect(await attempt(db, wait(S2, 'github'))).toMatch(/ai_job_wait_engine_check/)
    // Direct writes to the ledger's columns, past the trigger.
    expect(await attempt(db, `insert into public.ai_usage_logs (user_id, provider, model, feature, engine, fell_back_from) values ('${ANA}', 'p', 'm', 'f', 'copilot', 'copilot')`)).toBeNull()
    expect(await attempt(db, `insert into public.ai_usage_logs (user_id, provider, model, feature, engine) values ('${ANA}', 'p', 'm', 'f', 'github')`)).toMatch(/ai_usage_logs_engine_check/)
  })

  it('each check keeps its name and the validity it had: setting and wait validated, the ledger and agent_run not', async () => {
    for (const [name, valid] of [
      ['ai_job_setting_engine_check', true],
      ['ai_job_setting_device_check', true],
      ['ai_job_wait_engine_check', true],
      ['ai_usage_logs_engine_check', false],
      ['ai_usage_logs_fell_back_from_check', false],
      ['agent_run_fell_back_from_check', false],
    ] as const) {
      const rows = await constraint(name)
      expect(rows, name).toHaveLength(1)
      expect(rows[0].def, name).toContain("'copilot'")
      expect(rows[0].valid, name).toBe(valid)
    }
  })
})

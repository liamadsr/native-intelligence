/**
 * Migration 731 (user_device.local_models, local_model_request,
 * ai_usage_own_key_fallbacks), RUN on PGlite after 730, twice, and its table
 * rules asserted. Plus text checks that run everywhere.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js),
 * and are skipped otherwise (pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LOCAL_MODEL_REQUEST_STATUSES } from '@/lib/local-agent/local-models'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_730 = readFileSync(join(DIR, '730_ai_usage_job_columns.sql'), 'utf8')
const SQL_731 = readFileSync(join(DIR, '731_local_models_and_engines.sql'), 'utf8')
const FLAT = SQL_731.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'

describe('migration 731 (text checks)', () => {
  it('is the only 731, additive, in its own transaction, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 731)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|update public\.|alter column/i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  })

  it('its statuses are the code’s', () => {
    expect(FLAT).toContain(`status in (${LOCAL_MODEL_REQUEST_STATUSES.map((s) => `'${s}'`).join(', ')})`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 731 on PGlite (after 730, applied twice)', () => {
  let db: Db

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(USER_DEVICE)
    await db.exec(USAGE_BASE)
    await db.exec(`
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.user_device (user_id, id, name) values ('${ANA}', '${ANA_MAC}', 'Ana''s computer'), ('${BEN}', '${BEN_PC}', 'Ben''s PC');
    `)
    await runFile(db, SQL_730)
    await runFile(db, SQL_731)
    // Twice: every statement guarded.
    await runFile(db, SQL_731)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('local_models holds an object, or nothing', async () => {
    expect(await attempt(db, `update public.user_device set local_models = '{"servers":[]}' where id = '${ANA_MAC}'`)).toBeNull()
    expect(await attempt(db, `update public.user_device set local_models = null where id = '${ANA_MAC}'`)).toBeNull()
    expect(await attempt(db, `update public.user_device set local_models = '[1]' where id = '${ANA_MAC}'`)).toMatch(/user_device_local_models_check/)
    const big = JSON.stringify({ servers: [{ models: Array.from({ length: 4000 }, (_, i) => `model-number-${i}`) }] })
    expect(await attempt(db, `update public.user_device set local_models = $1::jsonb where id = '${ANA_MAC}'`, [big])).toMatch(/user_device_local_models_check/)
  })

  it('a request names one of the person’s own computers, a known status, and sane lengths', async () => {
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server, model) values ('${ANA}', '${ANA_MAC}', 'http://192.168.1.20:11434', 'qwen3:32b')`)).toBeNull()
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server) values ('${ANA}', '${ANA_MAC}', 'relay')`)).toBeNull()
    // Another person's computer.
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server) values ('${ANA}', '${BEN_PC}', 'relay')`)).toMatch(/local_model_request_device_fkey/)
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server, status) values ('${ANA}', '${ANA_MAC}', 'relay', 'done')`)).toMatch(/check/)
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server) values ('${ANA}', '${ANA_MAC}', '')`)).toMatch(/check/)
    expect(await attempt(db, `insert into public.local_model_request (user_id, device_id, server, message) values ('${ANA}', '${ANA_MAC}', 'relay', repeat('x', 501))`)).toMatch(/check/)
  })

  it('the person reads only their own requests and writes none; the service role writes', async () => {
    await db.exec(`insert into public.local_model_request (user_id, device_id, server) values ('${BEN}', '${BEN_PC}', 'ollama')`)
    const mine = await asRole(db, 'authenticated', ANA, () => db.query<{ user_id: string }>('select user_id from public.local_model_request'))
    expect(mine.rows.length).toBeGreaterThan(0)
    expect(mine.rows.every((r) => r.user_id === ANA)).toBe(true)
    const write = await asRole(db, 'authenticated', ANA, () =>
      attempt(db, `insert into public.local_model_request (user_id, device_id, server) values ('${ANA}', '${ANA_MAC}', 'relay')`),
    )
    expect(write).toMatch(/permission denied/)
    const upd = await asRole(db, 'authenticated', ANA, () => attempt(db, `update public.local_model_request set status = 'confirmed'`))
    expect(upd).toMatch(/permission denied/)
    expect(await asRole(db, 'anon', null, () => attempt(db, 'select 1 from public.local_model_request'))).toMatch(/permission denied/)
    const svc = await asRole(db, 'service_role', null, () =>
      attempt(db, `update public.local_model_request set status = 'confirmed', answered_at = now() where user_id = '${ANA}' and server = 'relay'`),
    )
    expect(svc).toBeNull()
  })

  it('a removed computer takes its requests with it', async () => {
    await db.exec(`delete from public.user_device where id = '${BEN_PC}'`)
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.local_model_request where user_id = '${BEN}'`)
    expect(left.rows[0].n).toBe(0)
  })

  it('own-key fallbacks: per vendor, only for the service role', async () => {
    await db.exec(`
      select public.log_ai_usage('${ANA}', 'gateway', 'anthropic/claude-haiku-5.5', 'chat', 10, 10, null, null, '{"payer":"own_key"}'::jsonb, 0);
      select public.log_ai_usage('${ANA}', 'gateway', 'gateway/anthropic/claude-sonnet-5', 'chat', 10, 10, null, null, '{"payer":"credits"}'::jsonb, 0.25);
      select public.log_ai_usage('${ANA}', 'gateway', 'openai/gpt-6.1', 'chat', 10, 10, null, null, '{"payer":"credits"}'::jsonb, 1);
    `)
    const out = await asRole(db, 'service_role', null, () =>
      db.query<{ vendor: string; own_key_calls: number; credit_calls: number; credit_cost_usd: string }>(
        `select vendor, own_key_calls::int, credit_calls::int, credit_cost_usd::text from public.ai_usage_own_key_fallbacks(now() - interval '7 days', array['anthropic'])`,
      ),
    )
    expect(out.rows).toEqual([{ vendor: 'anthropic', own_key_calls: 1, credit_calls: 1, credit_cost_usd: '0.25' }])
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select * from public.ai_usage_own_key_fallbacks(now(), array['anthropic'])`))).toMatch(/permission denied/)
  })
})

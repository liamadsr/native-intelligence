/**
 * Migration 733 (local_model_call, agent_run.local_model_device_id), RUN on
 * PGlite twice, and its table rules asserted. Plus text checks that run
 * everywhere.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js),
 * and are skipped otherwise (pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_LOCAL_REPLY_BYTES, MAX_LOCAL_REQUEST_BYTES } from '@/lib/local-agent/local-model-wire'
import { LOCAL_CALL_TABLE } from '@/lib/local-agent/local-model-calls'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_733 = readFileSync(join(DIR, '733_local_model_calls.sql'), 'utf8')
const FLAT = SQL_733.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'

const insertCall = (user: string, device: string, extra: Record<string, string> = {}) => {
  const cols: Record<string, string> = {
    user_id: `'${user}'`,
    device_id: `'${device}'`,
    job_key: `'dreamer'`,
    subject_kind: `'utility'`,
    request: `'{"messages":[]}'::jsonb`,
    expires_at: `now() + interval '6 minutes'`,
    ...extra,
  }
  return `insert into public.local_model_call (${Object.keys(cols).join(', ')}) values (${Object.values(cols).join(', ')})`
}

describe('migration 733 (text checks)', () => {
  it('is the only 733, additive, in its own transaction, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 733)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|update public\.|alter column/i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  })

  it('its size caps and table name are the code’s', () => {
    expect(LOCAL_CALL_TABLE).toBe('local_model_call')
    expect(FLAT).toContain(`pg_column_size(request) <= ${MAX_LOCAL_REQUEST_BYTES}`)
    expect(FLAT).toContain(`pg_column_size(reply) <= ${MAX_LOCAL_REPLY_BYTES}`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 733 on PGlite (applied twice)', () => {
  let db: Db

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(USER_DEVICE)
    await db.exec(USAGE_BASE)
    await db.exec(`
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.user_device (user_id, id, name) values ('${ANA}', '${ANA_MAC}', 'Ana''s Studio'), ('${BEN}', '${BEN_PC}', 'Ben''s PC');
    `)
    await runFile(db, SQL_733)
    await runFile(db, SQL_733)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('a call names one of the person’s own computers, a known status and subject, and expires after it starts', async () => {
    expect(await attempt(db, insertCall(ANA, ANA_MAC))).toBeNull()
    expect(await attempt(db, insertCall(ANA, BEN_PC))).toMatch(/local_model_call_device_fkey/)
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { status: `'running'` }))).toMatch(/check/)
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { subject_kind: `'agent_run'` }))).toMatch(/local_model_call_subject_check/)
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { subject_kind: `'agent_run'`, subject_id: `'${RUN}'` }))).toBeNull()
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { expires_at: `now() - interval '1 minute'` }))).toMatch(/local_model_call_expires_check/)
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { job_key: `'Not A Job'` }))).toMatch(/check/)
  })

  it('a request past 4 MiB is refused by the table itself', async () => {
    const big = `jsonb_build_object('messages', jsonb_build_array(jsonb_build_object('role','user','content', repeat(md5(random()::text), ${Math.ceil((MAX_LOCAL_REQUEST_BYTES + 1024) / 32)}))))`
    expect(await attempt(db, insertCall(ANA, ANA_MAC, { request: big }))).toMatch(/check/)
  })

  it('nobody but the service role reads or writes it', async () => {
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, 'select 1 from public.local_model_call'))).toMatch(/permission denied/)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, insertCall(ANA, ANA_MAC)))).toMatch(/permission denied/)
    expect(await asRole(db, 'anon', null, () => attempt(db, 'select 1 from public.local_model_call'))).toMatch(/permission denied/)
    expect(await asRole(db, 'service_role', null, () => attempt(db, insertCall(ANA, ANA_MAC)))).toBeNull()
  })

  it('a claim takes a pending call once: a second finds none', async () => {
    const id = (await db.query<{ id: string }>(`${insertCall(BEN, BEN_PC)} returning id`)).rows[0].id
    const first = await db.query(`update public.local_model_call set status = 'claimed', claimed_at = now() where id = '${id}' and status = 'pending' returning id`)
    const second = await db.query(`update public.local_model_call set status = 'claimed', claimed_at = now() where id = '${id}' and status = 'pending' returning id`)
    expect(first.rows).toHaveLength(1)
    expect(second.rows).toHaveLength(0)
  })

  it('a removed computer takes its calls with it', async () => {
    await db.exec(`delete from public.user_device where id = '${BEN_PC}'`)
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.local_model_call where user_id = '${BEN}'`)
    expect(left.rows[0].n).toBe(0)
  })

  it('agent_run.local_model_device_id is a nullable uuid', async () => {
    expect(await attempt(db, `insert into public.agent_run (local_model_device_id) values ('${ANA_MAC}')`)).toBeNull()
    expect(await attempt(db, `insert into public.agent_run (local_model_device_id) values (null)`)).toBeNull()
    expect(await attempt(db, `insert into public.agent_run (local_model_device_id) values ('not-a-uuid')`)).toMatch(/uuid/)
  })
})

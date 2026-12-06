/**
 * Migration 734 (background sessions on the person's own coding agent,
 * user_device.background_agents, the background ask, agent_run's own agent
 * columns), RUN on PGlite twice, and its table rules asserted. Plus text
 * checks that run everywhere.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { attempt, loadPglite, runFile, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_734 = readFileSync(join(DIR, '734_own_agent_background_jobs.sql'), 'utf8')
const FLAT = SQL_734.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people, computers and folders.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const FOLDER = 'f1000000-0000-4000-8000-0000000000f1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'

/** 410's local_agent_session cut to what 734 touches (its inline mode check keeps its generated name), and 731's local_model_request. */
const BASE_734 = `
  create table public.device_folder (id uuid primary key);
  create table public.local_agent_session (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    device_id uuid not null,
    folder_id uuid not null references public.device_folder(id) on delete cascade,
    mode text not null default 'read' check (mode in ('read', 'edit')),
    status text not null default 'queued',
    request text not null default 'x'
  );
  create table public.local_model_request (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    device_id uuid not null,
    server text not null check (char_length(server) between 1 and 200),
    model text check (model is null or char_length(model) between 1 and 256),
    status text not null default 'pending'
  );
`

const insertSession = (mode: string, folder: string | null, extra = '') =>
  `insert into public.local_agent_session (user_id, device_id, folder_id, mode${extra ? ', agent_run_id' : ''}) values ('${ANA}', '${ANA_MAC}', ${folder ? `'${folder}'` : 'null'}, '${mode}'${extra ? `, ${extra}` : ''})`

describe('migration 734 (text checks)', () => {
  it('is the only 734, in its own transaction, guarded, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 734)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|update public\./i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 734 on PGlite (applied twice)', () => {
  let db: Db

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(USER_DEVICE)
    await db.exec(USAGE_BASE)
    await db.exec(BASE_734)
    await db.exec(`
      insert into auth.users values ('${ANA}');
      insert into public.user_device (user_id, id, name) values ('${ANA}', '${ANA_MAC}', 'Ana''s Studio');
      insert into public.device_folder values ('${FOLDER}');
      insert into public.agent_run (id) values ('${RUN}');
    `)
    // A row from before: still valid after.
    await db.exec(insertSession('read', FOLDER))
    await runFile(db, SQL_734)
    await runFile(db, SQL_734)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('a background session has no folder, and only a background session has none', async () => {
    expect(await attempt(db, insertSession('background', null))).toBeNull()
    expect(await attempt(db, insertSession('background', FOLDER))).toMatch(/local_agent_session_background_folder_check/)
    expect(await attempt(db, insertSession('read', null))).toMatch(/local_agent_session_background_folder_check/)
    expect(await attempt(db, insertSession('edit', FOLDER))).toBeNull()
    expect(await attempt(db, insertSession('shell', FOLDER))).toMatch(/local_agent_session_mode_check/)
  })

  it('one mode check, re-created once (running twice adds none)', async () => {
    const r = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_constraint where conrelid = 'public.local_agent_session'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%mode%'`,
    )
    // The mode check and the folder check.
    expect(r.rows[0].n).toBe(2)
  })

  it('a session’s work run is a real one, and its removal leaves the session', async () => {
    // The earlier test's background session is over (the cap below counts live ones).
    await db.exec(`update public.local_agent_session set status = 'completed' where mode = 'background'`)
    expect(await attempt(db, insertSession('background', null, `'${RUN}'`))).toBeNull()
    expect(await attempt(db, insertSession('background', null, `'c2000000-0000-4000-8000-0000000000c2'`))).toMatch(/agent_run_id_fkey/)
    await db.exec(`delete from public.agent_run where id = '${RUN}'`)
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.local_agent_session where mode = 'background' and agent_run_id is null`)
    expect(left.rows[0].n).toBe(2)
  })

  it('at most two live background sessions per person and computer (S5)', async () => {
    const OTHER_MAC = 'aa000000-0000-4000-8000-0000000000a2'
    await db.exec(`update public.local_agent_session set status = 'cancelled' where mode = 'background'`)
    expect(await attempt(db, insertSession('background', null))).toBeNull()
    expect(await attempt(db, insertSession('background', null))).toBeNull()
    expect(await attempt(db, insertSession('background', null))).toMatch(/OWN_AGENT_FULL/)
    // Another computer has its own two; a read or edit session is never counted.
    expect(await attempt(db, `insert into public.local_agent_session (user_id, device_id, folder_id, mode) values ('${ANA}', '${OTHER_MAC}', null, 'background')`)).toBeNull()
    expect(await attempt(db, insertSession('edit', FOLDER))).toBeNull()
    // One ends: a place is free again.
    await db.exec(`update public.local_agent_session set status = 'completed' where id = (select id from public.local_agent_session where mode = 'background' and device_id = '${ANA_MAC}' and status = 'queued' limit 1)`)
    expect(await attempt(db, insertSession('background', null))).toBeNull()
    expect(await attempt(db, insertSession('background', null))).toMatch(/OWN_AGENT_FULL/)
    // A row written already over is not a live job.
    expect(await attempt(db, `insert into public.local_agent_session (user_id, device_id, folder_id, mode, status) values ('${ANA}', '${ANA_MAC}', null, 'background', 'failed')`)).toBeNull()
    const t = await db.query<{ n: number }>(`select count(*)::int as n from pg_trigger where tgname = 'local_agent_session_background_cap'`)
    expect(t.rows[0].n).toBe(1)
  })

  it('background_agents is a small array of worker ids', async () => {
    expect(await attempt(db, `update public.user_device set background_agents = '["claude-code"]' where id = '${ANA_MAC}'`)).toBeNull()
    expect(await attempt(db, `update public.user_device set background_agents = '{"a":1}' where id = '${ANA_MAC}'`)).toMatch(/user_device_background_agents_check/)
    const many = `'[${Array.from({ length: 17 }, (_, i) => `"w${i}"`).join(',')}]'`
    expect(await attempt(db, `update public.user_device set background_agents = ${many} where id = '${ANA_MAC}'`)).toMatch(/user_device_background_agents_check/)
  })

  it('an ask is a model change (no allow) or a background ask (a worker id, an allow, no model)', async () => {
    const ask = (cols: string, vals: string) =>
      `insert into public.local_model_request (user_id, device_id, ${cols}) values ('${ANA}', '${ANA_MAC}', ${vals})`
    expect(await attempt(db, ask('server, model', `'ollama', 'llama'`))).toBeNull()
    expect(await attempt(db, ask('server, model, allow', `'ollama', 'llama', true`))).toMatch(/local_model_request_background_check/)
    expect(await attempt(db, ask('kind, server, allow', `'background_agent', 'claude-code', true`))).toBeNull()
    expect(await attempt(db, ask('kind, server, allow', `'background_agent', 'claude-code', false`))).toBeNull()
    expect(await attempt(db, ask('kind, server', `'background_agent', 'claude-code'`))).toMatch(/local_model_request_background_check/)
    expect(await attempt(db, ask('kind, server, model, allow', `'background_agent', 'claude-code', 'opus', true`))).toMatch(/local_model_request_background_check/)
    expect(await attempt(db, ask('kind, server, allow', `'background_agent', 'http://10.0.0.2:1234', true`))).toMatch(/local_model_request_background_check/)
    expect(await attempt(db, ask('kind, server, allow', `'other', 'claude-code', true`))).toMatch(/local_model_request_(kind|background)_check/)
  })

  it('agent_run gains two nullable uuids', async () => {
    expect(await attempt(db, `insert into public.agent_run (own_agent_device_id, own_agent_session_id) values ('${ANA_MAC}', null)`)).toBeNull()
    expect(await attempt(db, `insert into public.agent_run (own_agent_device_id) values ('not-a-uuid')`)).toMatch(/uuid/)
  })
})

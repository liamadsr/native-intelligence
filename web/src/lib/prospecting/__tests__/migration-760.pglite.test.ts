/**
 * Migration 760 (one press of Find clients), RUN on PGlite twice, and its
 * rules asserted, plus text checks that run everywhere. PGlite is not a
 * dependency of this repository: the engine checks run only where it resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { allShippedSkills, promptRewrites } from '@/lib/packs/__tests__/playbook-seeds'
import { PROSPECTING_PRESS_STATUSES } from '../types'

const DIR = join(process.cwd(), 'supabase/migrations')
const FILE = '760_prospecting_one_press.sql'
const SQL = readFileSync(join(DIR, FILE), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people and workspaces.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const TEAM = 'b1000000-0000-4000-8000-0000000000b1'
const OTHER = 'b2000000-0000-4000-8000-0000000000b2'
const LIST = 'c1000000-0000-4000-8000-0000000000c1'

describe('migration 760 (text checks)', () => {
  it('is the only 760, in its own transaction, drops nothing, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 760)).toEqual([FILE])
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toMatch(/notify pgrst, 'reload schema'; commit;\s*$/)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from/i)
  })

  it('takes every ending the code writes, in the same order', () => {
    const list = /status text NOT NULL DEFAULT 'live' CHECK \(status IN \(([^)]*)\)/.exec(FLAT)![1]
    expect([...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])).toEqual([...PROSPECTING_PRESS_STATUSES])
  })

  it('changes the two prospecting skills and nothing else, and they are what ships', () => {
    const rows = promptRewrites(FILE)
    expect(rows.map((r) => r.slug)).toEqual(['prospecting-playbook', 'build-prospect-list'])
    for (const row of rows) {
      expect(row.prompt).toContain('person_asked')
      expect(allShippedSkills().find((s) => s.id === row.id)!.prompt).toBe(row.prompt)
    }
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 760 on PGlite (applied twice)', () => {
  let db: Db
  const press = (over: Record<string, string> = {}) => {
    const row: Record<string, string> = { workspace_id: `'${TEAM}'`, started_by: `'${ANA}'`, idempotency_key: "'press-key-1'", budget_dollars: '2', ...over }
    return `insert into public.prospecting_press (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')})`
  }

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create function public.is_workspace_member(ws uuid) returns boolean language sql stable as 'select ws = ''${TEAM}''::uuid';
      create table public.chat_conversations (id uuid primary key);
      create table public.prospect_list (id uuid primary key, workspace_id uuid not null references public.workspace (id) on delete cascade);
      create table public.prospecting_run (id uuid primary key default gen_random_uuid(), list_id uuid references public.prospect_list (id) on delete cascade);
      create table public.recipe (id uuid primary key, slug text, is_system boolean, system_prompt text, updated_at timestamptz default now());
      insert into public.recipe (id, slug, is_system, system_prompt) values
        ('1b502445-3db0-4f04-bc4b-39505d2fe5ca', 'prospecting-playbook', true, 'before'),
        ('c4b81f6d-2a7e-4d39-b0c6-5e9a3f18d247', 'build-prospect-list', true, 'before'),
        ('0f000000-0000-4000-8000-0000000000f1', 'someone-elses', false, 'before');
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${TEAM}'), ('${OTHER}');
      insert into public.prospect_list values ('${LIST}', '${TEAM}');
      insert into public.prospecting_run (list_id) values ('${LIST}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  })
  afterAll(async () => {
    await db?.close()
  })

  it('leaves the runs that were there as they were', async () => {
    const { rows } = await db.query<{ press_id: string | null; skip_searches: number }>('select press_id, skip_searches from public.prospecting_run')
    expect(rows).toEqual([{ press_id: null, skip_searches: 0 }])
  })

  it('takes one press per key and person, with no unique index on the workspace', async () => {
    await db.exec(press())
    await expect(db.exec(press())).rejects.toThrow(/duplicate key/)
    await db.exec(press({ started_by: `'${BEN}'` }))
    const { rows } = await db.query<{ indexdef: string }>("select indexdef from pg_indexes where tablename = 'prospecting_press' and indexdef ilike '%unique%'")
    for (const { indexdef } of rows) expect(indexdef).not.toContain('workspace_id')
    await expect(db.exec(press({ idempotency_key: "'another-key'", status: "'nope'" }))).rejects.toThrow(/check constraint/)
  })

  it('outlives its list, and its runs go with the list', async () => {
    await db.exec(press({ idempotency_key: "'press-key-2'", list_id: `'${LIST}'` }))
    await db.exec(`insert into public.prospecting_run (list_id, press_id) select '${LIST}', id from public.prospecting_press where idempotency_key = 'press-key-2'`)
    await db.exec(`delete from public.prospect_list where id = '${LIST}'`)
    const { rows } = await db.query<{ list_id: string | null }>("select list_id from public.prospecting_press where idempotency_key = 'press-key-2'")
    expect(rows).toEqual([{ list_id: null }])
    expect((await db.query('select 1 from public.prospecting_run')).rows).toHaveLength(0)
  })

  it('changes only the two system skills', async () => {
    const { rows } = await db.query<{ slug: string; changed: boolean }>("select slug, system_prompt <> 'before' as changed from public.recipe order by slug")
    expect(rows).toEqual([
      { slug: 'build-prospect-list', changed: true },
      { slug: 'prospecting-playbook', changed: true },
      { slug: 'someone-elses', changed: false },
    ])
  })

  it('is read by members and written by the server only', async () => {
    const { rows } = await db.query<{ grantee: string; privilege_type: string }>(
      "select grantee, privilege_type from information_schema.role_table_grants where table_name = 'prospecting_press' and grantee in ('anon', 'authenticated')",
    )
    expect(rows).toEqual([{ grantee: 'authenticated', privilege_type: 'SELECT' }])
    const rls = await db.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where relname = 'prospecting_press'")
    expect(rls.rows[0].relrowsecurity).toBe(true)
    const policies = await db.query<{ cmd: string }>("select cmd from pg_policies where tablename = 'prospecting_press'")
    expect(policies.rows).toEqual([{ cmd: 'SELECT' }])
  })
})

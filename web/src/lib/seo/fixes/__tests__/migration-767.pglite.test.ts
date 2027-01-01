/**
 * Migration 767 (the site audit's fix list), RUN twice on PGlite over the
 * real 590 and 463, and its rules asserted. The engine checks run only where
 * PGlite resolves (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SQL = read('767_seo_fixes.sql')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BO = '0b000000-0000-4000-8000-00000000000b'
const WS = 'b1000000-0000-4000-8000-0000000000b1'
const WS2 = 'b2000000-0000-4000-8000-0000000000b2'
const AUDIT = 'c1000000-0000-4000-8000-0000000000c1'
const SITE = 'd1000000-0000-4000-8000-0000000000d1'
const CHANGE = 'e1000000-0000-4000-8000-0000000000e1'
const TABLES = ['seo_reader_check', 'seo_question', 'seo_fix', 'seo_finding_ignore']

describe('migration 767 (text checks)', () => {
  it('is the only 767, in its own transaction, reloads the schema, and drops nothing', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 767)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 767 on PGlite (applied twice)', () => {
  let db: Db
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create table public.member (workspace_id uuid, user_id uuid, role text default 'member');
      create function public.is_workspace_member(w uuid) returns boolean language sql stable security definer as
        $$ select exists (select 1 from public.member m where m.workspace_id = w and m.user_id = auth.uid()) $$;
      ${['projects', 'environment', 'agent_run', 'actions', 'tool_approval'].map((t) => `create table public.${t} (id uuid primary key);`).join('\n')}
      insert into auth.users values ('${ANA}'), ('${BO}');
      insert into public.workspace values ('${WS}'), ('${WS2}');
      create function public._wsmerge_active() returns boolean language sql stable as $$ select current_setting('test.merging', true) = 'yes' $$;
      insert into public.member values ('${WS}', '${ANA}');
    `)
    await runFile(db, read('463_website_by_text.sql'))
    await runFile(db, read('590_seo_site_audit.sql'))
    // An audit from before: it stays as it was.
    await db.exec(`insert into public.seo_audit (id, workspace_id, started_by, start_url, origin, max_pages) values ('${AUDIT}', '${WS}', '${ANA}', 'https://fernhill.example/', 'https://fernhill.example', 50)`)
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`
      insert into public.website_site (id, workspace_id, connected_by, repo_full_name, default_branch) values ('${SITE}', '${WS}', '${ANA}', 'fernhill/site', 'main');
      insert into public.website_change (id, workspace_id, site_id, kind, request, requested_by) values ('${CHANGE}', '${WS}', '${SITE}', 'edit', 'x', '${ANA}');
      insert into public.seo_reader_check (audit_id, workspace_id, bot, robots_allowed, outcome) values ('${AUDIT}', '${WS}', 'Googlebot', true, 'reads');
      insert into public.seo_question (workspace_id, host, question, question_key, source) values ('${WS}', 'fernhill.example', 'Open Sundays?', 'open sundays', 'messages');
      insert into public.seo_fix (workspace_id, host, audit_id, change_id, kind) values ('${WS}', 'fernhill.example', '${AUDIT}', '${CHANGE}', 'missing-title');
      insert into public.seo_finding_ignore (workspace_id, host, finding_key, kind, page_url) values ('${WS}', 'fernhill.example', 'k', 'missing-h1', 'https://fernhill.example/');
    `)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  it('the audit has its two new phases, and no others', async () => {
    for (const phase of ['readers', 'questions', 'crawl']) expect(await attempt(db, `update public.seo_audit set phase = '${phase}'`)).toBeNull()
    expect(await attempt(db, `update public.seo_audit set phase = 'lunch'`)).toMatch(/seo_audit_phase_known/)
  })

  it('a change holds one fix of a kind, a question one row, and made-up states are refused', async () => {
    expect(await attempt(db, `insert into public.seo_fix (workspace_id, host, change_id, kind) values ('${WS}', 'fernhill.example', '${CHANGE}', 'missing-title')`)).toMatch(/duplicate/i)
    for (let i = 0; i < 2; i++) expect(await attempt(db, `insert into public.seo_fix (workspace_id, host, kind, by_owner, state) values ('${WS}', 'fernhill.example', 'missing-title', true, 'fixed')`)).toBeNull()
    expect(await attempt(db, `update public.seo_fix set state = 'done'`)).toMatch(/seo_fix_state_known/)
    expect(await attempt(db, `insert into public.seo_question (workspace_id, host, question, question_key, source) values ('${WS}', 'fernhill.example', 'Open Sunday?', 'open sundays', 'calls')`)).toMatch(/duplicate/i)
    expect(await attempt(db, `update public.seo_question set answer = ''`)).toMatch(/seo_question_lengths/)
  })

  it('a member reads their workspace’s rows, others none, and nobody signed in writes', async () => {
    for (const t of TABLES.filter((t) => t !== 'seo_question')) {
      const n = (who: string) => asRole(db, 'authenticated', who, async () => (await db.query(`select * from public.${t}`)).rows.length)
      expect(await n(ANA)).toBeGreaterThan(0)
      expect(await n(BO)).toBe(0)
    }
    for (const t of TABLES) {
      expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `delete from public.${t}`))).toMatch(/permission denied/i)
      expect(await asRole(db, 'anon', null, () => attempt(db, `select * from public.${t}`))).toMatch(/permission denied/i)
      expect(await asRole(db, 'service_role', null, () => attempt(db, `select * from public.${t}`))).toBeNull()
    }
  })

  it('a question is handed out by the app alone: its note can be from one member’s document', async () => {
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, 'select * from public.seo_question'))).toMatch(/permission denied/i)
  })

  it('two workspaces that merge keep one row of each, and the answer', async () => {
    await db.exec(`
      insert into public.seo_question (workspace_id, host, question, question_key, source, answer, answer_from) values ('${WS2}', 'fernhill.example', 'Open on Sundays?', 'open sundays', 'owner', 'No.', 'owner');
      insert into public.seo_finding_ignore (workspace_id, host, finding_key, kind, page_url) values ('${WS2}', 'fernhill.example', 'k', 'missing-h1', 'https://fernhill.example/');
    `)
    const move = (t: string) => attempt(db, `update public.${t} set workspace_id = '${WS2}' where workspace_id = '${WS}'`)
    expect(await move('seo_question')).toMatch(/duplicate/i)
    await db.exec(`set test.merging = 'yes'`)
    for (const t of TABLES) expect(await move(t)).toBeNull()
    expect((await db.query(`select answer, workspace_id from public.seo_question`)).rows).toEqual([{ answer: 'No.', workspace_id: WS2 }])
    expect((await db.query(`select 1 from public.seo_finding_ignore`)).rows).toHaveLength(1)
    await db.exec(`reset test.merging`)
  })

  it('deleting a check keeps the fixes, the questions and what was ignored', async () => {
    await db.exec(`delete from public.seo_audit where id = '${AUDIT}'`)
    const n = async (t: string) => (await db.query(`select * from public.${t}`)).rows.length
    expect(await n('seo_reader_check')).toBe(0)
    expect(await n('seo_fix')).toBe(3)
    expect(await n('seo_question')).toBe(1)
    expect(await n('seo_finding_ignore')).toBe(1)
  })
})

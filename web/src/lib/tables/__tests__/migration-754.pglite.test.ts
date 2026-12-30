/** Migration 754 (comments on a table row), RUN on PGlite twice (PGLITE_MODULE: see src/lib/ai/jobs/__tests__/pglite-migrations.ts). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const SQL = readFileSync(join(process.cwd(), 'supabase/migrations/754_deal_page.sql'), 'utf8')
const id = (n: number) => `0a000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const [WS, OTHER_WS, TABLE, ROW] = [id(1), id(2), id(3), id(4)]
// Ana edits the table, Ben sees it through a view grant alone, Cy is in another workspace.
const [ANA, BEN, CY] = [id(11), id(12), id(13)]
const [M_ANA, M_BEN, M_CY] = [id(21), id(22), id(23)]

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 754 on PGlite (applied twice)', () => {
  let db: Db
  const write = (author: string, row = ROW) => `insert into public.comment (commentable_type, commentable_id, author_id, body) values ('data_row', '${row}', '${author}', 'Asked for the price')`
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    // What it stands on, cut down: the tables it reads, and 520's two table checks as fixed answers.
    await db.exec(`
      create table if not exists public.workspace (id uuid primary key);
      create table if not exists public.member (id uuid primary key, workspace_id uuid, user_id uuid);
      create table public.team (id uuid primary key, workspace_id uuid);
      create table public.actions (id uuid primary key, team_id uuid);
      ${['captures', 'document', 'projects', 'contact', 'company'].map((t) => `create table public.${t} (id uuid primary key, workspace_id uuid);`).join('\n')}
      create table public.data_row (id uuid primary key, table_id uuid, workspace_id uuid);
      create type public.commentable_type as enum ('action', 'capture', 'document', 'project', 'contact', 'company');
      create table public.comment (id uuid primary key default gen_random_uuid(), commentable_type public.commentable_type not null, commentable_id uuid not null, author_id uuid, author_user_id uuid, body text, is_resolved boolean default false);
      create table public.view (id uuid primary key default gen_random_uuid(), scope_type text constraint view_scope_type_check check (scope_type is null or scope_type in ('project', 'data_table')));
      create table public.notification (id uuid primary key default gen_random_uuid(), target_type text constraint notification_target_type_check check (target_type in ('action', 'attachment')));
      create or replace function public.is_workspace_member(ws uuid) returns boolean language sql stable security definer as $f$ select exists (select 1 from public.member m where m.workspace_id = ws and m.user_id = auth.uid()) $f$;
      create function public.data_table_editable_by(t uuid, u uuid) returns boolean language sql stable as $f$ select u = '${ANA}'::uuid $f$;
      create function public.data_table_visible_ungranted(t uuid, u uuid) returns boolean language sql stable as $f$ select u = '${ANA}'::uuid $f$;
      alter table public.comment enable row level security;
      alter table public.data_row enable row level security;
      create policy data_row_read on public.data_row for select using (public.is_workspace_member(workspace_id));
      grant select, insert, update on public.comment to authenticated;
      grant select on public.data_row, public.member to authenticated;
      insert into public.workspace (id) values ('${WS}'), ('${OTHER_WS}');
      insert into public.member (id, workspace_id, user_id) values ('${M_ANA}', '${WS}', '${ANA}'), ('${M_BEN}', '${WS}', '${BEN}'), ('${M_CY}', '${OTHER_WS}', '${CY}');
      insert into public.data_row (id, table_id, workspace_id) values ('${ROW}', '${TABLE}', '${WS}');
      insert into public.notification (target_type) values ('attachment');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('someone who can change the table comments on its row, as themself', async () => {
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, write(M_ANA)))).toBeNull()
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, write(M_BEN)))).toMatch(/row-level security/)
    expect((await asRole(db, 'authenticated', ANA, () => db.query<{ mine: boolean }>(`select public.comment_written_by_me('${M_ANA}', null, 'data_row', '${ROW}') as mine`))).rows).toEqual([{ mine: true }])
  })

  it('a view grant reads and never writes or resolves; another workspace sees nothing', async () => {
    const seen = (who: string) => asRole(db, 'authenticated', who, async () => (await db.query('select 1 from public.comment')).rows.length)
    expect(await seen(BEN)).toBe(1)
    expect(await asRole(db, 'authenticated', BEN, () => attempt(db, write(M_BEN)))).toMatch(/row-level security/)
    await asRole(db, 'authenticated', BEN, () => db.exec('update public.comment set is_resolved = true'))
    expect((await db.query('select is_resolved from public.comment')).rows).toEqual([{ is_resolved: false }])
    expect(await seen(CY)).toBe(0)
    expect(await asRole(db, 'authenticated', CY, () => attempt(db, write(M_CY)))).toMatch(/row-level security/)
  })

  it('refuses a comment on a row that isn’t there, server code included', async () => {
    expect(await attempt(db, write(M_ANA, id(99)))).toMatch(/Referenced row does not exist/)
  })

  it('a row has its own saved views, and a notification can point at it', async () => {
    expect(await attempt(db, `insert into public.view (scope_type) values ('data_row'), ('project'), (null)`)).toBeNull()
    expect(await attempt(db, `insert into public.notification (target_type) values ('data_row')`)).toBeNull()
    expect(await attempt(db, `insert into public.notification (target_type) values ('nonsense')`)).toMatch(/check constraint/)
  })
})

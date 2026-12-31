/**
 * Migration 757 (a new website from an old one), RUN on PGlite twice after
 * 755, and its rules asserted. Skipped where PGlite doesn't resolve
 * (PGLITE_MODULE=…), as 755's.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SQL = read('757_customer_site_old_website.sql')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const SHOP = 'b1000000-0000-4000-8000-0000000000b1'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'
const OLD = 'e1000000-0000-4000-8000-0000000000e1'

describe('migration 757 (text checks)', () => {
  it('is the only 757, in its own transaction, and drops nothing but the two checks it widens', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 757)).toHaveLength(1)
    expect(SQL).toMatch(/^begin;/m)
    expect(SQL).toMatch(/notify pgrst, 'reload schema';\s+commit;\s*$/)
    expect(SQL).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 757 on PGlite (applied twice)', () => {
  let db: Db
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create table public.member (workspace_id uuid references public.workspace (id), user_id uuid references auth.users (id));
      grant select on public.member to authenticated;
      create table public.tool_approval (id uuid primary key);
      create table public.customer_quote (id uuid primary key);
      create table public.contact (id uuid primary key);
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      insert into auth.users values ('${ANA}');
      insert into public.workspace values ('${SHOP}');
      insert into public.member values ('${SHOP}', '${ANA}');
    `)
    await runFile(db, read('755_customer_sites.sql'))
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`
      insert into public.customer_site (id, workspace_id, owner_user_id, address, origin) values ('${SITE}', '${SHOP}', '${ANA}', 'fernhill', 'copy');
      insert into public.customer_site_import (id, site_id, created_by, url, host) values ('${OLD}', '${SITE}', '${ANA}', 'https://old.example/', 'old.example');
      insert into public.customer_site_proof (site_id, domain, kind, user_id) values ('${SITE}', 'old.example', 'google', '${ANA}');
    `)
  })
  afterAll(async () => {
    await db?.close()
  })

  it('takes the new origin and events, and no others', async () => {
    expect(await attempt(db, `update public.customer_site set origin = 'stolen'`)).toMatch(/origin_check/)
    expect(await attempt(db, `insert into public.customer_site_event (site_id, workspace_id, kind) values ('${SITE}', '${SHOP}', 'read'), ('${SITE}', '${SHOP}', 'code'), ('${SITE}', '${SHOP}', 'online')`)).toBeNull()
    expect(await attempt(db, `insert into public.customer_site_event (site_id, workspace_id, kind) values ('${SITE}', '${SHOP}', 'else')`)).toMatch(/kind_check/)
  })
  it('knows each page once, in states it knows', async () => {
    const page = (n: number, url: string, state = 'waiting') => `insert into public.customer_site_import_page (import_id, n, url, state) values ('${OLD}', ${n}, '${url}', '${state}')`
    expect(await attempt(db, page(0, 'https://old.example/'))).toBeNull()
    expect(await attempt(db, page(1, 'https://old.example/'))).toMatch(/page_url_key/)
    expect(await attempt(db, page(1, 'https://old.example/a', 'eaten'))).toMatch(/state_check/)
  })
  it('is for the server alone', async () => {
    for (const t of ['customer_site_import', 'customer_site_import_page', 'customer_site_proof'])
      for (const role of ['authenticated', 'anon'] as const) expect(await asRole(db, role, role === 'anon' ? null : ANA, () => attempt(db, `select 1 from public.${t}`)), t).toMatch(/permission denied/)
  })
  it('keeps the proof when the person’s account goes, and nothing when the site does', async () => {
    await db.exec(`update public.customer_site set owner_user_id = null; delete from public.member; delete from auth.users where id = '${ANA}'`)
    expect((await db.query('select user_id, kind from public.customer_site_proof')).rows).toEqual([{ user_id: null, kind: 'google' }])
    await db.exec('delete from public.customer_site')
    for (const t of ['customer_site_import', 'customer_site_import_page', 'customer_site_proof']) expect((await db.query(`select 1 from public.${t}`)).rows, t).toHaveLength(0)
  })
})

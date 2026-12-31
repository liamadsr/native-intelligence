/** Migration 759 (addresses bought here), RUN on PGlite twice after 755, 757 and 758, and its rules asserted. Skipped where PGlite doesn't resolve (PGLITE_MODULE=…), as 755's. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SQL = read('759_customer_domain.sql')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const SHOP = 'b1000000-0000-4000-8000-0000000000b1'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'

describe('migration 759 (text checks)', () => {
  it('is the only 759, in its own transaction, and drops nothing', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 759)).toHaveLength(1)
    expect(SQL).toMatch(/^begin;/m)
    expect(SQL).toMatch(/notify pgrst, 'reload schema';\s+commit;\s*$/)
    expect(SQL).not.toMatch(/\bdrop\b/i)
  })
})

const PGlite = await loadPglite()
describe.skipIf(!PGlite)('migration 759 on PGlite (applied twice)', () => {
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
    await runFile(db, read('757_customer_site_old_website.sql'))
    await runFile(db, read('758_customer_site_domain.sql'))
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`insert into public.customer_site (id, workspace_id, address) values ('${SITE}', '${SHOP}', 'fernhill')`)
  })
  afterAll(async () => db?.close())
  const order = (key: string, name: string, state = 'holding') => `insert into public.customer_domain_order (key, kind, workspace_id, site_id, user_id, name, state, cents, renew_cents) values ('${key}', 'buy', '${SHOP}', '${SITE}', '${ANA}', '${name}', '${state}', 1399, 2199)`
  const held = (name: string) => `insert into public.customer_domain (name, workspace_id, site_id, user_id, seller, expires_at, renew_cents) values ('${name}', '${SHOP}', '${SITE}', '${ANA}', 'made-up', now() + interval '1 year', 2199)`

  it('one press is one order, and one name is bought once at a time', async () => {
    await db.exec(order('press-one', 'fernhill.com'))
    expect(await attempt(db, order('press-one', 'other.com'))).toMatch(/23505|duplicate|unique/i)
    expect(await attempt(db, order('press-two', 'fernhill.com'))).toMatch(/23505|duplicate|unique/i)
    await db.exec(`update public.customer_domain_order set state = 'failed' where key = 'press-one'`)
    await db.exec(order('press-two', 'fernhill.com'))
    expect(await attempt(db, order('press-ten', 'another.com'))).toMatch(/23505|duplicate|unique/i)
    await db.exec(order('renew-one', 'another.com').replace("'buy'", "'renew'"))
  })
  it('refuses a state, a name or a price it doesn’t know', async () => {
    expect(await attempt(db, order('press-three', 'x.com', 'paid'))).toMatch(/check/i)
    expect(await attempt(db, order('press-three', 'Upper.com'))).toMatch(/check/i)
    expect(await attempt(db, order('press-three', 'x.com').replace('1399', '0'))).toMatch(/check/i)
  })
  it('is the server’s alone', async () => {
    for (const t of ['customer_domain_order', 'customer_domain']) for (const role of ['authenticated', 'anon']) expect(await asRole(db, role as 'authenticated', ANA, () => attempt(db, `select * from public.${t}`))).toMatch(/permission denied/i)
  })
  it('keeps the address and what was agreed to when the website and the account go', async () => {
    await db.exec(held('fernhill.com'))
    await db.exec(`delete from public.customer_site where id = '${SITE}'; delete from public.member; delete from public.workspace; delete from auth.users`)
    expect((await db.query('select name, workspace_id, site_id, user_id from public.customer_domain')).rows).toEqual([{ name: 'fernhill.com', workspace_id: null, site_id: null, user_id: null }])
    expect((await db.query('select key from public.customer_domain_order')).rows).toHaveLength(3)
  })
})

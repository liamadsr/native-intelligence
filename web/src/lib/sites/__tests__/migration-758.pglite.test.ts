/** Migration 758 (an address of their own), RUN on PGlite twice after 755 and 757, and its rules asserted. Skipped where PGlite doesn't resolve (PGLITE_MODULE=…), as 755's. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const SQL = read('758_customer_site_domain.sql')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const [SHOP, SHOP2] = ['b1000000-0000-4000-8000-0000000000b1', 'b1000000-0000-4000-8000-0000000000b2']
const [SITE, SITE2] = ['c1000000-0000-4000-8000-0000000000c1', 'c1000000-0000-4000-8000-0000000000c2']

describe('migration 758 (text checks)', () => {
  it('is the only 758, in its own transaction, and drops nothing but the check it widens', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 758)).toHaveLength(1)
    expect(SQL).toMatch(/^begin;/m)
    expect(SQL).toMatch(/notify pgrst, 'reload schema';\s+commit;\s*$/)
    expect(SQL).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()
describe.skipIf(!PGlite)('migration 758 on PGlite (applied twice)', () => {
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
      insert into public.workspace values ('${SHOP}'), ('${SHOP2}');
      insert into public.member values ('${SHOP}', '${ANA}');
    `)
    await runFile(db, read('755_customer_sites.sql'))
    await runFile(db, read('757_customer_site_old_website.sql'))
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`insert into public.customer_site (id, workspace_id, address) values ('${SITE}', '${SHOP}', 'fernhill'), ('${SITE2}', '${SHOP2}', 'other')`)
  })
  afterAll(async () => db?.close())
  const add = (site: string, host: string, state = 'waiting') => `insert into public.customer_site_domain (site_id, host, state) values ('${site}', '${host}', '${state}')`

  it('two may ask for a name, and one has it', async () => {
    await db.exec(add(SITE, 'www.fernhill.example'))
    await db.exec(add(SITE2, 'www.fernhill.example'))
    await db.exec(`update public.customer_site_domain set state = 'on' where site_id = '${SITE}'`)
    expect(await attempt(db, `update public.customer_site_domain set state = 'on' where site_id = '${SITE2}'`)).toMatch(/23505|duplicate|unique/i)
    expect(await attempt(db, add(SITE, 'www.second.example'))).toMatch(/23505|duplicate|unique/i)
  })
  it('refuses a state or a name it doesn’t know, and takes the new proof', async () => {
    expect(await attempt(db, `update public.customer_site_domain set state = 'x' where site_id = '${SITE}'`)).toMatch(/check/i)
    expect(await attempt(db, `update public.customer_site_domain set host = 'WWW.Fernhill.example' where site_id = '${SITE}'`)).toMatch(/check/i)
    await db.exec(`insert into public.customer_site_proof (site_id, domain, kind) values ('${SITE}', 'fernhill.example', 'address')`)
  })
  it('is the server’s alone', async () => {
    for (const t of ['customer_site_domain', 'customer_site_domain_gone']) for (const role of ['authenticated', 'anon']) expect(await asRole(db, role as 'authenticated', ANA, () => attempt(db, `select * from public.${t}`))).toMatch(/permission denied/i)
  })
  it('notes a name to let go of, also when the website itself is deleted', async () => {
    await db.exec(`update public.customer_site_domain set certificate_id = 'c1', bare = 'fernhill.example' where site_id = '${SITE}'`)
    await db.exec(`delete from public.customer_site where id = '${SITE}'`)
    const { rows } = await db.query('select host, bare, site_id, certificate_id from public.customer_site_domain_gone')
    expect(rows).toEqual([{ host: 'www.fernhill.example', bare: 'fernhill.example', site_id: SITE, certificate_id: 'c1' }])
  })
})

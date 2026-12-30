/**
 * Migration 755 (customers' websites), RUN on PGlite twice, and its rules
 * asserted. PGlite is not a dependency of this repository: the engine checks
 * run only where it resolves (PGLITE_MODULE=…), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '755_customer_sites.sql'), 'utf8')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const SHOP = 'b1000000-0000-4000-8000-0000000000b1'
const OTHER = 'b2000000-0000-4000-8000-0000000000b2'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'
const HASH = 'a'.repeat(64)

describe('migration 755 (text checks)', () => {
  it('is the only 755, in its own transaction, and drops nothing of anyone else’s', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 755)).toHaveLength(1)
    expect(SQL).toMatch(/^begin;/m)
    expect(SQL).toMatch(/notify pgrst, 'reload schema';\s+commit;\s*$/)
    expect(SQL).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 755 on PGlite (applied twice)', () => {
  let db: Db
  const site = (workspace: string, address: string, id = SITE) => `insert into public.customer_site (id, workspace_id, owner_user_id, address) values ('${id}', '${workspace}', '${ANA}', '${address}')`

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
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${SHOP}'), ('${OTHER}');
      insert into public.member values ('${SHOP}', '${ANA}'), ('${OTHER}', '${BEN}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  })
  afterAll(async () => {
    await db?.close()
  })
  beforeEach(async () => {
    await db.exec(`delete from public.customer_site; ${site(SHOP, 'fernhill')};`)
  })

  it('takes one site per workspace and one owner per address', async () => {
    expect(await attempt(db, site(SHOP, 'second', OTHER))).toMatch(/customer_site_workspace_key/)
    expect(await attempt(db, site(OTHER, 'fernhill', OTHER))).toMatch(/customer_site_address_key/)
    expect(await attempt(db, site(OTHER, 'Bad Name', OTHER))).toMatch(/address/)
  })
  it('refuses a merge of two workspaces that each have one', async () => {
    await db.exec(site(OTHER, 'harbor', OTHER))
    expect(await attempt(db, `update public.customer_site set workspace_id = '${SHOP}' where id = '${OTHER}'`)).toMatch(/Both workspaces have a website/)
  })
  it('never holds a draft without its hash, and takes one form post once', async () => {
    expect(await attempt(db, `update public.customer_site set draft = '{}'`)).toMatch(/customer_site_draft_hash/)
    expect(await attempt(db, `update public.customer_site set draft = '{}', draft_hash = '${HASH}'`)).toBeNull()
    const post = `insert into public.customer_site_request (site_id, workspace_id, post_id, sent_at) values ('${SITE}', '${SHOP}', '${'b'.repeat(32)}', now())`
    expect(await attempt(db, post)).toBeNull()
    expect(await attempt(db, post)).toMatch(/customer_site_request_post_key/)
  })
  it('leaves its address to be closed when it is deleted, and stays when only its owner’s account is', async () => {
    await db.exec(`delete from public.customer_site_closing; insert into auth.users values ('${OTHER}'); update public.customer_site set owner_user_id = '${OTHER}'; delete from auth.users where id = '${OTHER}';`)
    expect((await db.query<{ owner_user_id: string | null }>('select owner_user_id from public.customer_site')).rows).toEqual([{ owner_user_id: null }])
    await db.exec('delete from public.customer_site')
    expect((await db.query('select address, site_id from public.customer_site_closing')).rows).toEqual([{ address: 'fernhill', site_id: SITE }])
  })
  it('holds thirty photos and no more', async () => {
    const add = (n: number) => `insert into public.customer_site_photo (site_id, workspace_id, path, width, height) select '${SITE}', '${SHOP}', 'x', 1, 1 from generate_series(1, ${n})`
    expect(await attempt(db, add(30))).toBeNull()
    expect(await attempt(db, add(1))).toMatch(/all the photos/)
  })
  it('shows a member their own site, nobody else’s, and lets nobody but the server write', async () => {
    const seen = (sub: string) => asRole(db, 'authenticated', sub, async () => (await db.query<{ id: string }>('select id from public.customer_site')).rows.length)
    expect([await seen(ANA), await seen(BEN)]).toEqual([1, 0])
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `update public.customer_site set address = 'mine'`))).toMatch(/permission denied/)
    for (const t of ['customer_site_request', 'customer_site_report', 'customer_site_link', 'customer_site_closing']) expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select 1 from public.${t}`)), t).toMatch(/permission denied/)
    expect(await asRole(db, 'anon', null, () => attempt(db, 'select 1 from public.customer_site'))).toMatch(/permission denied/)
  })
})

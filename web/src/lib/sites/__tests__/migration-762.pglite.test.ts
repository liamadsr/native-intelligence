/** Migration 762 (people book on a website), RUN on PGlite twice, and its rules asserted. Skipped where PGlite doesn't resolve (PGLITE_MODULE=…), as 755's. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '762_customer_site_booking.sql'), 'utf8')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const SHOP = 'b1000000-0000-4000-8000-0000000000b1'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'
const LINK = 'd1000000-0000-4000-8000-0000000000d1'

describe('migration 762 (text checks)', () => {
  it('is the only 762, in its own transaction, and drops nothing', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 762)).toHaveLength(1)
    expect(SQL).toMatch(/^begin;/m)
    expect(SQL).toMatch(/notify pgrst, 'reload schema';\s+commit;\s*$/)
    expect(SQL).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()
describe.skipIf(!PGlite)('migration 762 on PGlite (applied twice)', () => {
  let db: Db
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create table public.booking_link (id uuid primary key);
      create table public.customer_site (id uuid primary key, workspace_id uuid references public.workspace (id) on delete cascade);
      insert into auth.users values ('${ANA}');
      insert into public.workspace values ('${SHOP}');
      insert into public.booking_link values ('${LINK}');
      insert into public.customer_site values ('${SITE}', '${SHOP}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  })
  afterAll(async () => db?.close())
  const post = (id: string) => `insert into public.customer_site_booking (site_id, workspace_id, post_id, link_id, booking_id) values ('${SITE}', '${SHOP}', '${id}', '${LINK}', gen_random_uuid())`
  const email = (key: string, detail = '{}') => `insert into public.owner_email (workspace_id, user_id, once_key, kind, detail) values ('${SHOP}', '${ANA}', '${key}', 'site_booking_booked', '${detail}')`

  it('a form is one row, however often it is sent', async () => {
    await db.exec(post('a'.repeat(32)))
    expect(await attempt(db, post('a'.repeat(32)))).toMatch(/23505|duplicate|unique/i)
    expect(await attempt(db, post('not an id'))).toMatch(/check/i)
  })
  it('an email is one row for its key, and never a large one', async () => {
    await db.exec(email('site-booking:1:booked'))
    expect(await attempt(db, email('site-booking:1:booked'))).toMatch(/23505|duplicate|unique/i)
    const long = Array.from({ length: 2000 }, (_, i) => `${i}-${Math.sin(i)}`).join('')
    expect(await attempt(db, email('site-booking:2:booked', JSON.stringify({ long })))).toMatch(/check/i)
  })
  it('emails about bookings are on until they are turned off', async () => {
    expect((await db.query('select booking_email from public.customer_site')).rows).toEqual([{ booking_email: true }])
  })
  it('is the server’s alone', async () => {
    for (const t of ['customer_site_booking', 'owner_email']) for (const role of ['authenticated', 'anon']) expect(await asRole(db, role as 'authenticated', ANA, () => attempt(db, `select * from public.${t}`))).toMatch(/permission denied/i)
  })
  it('a deleted link keeps the row, a deleted website doesn’t', async () => {
    await db.exec(`delete from public.booking_link`)
    expect((await db.query('select link_id from public.customer_site_booking')).rows).toEqual([{ link_id: null }])
    await db.exec(`delete from public.customer_site`)
    expect((await db.query('select 1 from public.customer_site_booking')).rows).toEqual([])
  })
})

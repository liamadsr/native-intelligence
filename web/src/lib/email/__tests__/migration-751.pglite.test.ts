/** Migration 751 (Mail's lanes), RUN on PGlite twice (PGLITE_MODULE: see src/lib/ai/jobs/__tests__/pglite-migrations.ts). */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { MAIL_SETTINGS_DEFAULT } from '../lanes'
import { ASK_MAX } from '../sort-mail'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '751_mail_lanes.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'

describe('migration 751 (text checks)', () => {
  it('is the only 751, guarded, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 751)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop /i)
  })
  it('has room for the longest line the app keeps', () => {
    expect(ASK_MAX).toBeLessThanOrEqual(120)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 751 on PGlite (applied twice)', () => {
  let db: Db
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`create table public.email_thread_index (id text primary key, user_id uuid not null);
      insert into auth.users (id) values ('${ANA}'); insert into public.email_thread_index values ('t', '${ANA}');`)
    await runFile(db, SQL)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('starts with the defaults the code has', async () => {
    await db.exec(`insert into public.mail_setting (user_id) values ('${ANA}')`)
    const { rows } = await db.query('select tidy, junk, followup_days, keep_open from public.mail_setting')
    expect(rows[0]).toEqual(MAIL_SETTINGS_DEFAULT)
    expect(await attempt(db, `update public.mail_setting set followup_days = null`)).toBeNull()
    expect(await attempt(db, `update public.mail_setting set followup_days = 31`)).toMatch(/check constraint/)
  })
  it('one row for each of the app’s lanes, any number of the person’s own, each named', async () => {
    const lane = (kind: string, name: string | null) => `insert into public.mail_lane (user_id, kind, name) values ('${ANA}', '${kind}', ${name ? `'${name}'` : 'null'})`
    expect(await attempt(db, lane('team', null))).toBeNull()
    expect(await attempt(db, lane('team', null))).toMatch(/duplicate key/)
    expect(await attempt(db, lane('own', 'Suppliers'))).toBeNull()
    expect(await attempt(db, lane('own', 'Press'))).toBeNull()
    expect(await attempt(db, lane('own', null))).toMatch(/check constraint/)
    expect(await attempt(db, lane('needs', null))).toMatch(/check constraint/)
  })
  it('keeps a short line on an email and no more', async () => {
    expect(await attempt(db, `update public.email_thread_index set ask = repeat('x', 120), ask_message_id = 'm', lane = 'team', lane_by = 'person'`)).toBeNull()
    expect(await attempt(db, `update public.email_thread_index set ask = repeat('x', 121)`)).toMatch(/check constraint/)
    expect(await attempt(db, `update public.email_thread_index set lane_by = 'someone'`)).toMatch(/check constraint/)
  })
  it('is closed to a signed-in person’s own key, and goes when they do', async () => {
    for (const table of ['mail_lane', 'mail_setting']) await expect(asRole(db, 'authenticated', ANA, () => db.query(`select * from public.${table}`))).rejects.toThrow(/permission denied/)
    await db.exec(`delete from auth.users where id = '${ANA}'`)
    for (const table of ['mail_lane', 'mail_setting']) expect((await db.query(`select 1 from public.${table}`)).rows).toEqual([])
  })
})

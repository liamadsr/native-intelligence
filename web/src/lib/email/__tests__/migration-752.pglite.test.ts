/** Migration 752 (emails that come back), RUN on PGlite twice (PGLITE_MODULE: see src/lib/ai/jobs/__tests__/pglite-migrations.ts). */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '752_mail_return.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BOX = '0b000000-0000-4000-8000-00000000000b'

it('is the only 752, guarded, in its own transaction, and reloads the schema', () => {
  expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 752)).toHaveLength(1)
  expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
  expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  expect(FLAT).not.toMatch(/drop /i)
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 752 on PGlite (applied twice)', () => {
  let db: Db
  const put = (thread: string, kind = 'snooze') => `insert into public.mail_return (user_id, account_id, provider_thread_id, kind, until) values ('${ANA}', '${BOX}', '${thread}', '${kind}', now())`
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`create table public.connected_account (id uuid primary key); insert into public.connected_account values ('${BOX}'); insert into auth.users (id) values ('${ANA}');`)
    await runFile(db, SQL)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('one row an email, a snooze or a follow-up, back sooner unless told not to', async () => {
    expect(await attempt(db, put('t'))).toBeNull()
    expect(await attempt(db, put('t', 'follow_up'))).toMatch(/duplicate key/)
    expect(await attempt(db, put('t2', 'later'))).toMatch(/check constraint/)
    expect(await attempt(db, put(''))).toMatch(/check constraint/)
    expect((await db.query('select sooner, drafted_at from public.mail_return')).rows).toEqual([{ sooner: true, drafted_at: null }])
  })
  it('is closed to a signed-in person’s own key, and goes with the mailbox', async () => {
    await expect(asRole(db, 'authenticated', ANA, () => db.query('select * from public.mail_return'))).rejects.toThrow(/permission denied/)
    await db.exec(`delete from public.connected_account where id = '${BOX}'`)
    expect((await db.query('select 1 from public.mail_return')).rows).toEqual([])
  })
})

/**
 * Migration 744 (email_unsubscribe), RUN on PGlite twice, and its rules
 * asserted, plus text checks that run everywhere (PGLITE_MODULE: see
 * src/lib/ai/jobs/__tests__/pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '744_email_unsubscribe.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

const ANA = '0a000000-0000-4000-8000-00000000000a'
const BOX = 'b1000000-0000-4000-8000-0000000000b1'

describe('migration 744 (text checks)', () => {
  it('is the only 744, guarded, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 744)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })

  it('keeps no link, subject or text', () => {
    const table = /create table if not exists public\.email_unsubscribe \((.*?)\); create index/.exec(FLAT)![1]
    expect(table).not.toMatch(/url|link|subject|body|snippet/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 744 on PGlite (applied twice)', () => {
  let db: Db
  const row = (over: { list?: string; way?: string } = {}) =>
    `insert into public.email_unsubscribe (user_id, account_id, list_key, way) values ('${ANA}', '${BOX}', '${over.list ?? 'news.deskhouse.example'}', '${over.way ?? 'one_click'}')`

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`create table public.connected_account (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade);
      insert into auth.users (id) values ('${ANA}');
      insert into public.connected_account values ('${BOX}', '${ANA}');`)
    await runFile(db, SQL)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('holds one row per person, mailbox and list, by one of the two ways', async () => {
    expect(await attempt(db, row())).toBeNull()
    expect(await attempt(db, row())).toMatch(/duplicate key/)
    expect(await attempt(db, row({ list: 'other.example', way: 'link' }))).toMatch(/check constraint/)
    expect(await attempt(db, row({ list: '' }))).toMatch(/check constraint/)
  })

  it('is closed to everyone but the service role, and goes with the mailbox', async () => {
    await expect(asRole(db, 'authenticated', ANA, () => db.query('select * from public.email_unsubscribe'))).rejects.toThrow(/permission denied/)
    await db.exec(`delete from public.connected_account where id = '${BOX}'`)
    expect((await db.query('select * from public.email_unsubscribe')).rows).toHaveLength(0)
  })
})

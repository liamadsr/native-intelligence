/**
 * Migration 763 (website forms), RUN on PGlite twice, and its rules asserted.
 * The engine checks run only where PGlite resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { FORM_MAKERS, FORM_STATES } from '../types'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '763_website_forms.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const WS = 'b1000000-0000-4000-8000-0000000000b1'
const WS2 = 'b2000000-0000-4000-8000-0000000000b2'
const FORM = 'c1000000-0000-4000-8000-0000000000c1'

describe('migration 763 (text checks)', () => {
  it('is the only 763, in its own transaction, reloads the schema, and takes every maker and state', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 763)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
    for (const v of [...FORM_MAKERS, ...FORM_STATES]) expect(FLAT).toContain(`'${v}'`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 763 on PGlite (applied twice)', () => {
  let db: Db
  const form = async () => (await db.query<Record<string, unknown>>(`select state, entries, last_entry_at, last_test_at, told_at from public.website_form where id = '${FORM}'`)).rows[0]
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create table public.contact (id uuid primary key);
      create table public.website_change (id uuid primary key);
      insert into auth.users values ('${ANA}');
      insert into public.workspace values ('${WS}'), ('${WS2}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`insert into public.website_form (id, workspace_id, created_by, name, maker, link_hash, link_encrypted) values ('${FORM}', '${WS}', '${ANA}', 'Find Us', 'framer', '${'a'.repeat(64)}', 'x')`)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  it('a test proves it works and never counts; an entry counts and clears the quiet email', async () => {
    await db.exec(`select public.website_form_took('${FORM}', now(), true)`)
    expect(await form()).toMatchObject({ state: 'working', entries: 0, last_entry_at: null })
    await db.exec(`update public.website_form set told_at = now(); select public.website_form_took('${FORM}', now(), false)`)
    expect(await form()).toMatchObject({ entries: 1, told_at: null })
    await db.exec(`update public.website_form set state = 'stopped'; select public.website_form_took('${FORM}', now(), false)`)
    expect(await form()).toMatchObject({ state: 'stopped', entries: 1 })
  })
  it('the same entry is one row, and a link belongs to one form', async () => {
    const entry = `insert into public.website_form_entry (workspace_id, form_id, entry_key, answers) values ('${WS}', '${FORM}', 'id:1', '[]')`
    await db.exec(entry)
    expect(await attempt(db, entry)).toMatch(/duplicate/i)
    expect(await attempt(db, `insert into public.website_form (workspace_id, created_by, name, maker, link_hash, link_encrypted) values ('${WS}', '${ANA}', 'Two', 'line', '${'a'.repeat(64)}', 'x')`)).toMatch(/duplicate/i)
  })
  it('nobody signed in reads or writes any of it', async () => {
    for (const table of ['website_keep', 'website_form', 'website_form_entry'])
      for (const role of ['authenticated', 'anon'] as const) expect(await asRole(db, role, ANA, () => attempt(db, `select * from public.${table}`))).toMatch(/permission denied/i)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select public.website_form_took('${FORM}', now(), false)`))).toMatch(/permission denied/i)
  })
})

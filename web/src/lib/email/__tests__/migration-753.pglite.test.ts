/** Migration 753 (the steps under a reply), RUN on PGlite twice (PGLITE_MODULE: see src/lib/ai/jobs/__tests__/pglite-migrations.ts). */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '753_mail_step.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const WS = '0b000000-0000-4000-8000-00000000000b'

it('is the only 753, guarded, in its own transaction, and reloads the schema', () => {
  expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 753)).toHaveLength(1)
  expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
  expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  expect(FLAT).not.toMatch(/drop /i)
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 753 on PGlite (applied twice)', () => {
  let db: Db
  const put = (position: number, tool = 'create_action') =>
    `insert into public.mail_step (user_id, workspace_id, provider_thread_id, draft_hash, position, tool, input_hash) values ('${ANA}', '${WS}', 't', '${'a'.repeat(64)}', ${position}, '${tool}', 'h')`
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`create table if not exists public.workspace (id uuid primary key); insert into public.workspace (id) values ('${WS}'); insert into auth.users (id) values ('${ANA}');`)
    await runFile(db, SQL)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('at most three a reply, each once, and only the tools a step may use', async () => {
    expect(await attempt(db, put(0))).toBeNull()
    expect(await attempt(db, put(0))).toMatch(/duplicate key/)
    expect(await attempt(db, put(3))).toMatch(/check constraint/)
    expect(await attempt(db, put(1, 'send_email_draft'))).toMatch(/check constraint/)
    expect((await db.query('select status from public.mail_step')).rows).toEqual([{ status: 'offered' }])
  })
  it('is closed to a signed-in person’s own key, and goes with the workspace', async () => {
    await expect(asRole(db, 'authenticated', ANA, () => db.query('select * from public.mail_step'))).rejects.toThrow(/permission denied/)
    await db.exec(`delete from public.workspace where id = '${WS}'`)
    expect((await db.query('select 1 from public.mail_step')).rows).toEqual([])
  })
})

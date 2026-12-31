/**
 * Migration 732 (ai_job_wait, agent_run.fell_back_from), RUN on PGlite twice,
 * and its table rules asserted. Plus text checks that run everywhere.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js),
 * and are skipped otherwise (pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JOB_ENGINES } from '../catalog'
import { AI_JOB_WAIT_STATUSES, AI_JOB_WAIT_SUBJECTS } from '../wait-types'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, USAGE_BASE, USER_DEVICE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_732 = readFileSync(join(DIR, '732_ai_job_wait.sql'), 'utf8')
const FLAT = SQL_732.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const list = (xs: readonly string[]) => xs.map((s) => `'${s}'`).join(', ')

/** The engines before 737, which adds 'copilot' to each of this file's lists (migration-737.pglite.test.ts pins those to the code's). */
const BEFORE_737 = (values: readonly string[]) => values.filter((v) => v !== 'copilot')

// Made-up people and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'
const S1 = 'c1000000-0000-4000-8000-0000000000c1'
const S2 = 'c2000000-0000-4000-8000-0000000000c2'
const S3 = 'c3000000-0000-4000-8000-0000000000c3'

const insertWait = (user: string, device: string, subject: string, extra = '') =>
  `insert into public.ai_job_wait (user_id, job_key, device_id, subject_kind, subject_id, label, then_action, expires_at${extra ? ', ' + extra.split('=')[0] : ''})
   values ('${user}', 'computer_coding', '${device}', 'local_agent_session', '${subject}', 'Fix the build', 'skip', now() + interval '1 hour'${extra ? ', ' + extra.split('=')[1] : ''})`

describe('migration 732 (text checks)', () => {
  it('is the only 732, additive, in its own transaction, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 732)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|update public\.|alter column/i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  })

  it('its lists are the code’s', () => {
    expect(FLAT).toContain(`status in (${list(AI_JOB_WAIT_STATUSES)})`)
    expect(FLAT).toContain(`subject_kind in (${list(AI_JOB_WAIT_SUBJECTS)})`)
    expect(FLAT).toContain(`fell_back_from in (${list(BEFORE_737(JOB_ENGINES))})`)
    // C13: the engine the job was set to, the same list.
    expect(FLAT).toContain(`engine is null or engine in (${list(BEFORE_737(JOB_ENGINES))})`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 732 on PGlite (applied twice)', () => {
  let db: Db

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(USER_DEVICE)
    await db.exec(USAGE_BASE)
    await db.exec(`
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.user_device (user_id, id, name) values ('${ANA}', '${ANA_MAC}', 'Ana''s computer'), ('${BEN}', '${BEN_PC}', 'Ben''s PC');
    `)
    await runFile(db, SQL_732)
    // Twice: every statement guarded.
    await runFile(db, SQL_732)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('a wait names one of the person’s own computers, one row per thing waiting, known statuses', async () => {
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S1))).toBeNull()
    // The same session again.
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S1))).toMatch(/ai_job_wait_subject_key/)
    // Another person's computer.
    expect(await attempt(db, insertWait(ANA, BEN_PC, S2))).toMatch(/ai_job_wait_device_fkey/)
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S2, `status='done'`))).toMatch(/check/)
    // The engine the job was set to: one of the engines, or not said.
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S2, `engine='gpt'`))).toMatch(/check/)
    // Ended needs its resolved_at; waiting has none.
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S2, `status='ran'`))).toMatch(/ai_job_wait_resolved_check/)
    expect(await attempt(db, `update public.ai_job_wait set status = 'ran', resolved_at = now() where subject_id = '${S1}'`)).toBeNull()
    expect(await attempt(db, `update public.ai_job_wait set status = 'waiting' where subject_id = '${S1}'`)).toMatch(/ai_job_wait_resolved_check/)
    // Until is after since.
    expect(
      await attempt(
        db,
        `insert into public.ai_job_wait (user_id, job_key, device_id, subject_kind, subject_id, then_action, expires_at) values ('${ANA}', 'computer_coding', '${ANA_MAC}', 'local_agent_session', '${S3}', 'skip', now() - interval '1 minute')`,
      ),
    ).toMatch(/ai_job_wait_expires_check/)
  })

  it('the person reads only their own waits and writes none; the service role writes', async () => {
    await db.exec(insertWait(BEN, BEN_PC, S2))
    const mine = await asRole(db, 'authenticated', ANA, () => db.query<{ user_id: string }>('select user_id from public.ai_job_wait'))
    expect(mine.rows.length).toBeGreaterThan(0)
    expect(mine.rows.every((r) => r.user_id === ANA)).toBe(true)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, insertWait(ANA, ANA_MAC, S3)))).toMatch(/permission denied/)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `update public.ai_job_wait set status = 'cancelled', resolved_at = now()`))).toMatch(/permission denied/)
    expect(await asRole(db, 'anon', null, () => attempt(db, 'select 1 from public.ai_job_wait'))).toMatch(/permission denied/)
    expect(await asRole(db, 'service_role', null, () => attempt(db, insertWait(ANA, ANA_MAC, S3)))).toBeNull()
    // A conditional claim takes one row once: a second (a double click) finds none.
    const first = await asRole(db, 'service_role', null, () =>
      db.query<{ id: string }>(`update public.ai_job_wait set status = 'cancelled', resolved_at = now() where subject_id = '${S3}' and status = 'waiting' returning id`),
    )
    const second = await asRole(db, 'service_role', null, () =>
      db.query<{ id: string }>(`update public.ai_job_wait set status = 'fell_back', resolved_at = now() where subject_id = '${S3}' and status = 'waiting' returning id`),
    )
    expect(first.rows).toHaveLength(1)
    expect(second.rows).toHaveLength(0)
  })

  it('a wait records the engine its job was set to (C13)', async () => {
    const S5 = 'c5000000-0000-4000-8000-0000000000c5'
    expect(await attempt(db, insertWait(ANA, ANA_MAC, S5, `engine='claude_code'`))).toBeNull()
    const r = await db.query<{ engine: string }>(`select engine from public.ai_job_wait where subject_id = '${S5}'`)
    expect(r.rows[0].engine).toBe('claude_code')
  })

  it('a removed computer takes its waits with it', async () => {
    await db.exec(`delete from public.user_device where id = '${BEN_PC}'`)
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.ai_job_wait where user_id = '${BEN}'`)
    expect(left.rows[0].n).toBe(0)
  })

  it('agent_run.fell_back_from takes an engine, or nothing', async () => {
    expect(await attempt(db, `insert into public.agent_run (fell_back_from) values ('claude_code')`)).toBeNull()
    expect(await attempt(db, `insert into public.agent_run (fell_back_from) values (null)`)).toBeNull()
    expect(await attempt(db, `insert into public.agent_run (fell_back_from) values ('my_laptop')`)).toMatch(/agent_run_fell_back_from_check/)
  })
})

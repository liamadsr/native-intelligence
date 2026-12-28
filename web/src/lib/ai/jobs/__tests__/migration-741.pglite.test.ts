/**
 * Migration 741 (short jobs and meetings on the person's own coding agent:
 * own_agent_task and own_agent_task_add_call), RUN on PGlite twice, and its
 * rules asserted. Plus text checks that run everywhere.
 *
 * PGlite is not a dependency of this repository: the engine checks run only
 * where it resolves (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from './pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL_741 = readFileSync(join(DIR, '741_own_agent_task.sql'), 'utf8')
const FLAT = SQL_741.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people, workspaces and computers.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const TEAM = 'b1000000-0000-4000-8000-0000000000b1'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const TASK = 'c1000000-0000-4000-8000-0000000000c1'

const insertTask = (over: { id?: string; jobKey?: string; kind?: string; calls?: string } = {}) =>
  `insert into public.own_agent_task (${over.id ? 'id, ' : ''}user_id, workspace_id, device_id, job_key, kind, ${over.calls ? 'calls, ' : ''}expires_at)
   values (${over.id ? `'${over.id}', ` : ''}'${ANA}', '${TEAM}', '${ANA_MAC}', '${over.jobKey ?? 'drafts'}', '${over.kind ?? 'email_draft_reply'}', ${over.calls ? `'${over.calls}'::jsonb, ` : ''}now() + interval '5 minutes')`

describe('migration 741 (text checks)', () => {
  it('is the only 741, in its own transaction, guarded, additive, and reloads the schema', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 741)).toHaveLength(1)
    expect(FLAT).not.toMatch(/drop table|drop column|delete from|alter table public\.(?!own_agent_task )/i)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
  })

  it('no person reads or writes it: RLS on, no policy, the service role only', () => {
    expect(FLAT).toContain('alter table public.own_agent_task enable row level security;')
    expect(FLAT).toContain('revoke all on table public.own_agent_task from public, anon, authenticated;')
    expect(FLAT).toContain('revoke all on function public.own_agent_task_add_call(uuid, jsonb) from public, anon, authenticated;')
    expect(FLAT).not.toMatch(/create policy/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 741 on PGlite (applied twice)', () => {
  let db: Db

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec('create table if not exists public.workspace (id uuid primary key);')
    await db.exec(`insert into auth.users values ('${ANA}'); insert into public.workspace (id) values ('${TEAM}');`)
    await runFile(db, SQL_741)
    await runFile(db, SQL_741)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('takes a task with a job and a kind, and starts it with no calls', async () => {
    expect(await attempt(db, insertTask({ id: TASK }))).toBeNull()
    expect(await attempt(db, insertTask({ jobKey: 'Not a key' }))).toMatch(/job_key_check/)
    expect(await attempt(db, insertTask({ kind: 'no-dashes' }))).toMatch(/kind_check/)
    expect(await attempt(db, insertTask({ calls: '{}' }))).toMatch(/calls_check/)
    const row = await db.query<{ calls: unknown }>(`select calls from public.own_agent_task where id = '${TASK}'`)
    expect(row.rows[0].calls).toEqual([])
  })

  it('appends calls in order while the task is open, and none once it is closed', async () => {
    const add = async (n: number) => (await db.query<{ n: number | null }>(`select public.own_agent_task_add_call('${TASK}', '{"callId":"${n}"}'::jsonb) as n`)).rows[0].n
    expect(await add(1)).toBe(1)
    expect(await add(2)).toBe(2)
    await db.exec(`update public.own_agent_task set closed_at = now() where id = '${TASK}'`)
    expect(await add(3)).toBeNull()
    const row = await db.query<{ calls: unknown }>(`select calls from public.own_agent_task where id = '${TASK}'`)
    expect(row.rows[0].calls).toEqual([{ callId: '1' }, { callId: '2' }])
  })

  it('goes with its workspace', async () => {
    await db.exec(`delete from public.workspace where id = '${TEAM}'`)
    const left = await db.query<{ n: number }>('select count(*)::int as n from public.own_agent_task')
    expect(left.rows[0].n).toBe(0)
  })
})

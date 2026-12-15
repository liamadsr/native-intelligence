/**
 * Migration 729: public.ai_job_setting (docs/plans/models-and-jobs.md §2).
 * Text checks of the SQL file, and that its lists match the code's.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPUTER_ENGINES, IF_UNAVAILABLE, JOB_ENGINES, JOB_KEYS, WAIT_THEN } from '../catalog'
import { AGENT_MODEL_JOB } from '@/lib/ai/agent-model-store'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '729_ai_job_settings.sql'), 'utf8')
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
const FLAT = BODY.replace(/\s+/g, ' ')
const STATEMENTS = BODY.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')

/** The engines before 737, which adds 'copilot' to each of this file's lists (migration-737.pglite.test.ts pins those to the code's). */
const BEFORE_737 = (values: readonly string[]) => values.filter((v) => v !== 'copilot')

describe('migration 729 (text checks of the SQL file)', () => {
  it('is the only 729, holds no backslash, is its own transaction with a lock timeout, reloads the data API', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 729)).toHaveLength(1)
    expect(SQL).not.toContain('\\')
    expect(STATEMENTS[0]).toBe('begin')
    expect(STATEMENTS[1]).toBe("SET LOCAL lock_timeout = '5s'")
    expect(STATEMENTS.at(-1)).toBe('commit')
    expect(STATEMENTS).toContain("notify pgrst, 'reload schema'")
  })

  it('is additive and safe to run twice', () => {
    expect(BODY).not.toMatch(/drop table|alter table public\.(?!ai_job_setting)|delete from|update public\.|update auth\./i)
    expect(FLAT).toContain('create table if not exists public.ai_job_setting')
    expect(FLAT).toContain('drop policy if exists ai_job_setting_select_own on public.ai_job_setting')
  })

  it('has every column of the plan, keyed per person and job', () => {
    for (const col of ['user_id uuid not null references auth.users(id) on delete cascade', 'job_key text not null', 'engine text not null default \'ours\'', 'model text', 'effort text', 'device_id uuid', 'if_unavailable text', 'wait_minutes integer', 'wait_then text', 'updated_at timestamptz not null default now()']) {
      expect(FLAT).toContain(col)
    }
    expect(FLAT).toContain('primary key (user_id, job_key)')
    // Every catalog key passes the key check.
    const keyCheck = /job_key ~ '([^']+)'/.exec(FLAT)?.[1]
    expect(keyCheck).toBeTruthy()
    for (const key of JOB_KEYS) expect(new RegExp(keyCheck!).test(key), key).toBe(true)
  })

  it('its CHECK lists are the code\'s', () => {
    expect(FLAT).toContain(`engine in (${list(BEFORE_737(JOB_ENGINES))})`)
    expect(FLAT).toContain(`if_unavailable in (${list(IF_UNAVAILABLE)})`)
    expect(FLAT).toContain(`wait_then in (${list(WAIT_THEN)})`)
    expect(FLAT).toContain(`(engine in (${list(BEFORE_737(COMPUTER_ENGINES))})) = (device_id is not null)`)
    expect(FLAT).toContain('references public.user_device (user_id, id) on delete cascade')
    // A CASE: an OR of ANDs is NULL (so passes) when if_unavailable is null.
    expect(FLAT).toContain(
      "check ( case when if_unavailable = 'wait' then wait_minutes is not null and wait_then is not null else wait_minutes is null and wait_then is null end )",
    )
  })

  it('the person reads only their own; only the service role writes', () => {
    expect(BODY).toContain('alter table public.ai_job_setting enable row level security')
    expect(FLAT).toMatch(/create policy ai_job_setting_select_own on public\.ai_job_setting for select to authenticated using \(user_id = \(select auth\.uid\(\)\)\)/)
    expect(BODY).toContain('revoke all on table public.ai_job_setting from public, anon, authenticated')
    expect(BODY).toContain('grant select on table public.ai_job_setting to authenticated')
    expect(BODY).toContain('grant all on table public.ai_job_setting to service_role')
    expect(BODY).not.toMatch(/grant (insert|update|delete|all) on table public\.ai_job_setting to authenticated/)
  })

  it('copies nothing: the main agent\'s pick stays on the account, its one store', () => {
    expect(BODY).not.toMatch(/insert into public\.ai_job_setting/)
    expect(BODY).not.toContain('agent_model')
    expect(BODY).not.toContain(`'${AGENT_MODEL_JOB}'`)
  })

  it('says how to apply it, in which order, and where its number came from', () => {
    expect(SQL).toContain('HOW TO APPLY:')
    expect(SQL).toContain('WITHOUT --single-transaction')
    expect(SQL).toContain('PROD ORDER')
    expect(SQL).toContain('NUMBER: 729')
  })
})

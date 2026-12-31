/**
 * Migration 730: the usage ledger's columns (docs/plans/models-and-jobs.md §6).
 * Text checks of the SQL file, and that its lists match the code's.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { JOB_ENGINES, JOB_KEYS } from '../catalog'
import { JOB_PAYERS, JOB_PLACES, LEDGER_METADATA_KEYS } from '../usage'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '730_ai_usage_job_columns.sql'), 'utf8')
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
const FLAT = BODY.replace(/\s+/g, ' ')

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')

/** The engines before 737, which adds 'copilot' to each of this file's lists (migration-737.pglite.test.ts pins those to the code's). */
const BEFORE_737 = (values: readonly string[]) => values.filter((v) => v !== 'copilot')

describe('migration 730 (text checks of the SQL file)', () => {
  it('is the only 730 and holds no backslash', () => {
    const numbers = readdirSync(DIR).map((f) => Number(f.split('_')[0]))
    expect(numbers.filter((n) => n === 730)).toHaveLength(1)
    expect(SQL).not.toContain('\\')
  })

  it('never blocks the usage writes: a lock timeout, NOT VALID checks, a CONCURRENTLY index last and outside any transaction', () => {
    expect(FLAT).toMatch(/^\s*set lock_timeout = '5s';/)
    const checks = FLAT.match(/add constraint \w+ check \([^;]*?\) not valid/g) ?? []
    expect(checks).toHaveLength(6)
    expect(FLAT).not.toMatch(/validate constraint/i)
    const index = FLAT.indexOf('create index concurrently if not exists ai_usage_logs_user_created_job_idx')
    expect(index).toBeGreaterThan(0)
    expect(FLAT.slice(index)).not.toMatch(/;\s*\S/) // the last statement
    expect(FLAT.lastIndexOf('commit;')).toBeLessThan(index)
    expect((FLAT.match(/\bbegin;/g) ?? []).length).toBe((FLAT.match(/\bcommit;/g) ?? []).length)
    expect(FLAT).toContain('reset lock_timeout')
  })

  it('is additive and safe to run twice', () => {
    expect(BODY).not.toMatch(/drop table|drop column|delete from|update public\.|alter column/i)
    for (const col of ['job_key text', 'engine text', 'place text', 'device_id uuid', 'payer text', 'fell_back_from text']) {
      expect(FLAT).toContain(`add column if not exists ${col}`)
    }
    expect(FLAT).toContain('alter table public.agent_run add column if not exists job_key text')
    expect((FLAT.match(/if not exists \(select 1 from pg_constraint where conname = /g) ?? []).length).toBe(6)
    expect(FLAT).toContain('drop trigger if exists ai_usage_logs_ledger on public.ai_usage_logs')
    expect(FLAT).not.toMatch(/create (function|trigger) (?!or replace)(?!ai_usage_logs_ledger)/)
  })

  it('its lists are the code’s', () => {
    expect(FLAT).toContain(`engine is null or engine in (${list(BEFORE_737(JOB_ENGINES))})`)
    expect(FLAT).toContain(`fell_back_from is null or fell_back_from in (${list(BEFORE_737(JOB_ENGINES))})`)
    expect(FLAT).toContain(`place is null or place in (${list(JOB_PLACES)})`)
    expect(FLAT).toContain(`payer is null or payer in (${list(JOB_PAYERS)})`)
    expect(FLAT).toContain(`v in (${list(BEFORE_737(JOB_ENGINES))})`)
    expect(FLAT).toContain(`v in (${list(JOB_PLACES)})`)
    expect(FLAT).toContain(`v in (${list(JOB_PAYERS)})`)
    expect(FLAT).toContain("job_key is null or job_key ~ '^[a-z][a-z0-9_]{1,63}$'")
    for (const key of JOB_KEYS) expect(key).toMatch(/^[a-z][a-z0-9_]{1,63}$/)
  })

  it('the trigger copies exactly the metadata keys the code writes', () => {
    for (const key of LEDGER_METADATA_KEYS) expect(FLAT).toContain(`v := m ->> '${key}'`)
    expect(FLAT).toContain('before insert on public.ai_usage_logs for each row execute function public.ai_usage_logs_ledger_from_metadata()')
  })

  it('the read functions are for the service role only', () => {
    for (const fn of ['ai_usage_cost_by_job(uuid, timestamptz)', 'ai_usage_activity(uuid, timestamptz, integer)']) {
      expect(FLAT).toContain(`revoke all on function public.${fn} from public, anon, authenticated`)
      expect(FLAT).toContain(`grant execute on function public.${fn} to service_role`)
    }
    expect(FLAT).toContain("notify pgrst, 'reload schema'")
  })
})

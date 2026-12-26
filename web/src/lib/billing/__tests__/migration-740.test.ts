/**
 * Migration 740's text: the switch ships off, only the service role reaches it,
 * and its lists and words match the app's. What it does is checked against a
 * database by supabase/tests/740_open_signup.sql.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DISPOSABLE_EMAIL_DOMAINS, DISPOSABLE_EMAIL_MESSAGE, FREE_EMAIL_DOMAINS } from '@/lib/auth/work-email'
import { OPEN_TRIAL_LIMIT_REASON, OPEN_TRIAL_REASON } from '../open-trial'

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/740_open_signup.sql'), 'utf8')

describe('migration 740', () => {
  it('ships switched off', () => {
    expect(sql).toMatch(/enabled\s+boolean not null default false/)
    expect(sql).toContain('insert into public.open_signup (id) values (true) on conflict (id) do nothing;')
    expect(sql.replace(/^--.*$/gm, '')).not.toMatch(/update public\.open_signup\b/i)
  })

  it('refuses the same throwaway domains as the form, in the same words', () => {
    const list = sql.match(/function public\.is_disposable_email_domain[\s\S]*?array\[([\s\S]*?)\]/)![1]!
    expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...DISPOSABLE_EMAIL_DOMAINS].sort())
    for (const domain of DISPOSABLE_EMAIL_DOMAINS) expect(FREE_EMAIL_DOMAINS.has(domain), domain).toBe(true)
    expect(sql).toContain(DISPOSABLE_EMAIL_MESSAGE.replace(/'/g, "''"))
  })

  it('answers with the reasons the app knows', () => {
    expect(sql).toContain(`'${OPEN_TRIAL_REASON}'`)
    expect(sql).toContain(`'${OPEN_TRIAL_LIMIT_REASON}'`)
  })

  it('keeps both tables and the start to the service role', () => {
    for (const table of ['open_signup', 'open_trial']) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`)
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated;`)
    }
    expect(sql).toContain('revoke execute on function public.start_open_trial(uuid) from public, anon, authenticated;')
  })
})

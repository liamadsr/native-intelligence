/**
 * Migration 746's text: a free account is refused before any credit or grant,
 * only the service role gives one, and its reason is the app's. What it does is
 * checked against a database by supabase/tests/746_free_account.sql.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FREE_ACCOUNT_REASON } from '../free-account'

const read = (name: string) => readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8')
const sql = read('746_free_account.sql')
const gate = (s: string) => s.slice(s.search(/create or replace function public\.check_ai_usage_limit/i), s.search(/revoke all on function public\.check_ai_usage_limit/i))

describe('migration 746', () => {
  it('refuses a free account, under the reason the app knows, before credits and grants', () => {
    const at = sql.indexOf(`SELECT false, '${FREE_ACCOUNT_REASON}'::TEXT`)
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(sql.indexOf("'trial_end_override'"))
    expect(at).toBeLessThan(sql.indexOf("'using_credits'"))
  })

  it('leaves the ways that win over it first: an override, staff, a subscription, a ChatGPT plan', () => {
    const body = gate(sql)
    const at = body.indexOf(`'${FREE_ACCOUNT_REASON}'`)
    for (const earlier of ['admin_override = true', "'liam@dial8.ai'", 'FROM subscriptions s', 'chatgpt_connection']) expect(body.indexOf(earlier), earlier).toBeLessThan(at)
  })

  it('no longer has the trial', () => {
    expect(gate(read('740_open_signup.sql'))).toContain("'open_trial'")
    expect(gate(sql)).not.toContain("'open_trial'")
  })

  it('keeps the table, the start and the check to the service role', () => {
    expect(sql).toContain('alter table public.free_account enable row level security;')
    expect(sql).toContain('revoke all on table public.free_account from public, anon, authenticated;')
    for (const fn of ['start_free_account', 'is_free_account']) expect(sql).toContain(`revoke execute on function public.${fn}(uuid) from public, anon, authenticated;`)
  })
})

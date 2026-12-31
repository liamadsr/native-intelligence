/**
 * Migration 746 on a real Postgres engine (PGlite, where PGLITE_MODULE points
 * at one; skipped otherwise): applied twice over the few tables it reads, then
 * who gets a free account and what the usage gate answers for them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadPglite, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const PGlite = await loadPglite()
const migration = readFileSync(join(process.cwd(), 'supabase/migrations/746_free_account.sql'), 'utf8')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [JO, TWIN, UNCONFIRMED, THROWAWAY, LAPSED, TRIAL, NOBODY] = [1, 2, 3, 4, 5, 6, 7].map(id)

const BEFORE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.ai_plan_definitions (id text primary key, display_name text, is_default boolean, purchase_action text, monthly_cost_limit_usd numeric, monthly_token_limit int, max_requests_per_day int);
insert into public.ai_plan_definitions values ('none', 'No plan', true, null, 0, null, null), ('seat', 'Native Intelligence', false, 'subscription', 50, null, null);
create table public.ai_user_plans (user_id uuid, plan_id text, is_active boolean default true, admin_override boolean default false, current_period_cost_usd numeric default 0, current_period_tokens int default 0, current_period_requests int default 0, usage_reset_date timestamptz default now() + interval '1 month', updated_at timestamptz);
create table public.ai_user_credits (user_id uuid, balance_usd numeric);
create table public.ai_usage_logs (user_id uuid, created_at timestamptz default now());
create table public.subscriptions (user_id uuid, status text, current_period_end timestamptz, cancel_at_period_end boolean default false);
create table public.chatgpt_connection (user_id uuid, status text, plan_enabled boolean);
create table public.demo_workspace (workspace_id uuid, ai_cap_usd numeric, ai_spend_usd numeric, spend_month date, created_at timestamptz default now());
create table public.member (user_id uuid, workspace_id uuid, role text);
create table public.open_signup (enabled boolean);
insert into public.open_signup values (true);
create table public.open_trial (user_id uuid references auth.users(id) on delete set null, mailbox_hash text unique, started_at timestamptz default now());
create function public.is_disposable_email_domain(d text) returns boolean language sql immutable as $$ select d = 'mailinator.com' $$;
create function public.signup_mailbox(e text) returns text language sql immutable as $$ select replace(split_part(split_part(lower(e), '@', 1), '+', 1), '.', '') || '@' || split_part(lower(e), '@', 2) $$;
insert into auth.users (id, email, email_confirmed_at) values
  ('${JO}', 'jo.doe@gmail.com', now()), ('${TWIN}', 'jodoe+two@gmail.com', now()), ('${UNCONFIRMED}', 'un@example.com', null),
  ('${THROWAWAY}', 'a@mailinator.com', now()), ('${LAPSED}', 'lapsed@example.com', now()), ('${TRIAL}', 'trial@example.com', now()), ('${NOBODY}', 'nobody@example.com', now());
insert into public.open_trial (user_id, mailbox_hash) values ('${TRIAL}', encode(sha256(convert_to('trial@example.com', 'UTF8')), 'hex')), (null, 'gone');
insert into public.subscriptions values ('${LAPSED}', 'canceled', now() - interval '30 days');
`

describe.skipIf(!PGlite)('migration 746 on Postgres', () => {
  let db: Db
  const one = async <T,>(sql: string) => (await db.query<T>(sql)).rows[0]
  const start = async (u: string) => (await one<{ r: string }>(`select public.start_free_account('${u}') r`)).r
  const check = (u: string, plan = true) => one<{ allowed: boolean; reason: string }>(`select allowed, reason from public.check_ai_usage_limit('${u}', ${plan})`)
  const isFree = async (u: string) => (await one<{ r: boolean }>(`select public.is_free_account('${u}') r`)).r

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(BEFORE)
    await db.exec(migration)
    await db.exec(migration)
  }, 60_000)
  afterAll(() => db?.close())

  it('gives one per confirmed mailbox, and never to a throwaway address', async () => {
    expect(await start(JO)).toBe('started')
    expect(await start(JO)).toBe('started')
    expect(await start(TWIN)).toBe('used')
    expect(await start(UNCONFIRMED)).toBe('unconfirmed')
    expect(await start(THROWAWAY)).toBe('throwaway')
    expect(await start(LAPSED)).toBe('started')
    await db.exec('update public.open_signup set enabled = false')
    expect(await start(NOBODY)).toBe('off')
    expect(await start(JO)).toBe('started')
    await db.exec('update public.open_signup set enabled = true')
  })

  it('turns a trial into a free account', async () => {
    expect((await one<{ n: number }>('select count(*)::int n from public.free_account where user_id = \'' + TRIAL + '\'')).n).toBe(1)
    expect(await check(TRIAL)).toEqual({ allowed: false, reason: 'free_account' })
  })

  it('is never allowed our AI: not in a year, not with credits, not with a granted period', async () => {
    await db.exec(`update public.free_account set started_at = now() - interval '1 year' where user_id = '${JO}'`)
    expect(await check(JO)).toEqual({ allowed: false, reason: 'free_account' })
    expect(await check(JO, false)).toEqual({ allowed: false, reason: 'free_account' })
    await db.exec(`insert into public.ai_user_credits values ('${JO}', 100)`)
    await db.exec(`update auth.users set raw_user_meta_data = jsonb_build_object('trial_end_override', (now() + interval '1 year')::text) where id = '${JO}'`)
    expect(await check(JO)).toEqual({ allowed: false, reason: 'free_account' })
    expect(await isFree(JO)).toBe(true)
  })

  it('gives way to a subscription and to a ChatGPT plan, and comes back when they end', async () => {
    await db.exec(`insert into public.subscriptions values ('${LAPSED}', 'active', now() + interval '20 days')`)
    expect(await check(LAPSED)).toEqual({ allowed: true, reason: 'within_limits' })
    expect(await isFree(LAPSED)).toBe(false)
    await db.exec(`update public.subscriptions set status = 'canceled' where user_id = '${LAPSED}'`)
    expect(await isFree(LAPSED)).toBe(true)
    await db.exec(`insert into public.chatgpt_connection values ('${LAPSED}', 'active', true)`)
    expect(await check(LAPSED)).toEqual({ allowed: true, reason: 'chatgpt_plan' })
    expect(await isFree(LAPSED)).toBe(false)
  })

  it('leaves everyone else as they were', async () => {
    expect(await check(NOBODY)).toEqual({ allowed: false, reason: 'subscription_required' })
    expect(await isFree(NOBODY)).toBe(false)
  })

  it('tells a person about their own only', async () => {
    const mine = async (u: string) => {
      await db.exec(`select set_config('test.uid', '${u}', false)`)
      return (await one<{ r: boolean }>('select public.my_free_account() r')).r
    }
    expect(await mine(JO)).toBe(true)
    expect(await mine(NOBODY)).toBe(false)
  })
})

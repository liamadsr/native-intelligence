/**
 * Migration 749 on a real Postgres engine (PGlite, where PGLITE_MODULE points
 * at one; skipped otherwise): applied twice over the tables it touches, then
 * which plan a Stripe price leads to, when a month's AI starts again, what a
 * credit buys and how a price is saved.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadPglite, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const PGlite = await loadPglite()
const migration = readFileSync(join(process.cwd(), 'supabase/migrations/749_plans_and_prices.sql'), 'utf8')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [FREE_PLAN, OLD_PLAN, BYOK_PLAN] = [901, 902, 903].map(id)
const [GIVEN, OLD_PAYER, JO, SAM, YEARLY, LATE, FREEBIE, CREDITS, STAFF, UNKNOWN] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id)

const BEFORE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create table public.ai_plan_definitions (
  id uuid primary key default gen_random_uuid(), name text not null unique, display_name text not null,
  monthly_cost_limit_usd numeric(10,2), monthly_token_limit int, max_requests_per_day int, is_default boolean not null default false,
  updated_at timestamptz not null default now(), description text, feature_highlights text[] not null default '{}', cta_label text,
  sort_order int not null default 0, is_visible boolean not null default true, purchase_action text, stripe_price_id text);
insert into public.ai_plan_definitions (id, name, display_name, monthly_cost_limit_usd, is_default, purchase_action, stripe_price_id, sort_order) values
  ('${FREE_PLAN}', 'free', 'Free', 1, true, null, null, 10), ('${BYOK_PLAN}', 'pro', 'Bring Your Own Key', 25, false, 'byok_unlock', null, 20),
  ('${OLD_PLAN}', 'subscriber', 'Pro', null, false, 'subscription', 'price_old', 30);
create table public.ai_user_plans (
  id uuid primary key default gen_random_uuid(), user_id uuid not null unique, plan_id uuid not null references public.ai_plan_definitions(id),
  usage_reset_date timestamptz not null default date_trunc('month', now()) + interval '1 month',
  current_period_cost_usd numeric(12,8) not null default 0, current_period_tokens int not null default 0, current_period_requests int not null default 0,
  is_active boolean not null default true, updated_at timestamptz not null default now(), admin_override boolean not null default false);
create table public.ai_user_credits (user_id uuid primary key, stripe_customer_id text, balance_usd numeric(12,4) not null default 0,
  lifetime_granted_usd numeric(12,4) not null default 0, lifetime_consumed_usd numeric(12,4) not null default 0, updated_at timestamptz not null default now());
create table public.ai_usage_logs (id uuid primary key default gen_random_uuid(), user_id uuid, provider text, model text, feature text, input_tokens int, output_tokens int,
  estimated_cost_usd numeric, cost_source text, request_duration_ms int, edge_function text, metadata jsonb, audio_seconds int, created_at timestamptz default now());
create table public.ai_credit_ledger (id uuid primary key default gen_random_uuid(), user_id uuid, amount_usd numeric(12,6), kind text, idempotency_key text unique, usage_log_id uuid);
create table public.ai_model_costs (id uuid, provider text, model text, input_cost_per_million numeric, output_cost_per_million numeric, cost_per_audio_minute numeric, effective_until timestamptz);
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, stripe_subscription_id text not null unique, stripe_customer_id text,
  status text not null default 'active' constraint subscriptions_status_check check (status in ('active', 'past_due', 'canceled', 'incomplete', 'trialing')), current_period_start timestamptz, current_period_end timestamptz, cancel_at_period_end boolean default false, created_at timestamptz default now());
create table public.chatgpt_connection (user_id uuid, status text, plan_enabled boolean);
create table public.demo_workspace (workspace_id uuid, ai_cap_usd numeric, ai_spend_usd numeric, spend_month date, created_at timestamptz default now());
create table public.member (user_id uuid, workspace_id uuid, role text);
create table public.free_account (user_id uuid);
create table public.open_trial (user_id uuid, ends_at timestamptz);
insert into auth.users (id, email) select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n = 9 then 'liam@dial8.ai' else 'person' || n || '@example.com' end from generate_series(1, 10) n;
insert into public.subscriptions (user_id, stripe_subscription_id, current_period_end) values
  ('${GIVEN}', 'granted_1', null), ('${OLD_PAYER}', 'sub_old', now() + interval '10 days');
insert into public.ai_user_credits (user_id, balance_usd) values ('${CREDITS}', 5);
`

type Check = { allowed: boolean; reason: string; plan_name: string; cost_used: string; cost_limit: string | null }

describe.skipIf(!PGlite)('migration 749 on Postgres', () => {
  let db: Db
  const one = async <T,>(sql: string) => (await db.query<T>(sql)).rows[0]
  const check = (u: string) => one<Check>(`select allowed, reason, plan_name, cost_used, cost_limit from public.check_ai_usage_limit('${u}', true)`)
  const planOf = async (u: string) => (await one<{ n: string }>(`select p.name n from public.ai_plan_definitions p where p.id = public.subscription_plan_id('${u}')`))?.n ?? null
  const spend = (u: string, usd: number) => one<{ overage_usd: string; new_balance_usd: string }>(`select overage_usd, new_balance_usd from public.log_ai_usage('${u}', 'claude', 'm', 'chat', 1, 1, null, null, null, ${usd})`)
  const usage = (u: string) => one<{ used: number; next: string }>(`select current_period_cost_usd::float used, usage_reset_date::text next from public.ai_user_plans where user_id = '${u}'`)
  const subscribe = (u: string, sub: string, price: string, period = "now(), now() + interval '1 month'") =>
    db.exec(`insert into public.subscriptions (user_id, stripe_subscription_id, stripe_price_id, current_period_start, current_period_end)
      values ('${u}', '${sub}', '${price}', ${period});
      select public.sync_user_plan('${u}')`)

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(BEFORE)
    await db.exec(migration)
    // Every plan and interval gets the Stripe price an admin would make.
    await db.exec(`update public.plan_prices r set stripe_price_id = replace(p.name, 'plan_', 'price_') || '_' || r.interval
      from public.ai_plan_definitions p where p.id = r.plan_id and r.active`)
    await db.exec(migration)
  }, 60_000)
  afterAll(() => db?.close())

  it('has the four plans with their limits, one active price for each interval, and the old price kept', async () => {
    const { rows } = await db.query(`select p.name, p.display_name, p.monthly_cost_limit_usd::float cap, p.trial_days,
      (select string_agg(r.interval || ' ' || r.amount_cents, ', ' order by r.interval) from public.plan_prices r where r.plan_id = p.id and r.active) prices
      from public.ai_plan_definitions p where p.is_visible and p.name <> 'pro' order by p.sort_order`)
    expect(rows).toEqual([
      { name: 'free', display_name: 'Free', cap: 1, trial_days: 0, prices: null },
      { name: 'plan_pro', display_name: 'Pro', cap: 15, trial_days: 0, prices: 'month 3800' },
      { name: 'plan_business', display_name: 'Business', cap: 45, trial_days: 0, prices: 'month 8800, year 93600' },
      { name: 'plan_max', display_name: 'Max', cap: 150, trial_days: 0, prices: 'month 21800, year 237600' },
    ])
    expect(await one(`select amount_cents, active from public.plan_prices where stripe_price_id = 'price_old'`)).toEqual({ amount_cents: 9900, active: false })
  })

  it('keeps today’s terms for access given for free, the old price and the owner', async () => {
    for (const u of [GIVEN, OLD_PAYER]) expect(await planOf(u)).toBe('subscriber')
    for (const u of [GIVEN, OLD_PAYER, STAFF]) expect(await check(u)).toMatchObject({ allowed: true, reason: 'within_limits', plan_name: 'Early access', cost_limit: null })
    // Access given after this one goes there too.
    await db.exec(`insert into public.subscriptions (user_id, stripe_subscription_id) values ('${FREEBIE}', 'granted_invite_2')`)
    expect(await planOf(FREEBIE)).toBe('subscriber')
    // And so does a row the code before this one wrote, with no price on it.
    expect((await one<{ n: number }>(`select count(*)::int n from public.ai_plan_definitions where purchase_action = 'subscription'`)).n).toBe(1)
  })

  it.each([
    ['price_pro_month', 'Pro', 15],
    ['price_business_month', 'Business', 45],
    ['price_business_year', 'Business', 45],
    ['price_max_month', 'Max', 150],
    ['price_max_year', 'Max', 150],
    ['price_old', 'Early access', null],
  ])('%s leads to %s and its limit', async (price, name, cap) => {
    await db.exec(`delete from public.subscriptions where user_id = '${JO}'`)
    await subscribe(JO, 'sub_jo', price)
    const got = await check(JO)
    expect(got.plan_name).toBe(name)
    expect(got.cost_limit === null ? null : Number(got.cost_limit)).toBe(cap)
    expect((await one<{ n: string }>(`select p.display_name n from public.ai_user_plans u join public.ai_plan_definitions p on p.id = u.plan_id where u.user_id = '${JO}'`)).n).toBe(name)
  })

  it('can write down every status Stripe has', async () => {
    for (const status of ['past_due', 'unpaid', 'paused', 'incomplete_expired', 'canceled']) {
      await db.exec(`insert into public.subscriptions (user_id, stripe_subscription_id, status) values ('${UNKNOWN}', 'sub_any_status', '${status}')
        on conflict (stripe_subscription_id) do update set status = excluded.status`)
    }
    await db.exec(`delete from public.subscriptions where stripe_subscription_id = 'sub_any_status'`)
  })

  it('sets the date the AI starts again when they pay, before the first message', async () => {
    await db.exec(`delete from public.subscriptions where user_id = '${JO}'; delete from public.ai_user_plans where user_id = '${JO}'`)
    await subscribe(JO, 'sub_jo', 'price_max_year', "now(), now() + interval '1 year'")
    const { days } = await one<{ days: number }>(`select extract(day from usage_reset_date - now())::int days from public.ai_user_plans where user_id = '${JO}'`)
    expect(days).toBeGreaterThanOrEqual(27)
    expect(days).toBeLessThanOrEqual(31)
  })

  it('keeps the plan they had when Stripe names a price nobody knows', async () => {
    await db.exec(`delete from public.subscriptions where user_id = '${JO}'`)
    await subscribe(JO, 'sub_jo', 'price_max_month')
    await db.exec(`update public.subscriptions set stripe_price_id = 'price_strange' where user_id = '${JO}'`)
    expect(await planOf(JO)).toBe('plan_max')
    // Nobody's first subscription is unlimited because of it.
    await subscribe(UNKNOWN, 'sub_unknown', 'price_strange')
    expect(await planOf(UNKNOWN)).toBe('plan_pro')
  })

  it('keeps what was used when the plan or its dates change', async () => {
    await subscribe(SAM, 'sub_sam', 'price_pro_month')
    await spend(SAM, 12)
    await db.exec(`update public.subscriptions set stripe_price_id = 'price_business_month' where user_id = '${SAM}'; select public.sync_user_plan('${SAM}')`)
    expect(await check(SAM)).toMatchObject({ plan_name: 'Business', allowed: true })
    expect((await usage(SAM)).used).toBe(12)
    // Monthly to yearly starts a new period today.
    await db.exec(`update public.subscriptions set stripe_price_id = 'price_business_year', current_period_start = now(), current_period_end = now() + interval '1 year' where user_id = '${SAM}'`)
    // The AI that would have started again tomorrow still does.
    await db.exec(`update public.ai_user_plans set usage_reset_date = now() + interval '1 day' where user_id = '${SAM}'`)
    await check(SAM)
    await spend(SAM, 1)
    expect((await usage(SAM)).used).toBe(13)
    expect((await one<{ ok: boolean }>(`select usage_reset_date < now() + interval '2 days' ok from public.ai_user_plans where user_id = '${SAM}'`)).ok).toBe(true)
    await db.exec(`update public.subscriptions set stripe_price_id = 'price_pro_month', current_period_end = now() + interval '1 month' where user_id = '${SAM}'; select public.sync_user_plan('${SAM}')`)
    await spend(SAM, 2)
    expect(await check(SAM)).toMatchObject({ plan_name: 'Pro', allowed: false, reason: 'cost_limit_exceeded' })
  })

  it('starts a yearly plan’s AI again every month, on the day it began', async () => {
    await subscribe(YEARLY, 'sub_year', 'price_max_year', "now() - interval '40 days', now() - interval '40 days' + interval '1 year'")
    const dates = await one<{ ok: boolean }>(`select public.next_ai_reset('${YEARLY}') = (((current_period_start at time zone 'UTC') + interval '2 months') at time zone 'UTC') ok from public.subscriptions where user_id = '${YEARLY}'`)
    expect(dates.ok).toBe(true)
    await spend(YEARLY, 150)
    expect(await check(YEARLY)).toMatchObject({ allowed: false, reason: 'cost_limit_exceeded' })
    // A month later.
    await db.exec(`update public.ai_user_plans set usage_reset_date = now() - interval '1 minute' where user_id = '${YEARLY}'`)
    expect(await check(YEARLY)).toMatchObject({ allowed: true, reason: 'within_limits' })
    expect((await usage(YEARLY)).used).toBe(0)
    // And once only.
    await spend(YEARLY, 3)
    await check(YEARLY)
    expect((await usage(YEARLY)).used).toBe(3)
  })

  it('gives no new month while a payment is late, and one when it is paid', async () => {
    await subscribe(LATE, 'sub_late', 'price_pro_month')
    await spend(LATE, 15)
    await db.exec(`update public.subscriptions set status = 'past_due' where user_id = '${LATE}'; select public.sync_user_plan('${LATE}');
      update public.ai_user_plans set usage_reset_date = now() - interval '1 minute' where user_id = '${LATE}'`)
    expect(await check(LATE)).toMatchObject({ plan_name: 'Pro', allowed: false })
    await db.exec(`update public.subscriptions set status = 'active', current_period_end = now() + interval '1 month' where user_id = '${LATE}'`)
    expect(await check(LATE)).toMatchObject({ plan_name: 'Pro', allowed: true })
    await db.exec(`update public.subscriptions set status = 'canceled' where user_id = '${LATE}'; select public.sync_user_plan('${LATE}')`)
    expect((await one<{ n: string }>(`select p.name n from public.ai_user_plans u join public.ai_plan_definitions p on p.id = u.plan_id where u.user_id = '${LATE}'`)).n).toBe('free')
  })

  // What is held back of this month, and the limit the gate goes by.
  const month = async (u: string) => ({ limit: Number((await check(u)).cost_limit), held: Number((await one<{ h: string }>(`select held_back_usd h from public.ai_user_plans where user_id = '${u}'`)).h) })
  const move = (u: string, price: string) => db.exec(`update public.subscriptions set stripe_price_id = '${price}' where user_id = '${u}'; select public.sync_user_plan('${u}')`)
  const clear = (u: string) => db.exec(`delete from public.subscriptions where user_id = '${u}'; delete from public.ai_user_plans where user_id = '${u}'`)
  /** A month with this much of it left. */
  const inMonth = (u: string, sub: string, price: string, left: string) => subscribe(u, sub, price, `now() + interval '${left}' - interval '1 month', now() + interval '${left}'`)

  it('gives a move up the extra AI for the share of the month that’s left', async () => {
    await clear(JO)
    await inMonth(JO, 'sub_jo', 'price_pro_month', '3 days')
    await spend(JO, 14)
    await move(JO, 'price_business_month')
    // Three days of a month of 28 to 31: about a tenth of the 30 dollars between them.
    const late = await month(JO)
    expect(late.limit).toBeGreaterThanOrEqual(15 + (30 * 3) / 31 - 0.02)
    expect(late.limit).toBeLessThanOrEqual(15 + (30 * 3) / 28 + 0.02)
    // The same limit decides what is paid with credits, and when it stops.
    expect(Number((await spend(JO, 10)).overage_usd)).toBeCloseTo((24 - late.limit) * 1.25, 1)
    expect(await check(JO)).toMatchObject({ allowed: false, reason: 'cost_limit_exceeded' })
    // Up again: the days left of that step too. Said twice, it is counted once.
    await move(JO, 'price_max_month')
    const max = await month(JO)
    expect(max.limit - late.limit).toBeCloseTo((105 * (late.limit - 15)) / 30, 0)
    await db.exec(`select public.sync_user_plan('${JO}')`)
    expect(await month(JO)).toEqual(max)
    // Moving down never leaves more than the smaller plan's month.
    await move(JO, 'price_pro_month')
    expect(await month(JO)).toEqual({ limit: 15, held: 0 })
    // The next month is whole.
    await move(JO, 'price_max_month')
    await db.exec(`update public.subscriptions set current_period_end = now() + interval '1 month' where user_id = '${JO}';
      update public.ai_user_plans set usage_reset_date = now() - interval '1 minute' where user_id = '${JO}'`)
    expect(await month(JO)).toEqual({ limit: 150, held: 0 })
  })

  it('gives nearly all of it on the first day, all of it to someone who starts paying, and to a plan an admin gives', async () => {
    await clear(JO)
    await db.exec(`insert into public.ai_user_plans (user_id, plan_id, usage_reset_date) values ('${JO}', '${FREE_PLAN}', now() + interval '2 days')`)
    await subscribe(JO, 'sub_jo', 'price_business_month')
    expect(await month(JO)).toEqual({ limit: 45, held: 0 })
    await move(JO, 'price_max_month')
    expect((await month(JO)).limit).toBeGreaterThan(149.9)

    await clear(JO)
    await inMonth(JO, 'sub_jo', 'price_pro_month', '2 days')
    await db.exec(`update public.ai_user_plans set admin_override = true, plan_id = (select id from public.ai_plan_definitions where name = 'plan_max') where user_id = '${JO}'`)
    expect(await month(JO)).toEqual({ limit: 150, held: 0 })
  })

  it('never reads a move up with the whole month, even before the plan is written down', async () => {
    await clear(JO)
    await inMonth(JO, 'sub_jo', 'price_pro_month', '1 day')
    await db.exec(`update public.subscriptions set stripe_price_id = 'price_max_month' where user_id = '${JO}'`)
    expect((await month(JO)).limit).toBeLessThan(21)
  })

  it('keeps the share through a move to yearly, and gives a whole month when nothing was used', async () => {
    await clear(JO)
    await inMonth(JO, 'sub_jo', 'price_pro_month', '3 days')
    await spend(JO, 5)
    const toYearly = `update public.subscriptions set stripe_price_id = 'price_business_year', current_period_start = now(), current_period_end = now() + interval '1 year' where user_id = '${JO}'; select public.sync_user_plan('${JO}')`
    await db.exec(toYearly)
    expect((await month(JO)).limit).toBeLessThan(19)
    await clear(JO)
    await inMonth(JO, 'sub_jo', 'price_pro_month', '3 days')
    await db.exec(toYearly)
    expect(await month(JO)).toEqual({ limit: 45, held: 0 })
  })

  it('opens the new month when the renewal is paid, not when Stripe starts the period', async () => {
    await clear(LATE)
    await subscribe(LATE, 'sub_late', 'price_pro_month')
    await db.exec(`update public.subscriptions set paid_through = current_period_end where user_id = '${LATE}'`)
    await spend(LATE, 15)
    // The new period has begun, "active", and its bill is still open.
    await db.exec(`update public.subscriptions set paid_through = now() - interval '1 minute' where user_id = '${LATE}';
      update public.ai_user_plans set usage_reset_date = now() - interval '1 minute' where user_id = '${LATE}'`)
    expect(await check(LATE)).toMatchObject({ allowed: false, reason: 'cost_limit_exceeded' })
    await db.exec(`select public.reset_expired_ai_user_plans()`)
    expect((await usage(LATE)).used).toBe(15)
    // The card is refused, and Stripe tries for days.
    await db.exec(`update public.subscriptions set status = 'past_due' where user_id = '${LATE}'; select public.sync_user_plan('${LATE}')`)
    expect(await check(LATE)).toMatchObject({ allowed: false })
    // Paid.
    await db.exec(`update public.subscriptions set status = 'active', paid_through = current_period_end where user_id = '${LATE}'; select public.sync_user_plan('${LATE}')`)
    expect(await check(LATE)).toMatchObject({ plan_name: 'Pro', allowed: true })
    expect(await usage(LATE)).toMatchObject({ used: 0 })
  })

  it('leaves what was left of the old month while a renewal waits', async () => {
    await clear(LATE)
    await subscribe(LATE, 'sub_late', 'price_pro_month')
    await spend(LATE, 10)
    await db.exec(`update public.subscriptions set paid_through = now() - interval '1 minute' where user_id = '${LATE}';
      update public.ai_user_plans set usage_reset_date = now() - interval '1 minute' where user_id = '${LATE}'`)
    expect(await check(LATE)).toMatchObject({ allowed: true })
    await spend(LATE, 5)
    expect(await check(LATE)).toMatchObject({ allowed: false })
  })

  it('spends old credits at cost and new ones at cost plus the percentage', async () => {
    await subscribe(CREDITS, 'sub_credits', 'price_pro_month')
    await spend(CREDITS, 15)
    // Five dollars bought before 749, ten after it.
    await db.exec(`update public.ai_user_credits set balance_usd = balance_usd + 10 where user_id = '${CREDITS}'`)
    expect(Number((await spend(CREDITS, 4)).new_balance_usd)).toBe(11)
    // One dollar at cost, then four at 25% more.
    const last = await spend(CREDITS, 5)
    expect(Number(last.overage_usd)).toBe(6)
    expect(Number(last.new_balance_usd)).toBe(5)
    expect(await check(CREDITS)).toMatchObject({ allowed: true, reason: 'using_credits' })
    expect(Number((await one<{ s: string }>(`select sum(amount_usd) s from public.ai_credit_ledger where user_id = '${CREDITS}'`)).s)).toBe(-10)
  })

  it('saves a price in one step: people paying keep theirs, or are written down to be moved', async () => {
    const business = (await one<{ id: string }>(`select id from public.ai_plan_definitions where name = 'plan_business'`)).id
    await db.exec(`delete from public.subscriptions where user_id in ('${JO}', '${SAM}')`)
    await subscribe(JO, 'sub_jo', 'price_business_month')
    const save = (cents: number | null, stripe: string | null, move: boolean) =>
      one<{ price_id: string; retired_stripe_price_id: string | null; moving: number }>(`select * from public.save_plan_price('${business}', 'month', ${cents}, ${stripe ? `'${stripe}'` : 'null'}, 'Test', ${move})`)

    expect(await save(8900, 'price_business_89', false)).toMatchObject({ retired_stripe_price_id: 'price_business_month', moving: 0 })
    expect(await check(JO)).toMatchObject({ plan_name: 'Business', cost_limit: '45.00' })

    // Up again, with everyone: the person on the first price too.
    await subscribe(SAM, 'sub_sam', 'price_business_89')
    expect(await save(9800, 'price_business_98', true)).toMatchObject({ moving: 2 })
    // A newer price takes back a move that has not happened.
    expect(await save(7800, 'price_business_78', true)).toMatchObject({ moving: 2 })
    const { rows } = await db.query(`select r.amount_cents, m.goes_up, m.canceled_at is not null canceled from public.plan_price_moves m join public.plan_prices r on r.id = m.to_price_id order by 1, 2`)
    expect(rows).toEqual([
      { amount_cents: 7800, goes_up: false, canceled: false }, { amount_cents: 7800, goes_up: false, canceled: false },
      { amount_cents: 9800, goes_up: true, canceled: true }, { amount_cents: 9800, goes_up: true, canceled: true },
    ])

    // The same amount changes nothing; no amount takes the interval off sale.
    expect(await save(7800, 'price_business_other', false)).toMatchObject({ retired_stripe_price_id: null })
    expect((await one<{ n: number }>(`select count(*)::int n from public.plan_prices where plan_id = '${business}' and interval = 'month' and active`)).n).toBe(1)
    expect(await save(null, null, false)).toMatchObject({ price_id: null, retired_stripe_price_id: 'price_business_78' })
    expect((await one<{ n: number }>(`select count(*)::int n from public.plan_prices where plan_id = '${business}' and interval = 'month'`)).n).toBe(4)
    // Not for the free or the hidden plan.
    await expect(db.exec(`select public.save_plan_price('${OLD_PLAN}', 'month', 100, null, 'Test')`)).rejects.toThrow(/not a plan with a price/)
  })

  it('saves a plan and its prices together, or nothing of it', async () => {
    const max = (await one<{ id: string }>(`select id from public.ai_plan_definitions where name = 'plan_max'`)).id
    const save = (fields: object, prices: object[], plan = max) =>
      db.query(`select * from public.save_plan('${plan}', '${JSON.stringify(fields)}', '${JSON.stringify(prices)}', 'Test')`)
    const now = () => one<{ display_name: string; cap: number; trial_days: number; f: string; month: number }>(`select p.display_name, p.monthly_cost_limit_usd::float cap, p.trial_days, array_to_string(p.feature_highlights, '|') f,
      (select amount_cents from public.plan_prices r where r.plan_id = p.id and r.interval = 'month' and r.active) as month from public.ai_plan_definitions p where p.id = '${max}'`)

    const { rows } = await save({ display_name: 'Max', feature_highlights: ['One', 'Two'], monthly_cost_limit_usd: 160, trial_days: 3 }, [{ interval: 'month', amount_cents: 22000, stripe_price_id: 'price_max_220', move: false }])
    expect(rows).toMatchObject([{ price_interval: 'month', retired_stripe_price_id: 'price_max_month', moving: 0 }])
    expect(await now()).toEqual({ display_name: 'Max', cap: 160, trial_days: 3, f: 'One|Two', month: 22000 })

    // The second price is one Stripe already gave another row: the name and the first price stay too.
    await expect(
      save({ display_name: 'Broken' }, [{ interval: 'month', amount_cents: 23000, stripe_price_id: 'price_max_230' }, { interval: 'year', amount_cents: 250000, stripe_price_id: 'price_pro_month' }]),
    ).rejects.toThrow()
    expect(await now()).toMatchObject({ display_name: 'Max', month: 22000 })

    // The free plan has words but takes no limit from here, and no price.
    await save({ display_name: 'Free', monthly_cost_limit_usd: 99 }, [], FREE_PLAN)
    expect((await one<{ cap: number }>(`select monthly_cost_limit_usd::float cap from public.ai_plan_definitions where id = '${FREE_PLAN}'`)).cap).toBe(1)
  })
})

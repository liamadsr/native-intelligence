-- ============================================================
-- 749: four plans, and prices that are rows
-- ============================================================
-- Until now there was one paid plan, found by "purchase_action = 'subscription',
-- limit 1", and its price was typed in the code. With three paid plans that
-- lookup picks one at random. From here on:
--
--   plan_prices          every price a plan has or had: monthly or yearly, in
--                        cents, with its Stripe price. One active row for each
--                        plan and interval, and no row is ever deleted.
--   billing_settings     one row: the credit amounts for sale, the percentage
--                        added to what AI costs us, and the compare list.
--   plan_price_moves     people being moved to a new price of their own plan.
--   ai_plan_definitions  gets trial_days, and three plans (purchase_action
--                        'plan'): plan_pro, plan_business, plan_max.
--   subscriptions        gets stripe_price_id and plan_id. The plan comes from
--                        the Stripe price, old prices included, in one trigger,
--                        so the webhook, the app and the daily check only have
--                        to write the price. A price nobody knows keeps the
--                        plan the row had.
--   subscription_plan_id(user), sync_user_plan(user)
--                        the plan a person's subscriptions give them now, and
--                        the same written to ai_user_plans.
--   next_ai_reset(user), renew_ai_usage(user)
--                        AI starts again every month, inside a yearly period
--                        too, and changing plan keeps what has been used.
--   save_plan(...)       one save on the admin page: a new price in, the old one
--                        retired and the plan's own fields, together.
--   log_ai_usage         credits are spent at cost plus the percentage. Credits
--                        people have today go on being spent at cost.
--
-- 'subscriber', the paid plan until today, becomes the HIDDEN plan: everyone who
-- has it (access given for free, the owner's account, anyone still on the old
-- price) keeps its limits, and nobody can choose it. It stays the only plan with
-- purchase_action = 'subscription', so the code before this one, which is still
-- running when this is applied, goes on finding exactly that plan.
--
-- NO STRIPE PRICE IS MADE HERE. The new prices are written without a Stripe id:
-- the pages show them, and nobody can pay one until an admin makes it in Stripe
-- on the admin's "Plans and prices" page.
--
-- Order: apply this BEFORE the code that reads it is rolled out.
-- Additive, re-runnable, and a second run changes no price or wording an admin
-- has saved. ITS OWN begin/commit: a BEGIN ... ROLLBACK wrapped round this file
-- for a rehearsal COMMITS it (strip the two lines first).

begin;

set local lock_timeout = '5s';

-- ── Tables ─────────────────────────────────────────────────────────────────

alter table public.ai_plan_definitions
  add column if not exists trial_days integer not null default 0 check (trial_days between 0 and 90);

create table if not exists public.plan_prices (
  id              uuid primary key default gen_random_uuid(),
  plan_id         uuid not null references public.ai_plan_definitions(id) on delete restrict,
  interval        text not null check (interval in ('month', 'year')),
  -- What one bill is: a yearly price is the whole year.
  amount_cents    integer not null check (amount_cents > 0),
  currency        text not null default 'usd',
  -- Null until it has been made in Stripe: shown, but nobody can pay it.
  stripe_price_id text unique,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  created_by      text,
  retired_at      timestamptz
);
create unique index if not exists plan_prices_one_active on public.plan_prices (plan_id, interval) where active;

comment on table public.plan_prices is
  'Every price a plan has or had (749). Set on the admin page "Plans and prices" and nowhere else. Never deleted: people stay on the price they joined at. Service role only.';

create table if not exists public.billing_settings (
  id                   boolean primary key default true check (id),
  credit_amounts_usd   integer[] not null default '{10,25,50,100}',
  credit_percent_added numeric(5,2) not null default 25 check (credit_percent_added between 0 and 500),
  -- [{ title, rows: [{ label, free, paid }] }], each cell true, false or words.
  compare              jsonb not null default '[]',
  updated_at           timestamptz not null default now(),
  updated_by           text
);

create table if not exists public.plan_price_moves (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users(id) on delete cascade,
  stripe_subscription_id text not null,
  from_price_id          uuid not null references public.plan_prices(id),
  to_price_id            uuid not null references public.plan_prices(id),
  goes_up                boolean not null,
  created_at             timestamptz not null default now(),
  -- A price that goes up: when the person was told. It starts at the first
  -- renewal 30 days or more after that.
  notified_at            timestamptz,
  done_at                timestamptz,
  canceled_at            timestamptz,
  unique (stripe_subscription_id, to_price_id)
);
create index if not exists plan_price_moves_open on public.plan_price_moves (created_at) where done_at is null and canceled_at is null;

alter table public.plan_prices enable row level security;
alter table public.billing_settings enable row level security;
alter table public.plan_price_moves enable row level security;
revoke all on table public.plan_prices, public.billing_settings, public.plan_price_moves from public, anon, authenticated;
grant all on table public.plan_prices, public.billing_settings, public.plan_price_moves to service_role;

alter table public.subscriptions
  add column if not exists stripe_price_id text,
  add column if not exists plan_id uuid references public.ai_plan_definitions(id),
  -- A move down waiting for the end of the paid period (a Stripe schedule).
  add column if not exists scheduled_stripe_price_id text,
  -- The period end the yearly reminder was sent for.
  add column if not exists renewal_reminded_for timestamptz;

-- Every status Stripe has. A card that is refused until Stripe gives up leaves a
-- subscription 'unpaid', and that couldn't be written down.
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check check (status in (
  'active', 'past_due', 'canceled', 'incomplete', 'trialing', 'unpaid', 'incomplete_expired', 'paused'));

-- The part of a balance bought before 749: spent at cost, and first.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ai_user_credits' and column_name = 'at_cost_usd'
  ) then
    alter table public.ai_user_credits add column at_cost_usd numeric(12,4) not null default 0;
    update public.ai_user_credits set at_cost_usd = balance_usd where balance_usd > 0;
  end if;
end;
$$;

-- ── The plans and their first prices ───────────────────────────────────────

do $$
declare
  v_first boolean := not exists (select 1 from public.billing_settings);
begin
  if not v_first then
    return;
  end if;

  -- The old paid plan: hidden, its limits untouched.
  update public.ai_plan_definitions
  set display_name = 'Early access', is_visible = false, updated_at = now()
  where name = 'subscriber';

  insert into public.plan_prices (plan_id, interval, amount_cents, stripe_price_id, active, created_by, retired_at)
  select p.id, 'month', 9900, p.stripe_price_id, false, 'migration 749', now()
  from public.ai_plan_definitions p
  where p.name = 'subscriber' and p.stripe_price_id is not null
  on conflict do nothing;

  update public.ai_plan_definitions
  set display_name = 'Free', description = 'The whole workspace, with your own Claude.', cta_label = 'Sign up free',
      feature_highlights = array[
        'Mail, calendar, tasks, documents, team chat and customers',
        'Your agent runs in your own Claude Code',
        'Meeting notes, drafts, check-ins and briefings'],
      sort_order = 10, is_visible = true, updated_at = now()
  where is_default;

  insert into public.ai_plan_definitions
    (name, display_name, description, cta_label, feature_highlights, monthly_cost_limit_usd, purchase_action, sort_order, is_visible, is_default)
  values
    ('plan_pro', 'Pro', 'Our agent, ready the moment you start.', 'Choose Pro', array[
        'Everything in Free',
        'Our agent, with AI included every month',
        'Skills and flows',
        'An assistant that joins your meetings',
        'Cloud coding, texting and phone',
        'Search data and finding customers'], 15, 'plan', 40, true, false),
    ('plan_business', 'Business', 'For people who use the agent all day.', 'Choose Business', array['Everything in Pro'], 45, 'plan', 50, true, false),
    ('plan_max', 'Max', 'For days full of meetings and long agent jobs.', 'Choose Max', array['Everything in Pro'], 150, 'plan', 60, true, false)
  on conflict (name) do nothing;

  insert into public.plan_prices (plan_id, interval, amount_cents, created_by)
  select p.id, v.interval, v.cents, 'migration 749'
  from (values ('plan_pro', 'month', 3800), ('plan_business', 'month', 8800), ('plan_business', 'year', 93600),
               ('plan_max', 'month', 21800), ('plan_max', 'year', 237600)) v(name, interval, cents)
  join public.ai_plan_definitions p on p.name = v.name
  on conflict do nothing;

  insert into public.billing_settings (compare, updated_by) values ($json$[
    {"title": "Workspace", "rows": [
      {"label": "Contacts and customers", "free": true, "paid": true},
      {"label": "Tasks and projects", "free": true, "paid": true},
      {"label": "Documents", "free": true, "paid": true},
      {"label": "Mail", "free": true, "paid": true},
      {"label": "Calendar", "free": true, "paid": true},
      {"label": "Team chat", "free": true, "paid": true}]},
    {"title": "Your agent", "rows": [
      {"label": "Runs in", "free": "Your Claude Code", "paid": "Our agent"},
      {"label": "Chat", "free": true, "paid": true},
      {"label": "Check-ins and briefings", "free": true, "paid": true},
      {"label": "Helpers", "free": true, "paid": true},
      {"label": "Meeting notes", "free": true, "paid": true},
      {"label": "Drafts", "free": true, "paid": true}]},
    {"title": "With our agent", "rows": [
      {"label": "Skills and flows", "free": false, "paid": true},
      {"label": "Replies spoken in a call", "free": false, "paid": true},
      {"label": "Assistant joins your meetings", "free": false, "paid": true},
      {"label": "Cloud coding", "free": false, "paid": true},
      {"label": "Texting and phone", "free": false, "paid": true},
      {"label": "Search data", "free": false, "paid": true},
      {"label": "Finding customers", "free": false, "paid": true}]}
  ]$json$::jsonb, 'migration 749')
  on conflict do nothing;
end;
$$;

-- ── Which plan a subscription is on ────────────────────────────────────────

create or replace function public.subscription_set_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan uuid;
begin
  if new.stripe_price_id is not null then
    select p.plan_id into v_plan from public.plan_prices p where p.stripe_price_id = new.stripe_price_id;
    -- Unknown: the row keeps its plan. The app and the daily check report it.
    new.plan_id := coalesce(v_plan, new.plan_id);
    if new.scheduled_stripe_price_id = new.stripe_price_id then
      new.scheduled_stripe_price_id := null;
    end if;
  elsif new.plan_id is null and new.stripe_subscription_id like 'granted\_%' then
    select p.id into new.plan_id from public.ai_plan_definitions p where p.name = 'subscriber';
  end if;
  return new;
end;
$$;

drop trigger if exists subscription_set_plan on public.subscriptions;
create trigger subscription_set_plan before insert or update on public.subscriptions
  for each row execute function public.subscription_set_plan();

-- Everyone who has a subscription today is on the one plan there was.
update public.subscriptions s
set plan_id = p.id
from public.ai_plan_definitions p
where p.name = 'subscriber' and s.plan_id is null and s.stripe_price_id is null;

-- The plan a person's subscriptions give them now, or null. The three days past
-- the end are for a renewal whose webhook is late. With more than one, the most
-- generous. No plan on the row means a price nobody knows: the plan they had,
-- and for someone who had none the first paid plan. A row the code before 749
-- wrote has no price either, and is on the plan there was then.
create or replace function public.subscription_plan_id(p_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  with live as (
    select coalesce(
      s.plan_id,
      case when s.stripe_price_id is null then (select p.id from public.ai_plan_definitions p where p.name = 'subscriber') end,
      (select u.plan_id from public.ai_user_plans u join public.ai_plan_definitions p on p.id = u.plan_id
        where u.user_id = p_user_id and p.purchase_action in ('plan', 'subscription')),
      (select p.id from public.ai_plan_definitions p where p.purchase_action = 'plan' order by p.sort_order, p.name limit 1)
    ) as plan_id
    from public.subscriptions s
    where s.user_id = p_user_id and s.status in ('active', 'trialing')
      and (s.current_period_end is null or s.current_period_end > now() - interval '3 days')
  )
  select l.plan_id
  from live l join public.ai_plan_definitions p on p.id = l.plan_id
  order by p.monthly_cost_limit_usd desc nulls first, p.sort_order desc
  limit 1
$$;

-- Write that plan to ai_user_plans: theirs while a subscription lives, as it was
-- while a payment is late (Stripe tries the card again), the free plan after.
create or replace function public.sync_user_plan(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan uuid := public.subscription_plan_id(p_user_id);
begin
  if v_plan is null then
    if exists (select 1 from public.subscriptions s where s.user_id = p_user_id and s.status = 'past_due') then
      return null;
    end if;
    select p.id into v_plan from public.ai_plan_definitions p where p.is_default limit 1;
  end if;
  if v_plan is null then
    return null;
  end if;
  insert into public.ai_user_plans (user_id, plan_id, is_active, admin_override)
  values (p_user_id, v_plan, true, false)
  on conflict (user_id) do update set plan_id = excluded.plan_id, is_active = true, admin_override = false, updated_at = now();
  -- The date their AI starts again follows the subscription from now on, not from
  -- the first message they send.
  if exists (select 1 from public.ai_plan_definitions p where p.id = v_plan and not p.is_default) then
    perform public.renew_ai_usage(p_user_id);
  end if;
  return v_plan;
end;
$$;

-- ── When the month's AI starts again ───────────────────────────────────────

-- The next monthly date inside the period being paid for. A monthly period ends
-- on it. A yearly one has twelve, counted from its start (January 31 gives the
-- last day of February, then March 31). Null without a period that has an end.
create or replace function public.next_ai_reset(p_user_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with sub as (
    select s.current_period_start as starts, s.current_period_end as ends
    from public.subscriptions s
    where s.user_id = p_user_id and s.status in ('active', 'trialing') and s.current_period_end > now()
    order by s.current_period_end desc
    limit 1
  )
  select case
    when sub.starts is null or sub.ends - sub.starts <= interval '32 days' then sub.ends
    else least(sub.ends, (
      select min(d) from (
        select (((sub.starts at time zone 'UTC') + make_interval(months => n)) at time zone 'UTC') as d
        from generate_series(1, 60) n
      ) dates where d > now()
    ))
  end
  from sub
$$;

-- Until when a subscription's bills are paid: the end of the last period whose
-- payment went through. Stripe starts the new period about an hour before it
-- charges for it, and calls the subscription active meanwhile, so the period's own
-- dates don't say it is paid. The webhook, the app and the daily check write it.
-- Null (access given out, rows from before 749): nothing to wait for.
alter table public.subscriptions add column if not exists paid_through timestamptz;

-- What has been used goes back to zero only when the date has come AND the time it
-- opens is paid. A date that moves (a new plan, monthly to yearly) keeps it. Until a
-- renewal is paid, what was left of the old month is what there is.
create or replace function public.renew_ai_usage(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next timestamptz := public.next_ai_reset(p_user_id);
  v_date timestamptz;
begin
  select u.usage_reset_date into v_date from public.ai_user_plans u where u.user_id = p_user_id for update;
  if not found then
    return false;
  end if;
  if v_date <= now() then
    -- One subscription that is live and paid for now is enough.
    if exists (
         select 1 from public.subscriptions s
         where s.user_id = p_user_id and s.status in ('active', 'trialing', 'past_due')
           and (s.status = 'past_due' or s.paid_through <= now()
                or (s.cancel_at_period_end and s.current_period_end <= now())))
       and not exists (
         select 1 from public.subscriptions s
         where s.user_id = p_user_id and s.status in ('active', 'trialing')
           and (s.current_period_end is null
                or (s.current_period_end > now() and coalesce(s.paid_through, 'infinity') > now()))) then
      return false;
    end if;
    update public.ai_user_plans set
      current_period_cost_usd = 0, current_period_tokens = 0, current_period_requests = 0, held_back_usd = 0,
      -- A renewal whose webhook is late has no next date yet: a month on from the last one.
      usage_reset_date = coalesce(v_next, (
        select max(s.current_period_end) + interval '1 month' from public.subscriptions s
        where s.user_id = p_user_id and s.status in ('active', 'trialing')
          and s.current_period_end between now() - interval '3 days' and now()
      ), date_trunc('month', now()) + interval '1 month'), updated_at = now()
    where user_id = p_user_id;
    return true;
  end if;
  if v_next is not null and v_date is distinct from v_next then
    -- Never later once some is used: someone who runs out and then pays for a
    -- year would wait longer than they had to.
    -- With nothing used, a period that began today is a whole new month.
    update public.ai_user_plans set usage_reset_date = v_next, updated_at = now(),
      held_back_usd = case when v_next > v_date and v_next > now() + interval '27 days' then 0 else held_back_usd end
    where user_id = p_user_id and (v_next < v_date or current_period_cost_usd = 0);
  end if;
  return false;
end;
$$;

-- The nightly pass over everyone on a plan.
create or replace function public.reset_expired_ai_user_plans()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_rows integer := 0;
begin
  for v_user in
    select u.user_id from public.ai_user_plans u
    join public.ai_plan_definitions p on p.id = u.plan_id
    where not p.is_default
    order by u.user_id
  loop
    if public.renew_ai_usage(v_user) then
      v_rows := v_rows + 1;
    end if;
  end loop;
  return v_rows;
end;
$$;

-- The part of this month's AI a person doesn't get, because they moved up when some
-- of the month was gone: they paid for the days left, and get the extra AI for those.
-- Zero again when the next month starts.
alter table public.ai_user_plans add column if not exists held_back_usd numeric(10,2) not null default 0;

-- This month's limit: the plan's, less what is held back. Null is no limit.
create or replace function public.ai_month_limit(p_plan_limit numeric, p_held_back numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_plan_limit is null then null else greatest(p_plan_limit - coalesce(p_held_back, 0), 0) end
$$;

-- Someone who starts paying starts with the whole month: what they used on the
-- free plan is not held against it. Someone who moves up gets the extra AI for the
-- share of the month that is left. Moving down never gives more than they had.
create or replace function public.ai_user_plan_starts_paying()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.ai_plan_definitions;
  v_new public.ai_plan_definitions;
  v_more numeric;
  v_left numeric;
begin
  if new.plan_id is not distinct from old.plan_id then
    return new;
  end if;
  select * into v_old from public.ai_plan_definitions p where p.id = old.plan_id;
  select * into v_new from public.ai_plan_definitions p where p.id = new.plan_id;
  if v_old.is_default and not v_new.is_default then
    new.current_period_cost_usd := 0;
    new.current_period_tokens := 0;
    new.current_period_requests := 0;
  end if;
  -- A plan an admin gives is given whole, and no limit has no share.
  if v_old.is_default or v_new.is_default or new.admin_override
     or v_old.monthly_cost_limit_usd is null or v_new.monthly_cost_limit_usd is null then
    new.held_back_usd := 0;
    return new;
  end if;
  v_more := v_new.monthly_cost_limit_usd - v_old.monthly_cost_limit_usd;
  if v_more > 0 then
    v_left := extract(epoch from old.usage_reset_date - now())
      / extract(epoch from old.usage_reset_date - (old.usage_reset_date - interval '1 month'));
    new.held_back_usd := round(old.held_back_usd + v_more * (1 - least(greatest(v_left, 0), 1)), 2);
  else
    new.held_back_usd := greatest(old.held_back_usd + v_more, 0);
  end if;
  return new;
end;
$$;

drop trigger if exists ai_user_plan_starts_paying on public.ai_user_plans;
create trigger ai_user_plan_starts_paying before update of plan_id on public.ai_user_plans
  for each row execute function public.ai_user_plan_starts_paying();

-- ── Saving a price ─────────────────────────────────────────────────────────

-- The new price in and the old one retired, or neither. Without an amount, only
-- retired: the plan is no longer sold that way. The same amount again gives the
-- active row its Stripe price when it had none. `p_move` also writes down who is
-- to be moved: people on this plan and interval for whom the new price is a
-- change in the direction the price went. Answers the new row's id, and the
-- Stripe price that was retired, for the caller to archive.
create or replace function public.save_plan_price(
  p_plan_id uuid, p_interval text, p_amount_cents integer, p_stripe_price_id text, p_by text, p_move boolean default false
)
returns table (price_id uuid, retired_stripe_price_id text, moving integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.plan_prices;
  v_new uuid;
  v_moving integer := 0;
begin
  perform 1 from public.ai_plan_definitions p where p.id = p_plan_id and p.purchase_action = 'plan' for update;
  if not found then
    raise exception 'save_plan_price: % is not a plan with a price', p_plan_id;
  end if;

  select * into v_old from public.plan_prices p where p.plan_id = p_plan_id and p.interval = p_interval and p.active;

  if v_old.id is not null and v_old.amount_cents = p_amount_cents then
    if v_old.stripe_price_id is null and p_stripe_price_id is not null then
      update public.plan_prices set stripe_price_id = p_stripe_price_id where id = v_old.id;
    end if;
    return query select v_old.id, null::text, 0;
    return;
  end if;

  update public.plan_prices set active = false, retired_at = now() where id = v_old.id;

  -- Whoever was on their way to the old price stays where they are.
  update public.plan_price_moves m set canceled_at = now()
  where m.to_price_id = v_old.id and m.done_at is null and m.canceled_at is null;

  if p_amount_cents is not null then
    insert into public.plan_prices (plan_id, interval, amount_cents, stripe_price_id, created_by)
    values (p_plan_id, p_interval, p_amount_cents, p_stripe_price_id, p_by)
    returning id into v_new;

    if p_move and v_old.id is not null then
      insert into public.plan_price_moves (user_id, stripe_subscription_id, from_price_id, to_price_id, goes_up)
      select s.user_id, s.stripe_subscription_id, p.id, v_new, p_amount_cents > p.amount_cents
      from public.subscriptions s
      join public.plan_prices p on p.stripe_price_id = s.stripe_price_id
      where p.plan_id = p_plan_id and p.interval = p_interval and s.status in ('active', 'trialing', 'past_due')
        and not coalesce(s.cancel_at_period_end, false)
        and sign(p_amount_cents - p.amount_cents) = sign(p_amount_cents - v_old.amount_cents)
      on conflict do nothing;
      get diagnostics v_moving = row_count;
    end if;
  end if;

  return query select v_new, v_old.stripe_price_id, v_moving;
end;
$$;

-- One save on the admin page: the plan's own fields and its prices, all of it or
-- nothing. p_prices: [{ interval, amount_cents (null: no longer sold), stripe_price_id, move }].
create or replace function public.save_plan(p_plan_id uuid, p_fields jsonb, p_prices jsonb, p_by text)
returns table (price_interval text, price_id uuid, retired_stripe_price_id text, moving integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_price jsonb;
begin
  update public.ai_plan_definitions p set
    display_name = coalesce(p_fields ->> 'display_name', p.display_name),
    description = coalesce(p_fields ->> 'description', p.description),
    cta_label = coalesce(p_fields ->> 'cta_label', p.cta_label),
    feature_highlights = case when p_fields ? 'feature_highlights'
      then array(select jsonb_array_elements_text(p_fields -> 'feature_highlights')) else p.feature_highlights end,
    is_visible = coalesce((p_fields ->> 'is_visible')::boolean, p.is_visible),
    monthly_cost_limit_usd = case when p.purchase_action = 'plan'
      then coalesce((p_fields ->> 'monthly_cost_limit_usd')::numeric, p.monthly_cost_limit_usd) else p.monthly_cost_limit_usd end,
    trial_days = coalesce((p_fields ->> 'trial_days')::integer, p.trial_days),
    updated_at = now()
  where p.id = p_plan_id;
  if not found then
    raise exception 'save_plan: no plan %', p_plan_id;
  end if;

  for v_price in select * from jsonb_array_elements(coalesce(p_prices, '[]'::jsonb)) loop
    return query
      select v_price ->> 'interval', s.price_id, s.retired_stripe_price_id, s.moving
      from public.save_plan_price(p_plan_id, v_price ->> 'interval', (v_price ->> 'amount_cents')::integer,
                                  v_price ->> 'stripe_price_id', p_by, coalesce((v_price ->> 'move')::boolean, false)) s;
  end loop;
end;
$$;

revoke execute on function public.save_plan(uuid, jsonb, jsonb, text), public.subscription_plan_id(uuid), public.sync_user_plan(uuid), public.next_ai_reset(uuid),
  public.renew_ai_usage(uuid), public.reset_expired_ai_user_plans(), public.subscription_set_plan(),
  public.ai_month_limit(numeric, numeric), public.ai_user_plan_starts_paying(), public.save_plan_price(uuid, text, integer, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.save_plan(uuid, jsonb, jsonb, text), public.subscription_plan_id(uuid), public.sync_user_plan(uuid), public.next_ai_reset(uuid),
  public.ai_month_limit(numeric, numeric), public.renew_ai_usage(uuid), public.reset_expired_ai_user_plans(), public.save_plan_price(uuid, text, integer, text, text, boolean)
  to service_role;

-- ── The usage gate: 746's body, with the plan and the month from above ─────
-- KEEP IN STEP with ADMIN_EMAILS (src/lib/__tests__/admin-emails-sql.test.ts
-- checks the newest definition, which is now this one).

CREATE OR REPLACE FUNCTION public.check_ai_usage_limit(p_user_id uuid, p_chatgpt_plan boolean)
 RETURNS TABLE(allowed boolean, reason text, plan_name text, cost_used numeric, cost_limit numeric, tokens_used integer, token_limit integer, is_paid_plan boolean, usage_reset_date timestamp with time zone, credit_balance_usd numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $$
DECLARE
    v_plan_def ai_plan_definitions;
    v_user_plan ai_user_plans;
    v_today_requests INT;
    v_is_paid boolean;
    v_credit_balance NUMERIC := 0;
    v_override text;
    v_free_until timestamptz;
    v_chatgpt_status text;
    v_demo_ws uuid;
    v_demo_cap numeric;
    v_demo_spend numeric;
BEGIN
    SELECT * INTO v_user_plan
    FROM ai_user_plans
    WHERE ai_user_plans.user_id = p_user_id AND ai_user_plans.is_active = true
    FOR UPDATE;

    IF v_user_plan.user_id IS NOT NULL AND v_user_plan.admin_override = true THEN
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = v_user_plan.plan_id;
    END IF;

    -- Dial8 staff: subscriber plan regardless of subscriptions rows.
    -- The admins by address, never a domain: the same people as ADMIN_EMAILS
    -- in src/lib/admin-emails.ts (keep the two in step; migration 468).
    IF v_plan_def IS NULL AND EXISTS (
        SELECT 1 FROM auth.users u WHERE u.id = p_user_id AND lower(btrim(u.email)) IN ('liam@dial8.ai')
    ) THEN
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE name = 'subscriber';
    END IF;

    IF v_plan_def IS NULL THEN
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = public.subscription_plan_id(p_user_id);
    END IF;

    -- ChatGPT free tier (migration 408): no override, not staff, no live
    -- subscription, but a ChatGPT connection with the plan grant. Allowed only
    -- for a caller that runs AI on the person's own ChatGPT plan
    -- (p_chatgpt_plan); no Dial8 cost or token caps apply, nothing is paid.
    -- Out of plan credits ('exhausted') is allowed too, named: OpenAI refuses
    -- the call itself while the plan is spent, and a try costs Dial8 nothing.
    -- A revoked connection falls through to the default plan
    -- (subscription_required).
    IF v_plan_def IS NULL THEN
        SELECT c.status INTO v_chatgpt_status
        FROM public.chatgpt_connection c
        WHERE c.user_id = p_user_id AND c.plan_enabled;
        IF v_chatgpt_status IN ('active', 'exhausted') THEN
            SELECT COALESCE(c.balance_usd, 0) INTO v_credit_balance
            FROM ai_user_credits c WHERE c.user_id = p_user_id;
            RETURN QUERY SELECT p_chatgpt_plan,
                CASE
                    WHEN NOT p_chatgpt_plan THEN 'chatgpt_plan_unsupported'
                    WHEN v_chatgpt_status = 'exhausted' THEN 'chatgpt_plan_exhausted'
                    ELSE 'chatgpt_plan'
                END::TEXT,
                'ChatGPT plan'::TEXT, 0::NUMERIC, NULL::NUMERIC, 0::INT, NULL::INT, false,
                NULL::timestamptz, COALESCE(v_credit_balance, 0);
            RETURN;
        END IF;
    END IF;

    IF v_plan_def IS NULL AND v_user_plan.user_id IS NOT NULL THEN
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = v_user_plan.plan_id;
    END IF;

    IF v_plan_def IS NULL THEN
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE is_default = true LIMIT 1;
    END IF;

    SELECT COALESCE(c.balance_usd, 0) INTO v_credit_balance
    FROM ai_user_credits c WHERE c.user_id = p_user_id;
    v_credit_balance := COALESCE(v_credit_balance, 0);

    IF v_plan_def IS NULL THEN
        RETURN QUERY SELECT true, 'no_plan_configured'::TEXT, 'none'::TEXT,
            0::NUMERIC, 0::NUMERIC, 0::INT, 0::INT, false, NULL::timestamptz, v_credit_balance;
        RETURN;
    END IF;

    v_is_paid := COALESCE(v_plan_def.is_default, false) = false;

    -- When this month's AI starts again, and whether that moment has come (749).
    IF v_user_plan.user_id IS NOT NULL AND NOT COALESCE(v_plan_def.is_default, false) THEN
        -- The subscription is on another plan than the one written down: write it
        -- first, so a move up is never read with the whole month's AI.
        IF NOT v_user_plan.admin_override AND v_user_plan.plan_id IS DISTINCT FROM v_plan_def.id
           AND v_plan_def.id = public.subscription_plan_id(p_user_id) THEN
            PERFORM public.sync_user_plan(p_user_id);
        END IF;
        PERFORM public.renew_ai_usage(p_user_id);
        SELECT * INTO v_user_plan FROM ai_user_plans
        WHERE ai_user_plans.user_id = p_user_id AND ai_user_plans.is_active = true;
        v_plan_def.monthly_cost_limit_usd := public.ai_month_limit(v_plan_def.monthly_cost_limit_usd, v_user_plan.held_back_usd);
    END IF;

    -- The free account (migration 746): this person has no override, is not
    -- staff, has no live subscription, no ChatGPT plan and no paid plan (each
    -- wins above). Never allowed here, whatever credits they hold: Native
    -- Intelligence's own models and paid services are not theirs. The app lets
    -- a caller past this reason only when the work runs on the person's own
    -- coding agent (src/lib/billing/free-account.server.ts). Before the
    -- self-reported trial_end_override and the demo seat below.
    IF COALESCE(v_plan_def.is_default, false) AND (
        EXISTS (SELECT 1 FROM public.free_account f WHERE f.user_id = p_user_id)
        OR EXISTS (SELECT 1 FROM public.open_trial t WHERE t.user_id = p_user_id)
    ) THEN
        RETURN QUERY SELECT false, 'free_account'::TEXT, 'Free account'::TEXT,
            0::NUMERIC, 0::NUMERIC, 0::INT, NULL::INT, false, NULL::timestamptz, v_credit_balance;
        RETURN;
    END IF;

    IF COALESCE(v_plan_def.is_default, false) AND v_credit_balance <= 0 THEN
        SELECT (u.raw_user_meta_data->>'trial_end_override') INTO v_override
        FROM auth.users u WHERE u.id = p_user_id;
        v_free_until := NULL;
        IF v_override IS NOT NULL THEN
            BEGIN
                v_free_until := v_override::timestamptz;
            EXCEPTION WHEN OTHERS THEN
                v_free_until := NULL;
            END;
        END IF;
        IF v_free_until IS NULL OR v_free_until <= now() THEN
            -- Demo workspace seat (migration 669), the LAST thing before the
            -- wall: this person has no override, is not staff, has no live
            -- subscription, no ChatGPT plan, no paid plan of their own, no
            -- credits and no granted free period (each of those is theirs and
            -- wins above), but is a member or guest of a workspace an admin
            -- flagged as a demo (public.demo_workspace). Allowed; and when an
            -- admin has set a cap on the flag row, only while the workspace's
            -- shared spend this month is under it. Their usage is added to
            -- the one ledger either way (demo_workspace_meter_usage).
            -- No seat is granted: leave the demo workspace and this is gone.
            SELECT d.workspace_id, d.ai_cap_usd,
                   CASE WHEN d.spend_month = date_trunc('month', now())::date THEN d.ai_spend_usd ELSE 0 END
            INTO v_demo_ws, v_demo_cap, v_demo_spend
            FROM public.demo_workspace d
            JOIN public.member m ON m.workspace_id = d.workspace_id
            WHERE m.user_id = p_user_id AND m.role IN ('member', 'guest')
            ORDER BY d.created_at
            LIMIT 1;
            IF v_demo_ws IS NOT NULL THEN
                -- No cap set (the default): allowed, and still metered.
                RETURN QUERY SELECT (v_demo_cap IS NULL OR v_demo_spend < v_demo_cap),
                    CASE WHEN v_demo_cap IS NULL OR v_demo_spend < v_demo_cap THEN 'demo_workspace' ELSE 'demo_cost_limit_exceeded' END::TEXT,
                    'Demo workspace'::TEXT, v_demo_spend, v_demo_cap, 0::INT, NULL::INT, false,
                    (date_trunc('month', now()) + interval '1 month')::timestamptz, v_credit_balance;
                RETURN;
            END IF;

            RETURN QUERY SELECT false, 'subscription_required'::TEXT, v_plan_def.display_name,
                COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
                COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
                v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
            RETURN;
        END IF;
    END IF;

    IF v_plan_def.monthly_cost_limit_usd IS NOT NULL AND
       COALESCE(v_user_plan.current_period_cost_usd, 0) >= v_plan_def.monthly_cost_limit_usd THEN
        IF v_credit_balance > 0 THEN
            RETURN QUERY SELECT true, 'using_credits'::TEXT, v_plan_def.display_name,
                COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
                COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
                v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
            RETURN;
        END IF;
        RETURN QUERY SELECT false, 'cost_limit_exceeded'::TEXT, v_plan_def.display_name,
            COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
            COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
            v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
        RETURN;
    END IF;

    IF v_plan_def.monthly_token_limit IS NOT NULL AND
       COALESCE(v_user_plan.current_period_tokens, 0) >= v_plan_def.monthly_token_limit THEN
        IF v_credit_balance > 0 THEN
            RETURN QUERY SELECT true, 'using_credits'::TEXT, v_plan_def.display_name,
                COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
                COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
                v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
            RETURN;
        END IF;
        RETURN QUERY SELECT false, 'token_limit_exceeded'::TEXT, v_plan_def.display_name,
            COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
            COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
            v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
        RETURN;
    END IF;

    IF v_plan_def.max_requests_per_day IS NOT NULL THEN
        SELECT COUNT(*)::INT INTO v_today_requests
        FROM ai_usage_logs
        WHERE ai_usage_logs.user_id = p_user_id
          AND ai_usage_logs.created_at >= date_trunc('day', now());
        IF v_today_requests >= v_plan_def.max_requests_per_day THEN
            RETURN QUERY SELECT false, 'daily_request_limit_exceeded'::TEXT, v_plan_def.display_name,
                COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
                COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
                v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
            RETURN;
        END IF;
    END IF;

    RETURN QUERY SELECT true, 'within_limits'::TEXT, v_plan_def.display_name,
        COALESCE(v_user_plan.current_period_cost_usd, 0::NUMERIC), v_plan_def.monthly_cost_limit_usd,
        COALESCE(v_user_plan.current_period_tokens, 0), v_plan_def.monthly_token_limit,
        v_is_paid, v_user_plan.usage_reset_date, v_credit_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.check_ai_usage_limit(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_ai_usage_limit(uuid, boolean) TO service_role;

-- ── The logger's plan: 740's body, with the plan from above ────────────────

CREATE OR REPLACE FUNCTION public.resolve_effective_plan(p_user_id uuid)
RETURNS TABLE (plan_def ai_plan_definitions, user_plan ai_user_plans)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_plan_def ai_plan_definitions;
  v_user_plan ai_user_plans;
BEGIN
  SELECT * INTO v_user_plan
  FROM ai_user_plans
  WHERE ai_user_plans.user_id = p_user_id AND ai_user_plans.is_active = true;

  IF v_user_plan.user_id IS NOT NULL AND v_user_plan.admin_override = true THEN
    SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = v_user_plan.plan_id;
  END IF;

  -- The same answer as check_ai_usage_limit, so the gate and the logger never
  -- disagree on which plan (and allowance) applies.
  IF v_plan_def IS NULL THEN
    SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = public.subscription_plan_id(p_user_id);
  END IF;

  IF v_plan_def IS NULL AND v_user_plan.user_id IS NOT NULL THEN
    SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE id = v_user_plan.plan_id;
  END IF;

  IF v_plan_def IS NULL THEN
    SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE is_default = true LIMIT 1;
  END IF;

  -- The no-card trial (migration 740) has its own caps. Without this its spend
  -- past the default plan's one dollar would be booked as credits the person
  -- owes, and the first credits they bought would go to paying that back. A day
  -- past the end, so a turn that finishes as the trial does is not billed either.
  IF COALESCE(v_plan_def.is_default, false) AND EXISTS (
    SELECT 1 FROM public.open_trial t
    WHERE t.user_id = p_user_id AND t.ends_at > now() - interval '1 day'
  ) THEN
    v_plan_def.monthly_cost_limit_usd := NULL;
  END IF;

  plan_def := v_plan_def;
  user_plan := v_user_plan;
  RETURN NEXT;
END;
$function$;

-- ── The logger: 199's body, with the month from above and credits at cost
-- plus the percentage ──────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.log_ai_usage(p_user_id uuid, p_provider text, p_model text, p_feature text, p_input_tokens integer, p_output_tokens integer, p_duration_ms integer DEFAULT NULL::integer, p_edge_function text DEFAULT NULL::text, p_metadata jsonb DEFAULT NULL::jsonb, p_cost_usd numeric DEFAULT NULL::numeric, p_audio_seconds integer DEFAULT 0) RETURNS TABLE(log_id uuid, cost_usd numeric, plan_portion_usd numeric, overage_usd numeric, new_balance_usd numeric)
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_cost_record ai_model_costs; v_estimated_cost NUMERIC(12,8); v_cost_source TEXT;
    v_total_tokens INT; v_cache_creation_tokens INT; v_cache_read_tokens INT; v_regular_input_tokens INT;
    v_log_id UUID; v_fallback_input_per_m CONSTANT NUMERIC := 15.0; v_fallback_output_per_m CONSTANT NUMERIC := 75.0;
    v_plan_def ai_plan_definitions; v_user_plan ai_user_plans; v_default_plan_id uuid;
    v_prior_cost numeric; v_headroom numeric; v_plan_portion numeric := 0; v_overage numeric := 0;
    v_balance numeric := 0; v_overage_debit numeric;
    v_at_cost numeric; v_from_old numeric; v_percent numeric;
BEGIN
    IF p_cost_usd IS NOT NULL THEN v_estimated_cost := p_cost_usd; v_cost_source := 'gateway';
    ELSE
        SELECT * INTO v_cost_record FROM ai_model_costs
        WHERE ai_model_costs.provider = p_provider AND ai_model_costs.model = p_model AND ai_model_costs.effective_until IS NULL LIMIT 1;
        v_cache_creation_tokens := COALESCE((p_metadata->>'cache_creation_input_tokens')::INT, 0);
        v_cache_read_tokens := COALESCE((p_metadata->>'cache_read_input_tokens')::INT, 0);
        IF v_cost_record.id IS NOT NULL THEN
            IF v_cost_record.cost_per_audio_minute IS NOT NULL AND p_audio_seconds > 0 THEN
                v_estimated_cost := (p_audio_seconds::NUMERIC / 60.0) * v_cost_record.cost_per_audio_minute; v_cost_source := 'pricing_table';
            ELSIF p_provider = 'claude' AND (v_cache_creation_tokens > 0 OR v_cache_read_tokens > 0) THEN
                v_regular_input_tokens := GREATEST(p_input_tokens - v_cache_creation_tokens - v_cache_read_tokens, 0);
                v_estimated_cost := (v_regular_input_tokens::NUMERIC / 1000000.0 * v_cost_record.input_cost_per_million)
                                  + (v_cache_creation_tokens::NUMERIC / 1000000.0 * v_cost_record.input_cost_per_million * 1.25)
                                  + (v_cache_read_tokens::NUMERIC / 1000000.0 * v_cost_record.input_cost_per_million * 0.1)
                                  + (p_output_tokens::NUMERIC / 1000000.0 * v_cost_record.output_cost_per_million); v_cost_source := 'pricing_table';
            ELSE
                v_estimated_cost := (p_input_tokens::NUMERIC / 1000000.0 * v_cost_record.input_cost_per_million)
                                  + (p_output_tokens::NUMERIC / 1000000.0 * v_cost_record.output_cost_per_million); v_cost_source := 'pricing_table';
            END IF;
        ELSE
            v_estimated_cost := COALESCE((p_metadata->>'total_cost_usd')::NUMERIC(12,8), 0);
            IF v_estimated_cost > 0 THEN v_cost_source := 'metadata';
            ELSE
                v_estimated_cost := (p_input_tokens::NUMERIC / 1000000.0 * v_fallback_input_per_m)
                                  + (p_output_tokens::NUMERIC / 1000000.0 * v_fallback_output_per_m); v_cost_source := 'fallback_conservative';
            END IF;
        END IF;
    END IF;
    v_total_tokens := p_input_tokens + p_output_tokens;
    INSERT INTO ai_usage_logs (user_id, provider, model, feature, input_tokens, output_tokens, estimated_cost_usd, cost_source, request_duration_ms, edge_function, metadata, audio_seconds)
    VALUES (p_user_id, p_provider, p_model, p_feature, p_input_tokens, p_output_tokens, v_estimated_cost, v_cost_source, p_duration_ms, p_edge_function, p_metadata, p_audio_seconds)
    RETURNING id INTO v_log_id;
    PERFORM pg_advisory_xact_lock(
        ('x' || substr(md5(p_user_id::text), 1, 8))::bit(32)::int,
        ('x' || substr(md5(p_user_id::text), 9, 8))::bit(32)::int);
    SELECT * INTO v_user_plan FROM ai_user_plans WHERE ai_user_plans.user_id = p_user_id AND ai_user_plans.is_active = true FOR UPDATE;
    SELECT (rp.plan_def).* INTO v_plan_def FROM resolve_effective_plan(p_user_id) rp;
    IF v_user_plan.user_id IS NOT NULL AND NOT COALESCE(v_plan_def.is_default, false) THEN
        PERFORM public.renew_ai_usage(p_user_id);
        SELECT * INTO v_user_plan FROM ai_user_plans WHERE ai_user_plans.user_id = p_user_id AND ai_user_plans.is_active = true;
        v_plan_def.monthly_cost_limit_usd := public.ai_month_limit(v_plan_def.monthly_cost_limit_usd, v_user_plan.held_back_usd);
    END IF;
    v_prior_cost := COALESCE(v_user_plan.current_period_cost_usd, 0);
    SELECT id INTO v_default_plan_id FROM ai_plan_definitions WHERE is_default = true LIMIT 1;
    -- The conflict branch deliberately leaves usage_reset_date alone.
    INSERT INTO ai_user_plans (user_id, plan_id, current_period_cost_usd, current_period_tokens, current_period_requests, usage_reset_date)
    VALUES (p_user_id, v_default_plan_id, v_estimated_cost, v_total_tokens, 1,
            COALESCE(public.next_ai_reset(p_user_id), date_trunc('month', now()) + interval '1 month'))
    ON CONFLICT (user_id) DO UPDATE SET
        current_period_cost_usd = ai_user_plans.current_period_cost_usd + v_estimated_cost,
        current_period_tokens = ai_user_plans.current_period_tokens + v_total_tokens,
        current_period_requests = ai_user_plans.current_period_requests + 1, updated_at = now();
    IF v_plan_def.monthly_cost_limit_usd IS NULL THEN v_plan_portion := v_estimated_cost; v_overage := 0;
    ELSE
        v_headroom := GREATEST(v_plan_def.monthly_cost_limit_usd - v_prior_cost, 0);
        v_plan_portion := LEAST(v_estimated_cost, v_headroom);
        v_overage := v_estimated_cost - v_plan_portion;
    END IF;
    -- Credits bought before 749 are spent at cost, first; the rest at cost plus
    -- the percentage on the admin page.
    SELECT GREATEST(COALESCE(c.at_cost_usd, 0), 0) INTO v_at_cost FROM ai_user_credits c WHERE c.user_id = p_user_id;
    v_from_old := LEAST(v_overage, COALESCE(v_at_cost, 0));
    SELECT b.credit_percent_added INTO v_percent FROM billing_settings b;
    v_overage_debit := round(v_from_old + (v_overage - v_from_old) * (1 + COALESCE(v_percent, 0) / 100.0), 4);
    IF v_overage_debit > 0 THEN
        INSERT INTO ai_credit_ledger (user_id, amount_usd, kind, idempotency_key, usage_log_id)
        VALUES (p_user_id, -v_overage_debit, 'usage', v_log_id::text, v_log_id) ON CONFLICT (idempotency_key) DO NOTHING;
        UPDATE ai_user_credits SET balance_usd = balance_usd - v_overage_debit,
            at_cost_usd = GREATEST(at_cost_usd - v_from_old, 0),
            lifetime_consumed_usd = lifetime_consumed_usd + v_overage_debit, updated_at = now()
        WHERE user_id = p_user_id RETURNING balance_usd INTO v_balance;
        IF NOT FOUND THEN
            INSERT INTO ai_user_credits (user_id, balance_usd, lifetime_consumed_usd, updated_at)
            VALUES (p_user_id, -v_overage_debit, v_overage_debit, now())
            ON CONFLICT (user_id) DO UPDATE SET
                balance_usd = ai_user_credits.balance_usd - v_overage_debit,
                lifetime_consumed_usd = ai_user_credits.lifetime_consumed_usd + v_overage_debit, updated_at = now()
            RETURNING balance_usd INTO v_balance;
        END IF;
    ELSE
        SELECT COALESCE(balance_usd, 0) INTO v_balance FROM ai_user_credits WHERE user_id = p_user_id;
        v_balance := COALESCE(v_balance, 0);
    END IF;
    log_id := v_log_id; cost_usd := v_estimated_cost::numeric; plan_portion_usd := v_plan_portion;
    overage_usd := v_overage_debit; new_balance_usd := v_balance; RETURN NEXT;
END; $$;

-- Over by more than one request: past the plan with less than nothing in the
-- wallet. (It compared the month's cost with the wallet as it is AFTER credits
-- were spent, so everyone who used credits looked like an overspender.)
create or replace function public.billing_overspenders()
returns table (user_id uuid, plan_name text, cost_used numeric, plan_limit numeric, wallet numeric, over_by numeric)
language sql
security definer
set search_path = public
as $$
  select u.user_id, (e.plan_def).name, u.current_period_cost_usd::numeric, public.ai_month_limit((e.plan_def).monthly_cost_limit_usd, u.held_back_usd),
         c.balance_usd::numeric, -c.balance_usd::numeric
  from public.ai_user_plans u
  join public.ai_user_credits c on c.user_id = u.user_id and c.balance_usd < -0.50
  cross join lateral public.resolve_effective_plan(u.user_id) e
  where (e.plan_def).monthly_cost_limit_usd is not null
    and u.current_period_cost_usd > public.ai_month_limit((e.plan_def).monthly_cost_limit_usd, u.held_back_usd)
$$;

commit;

-- Verify (read-only):
--   select name, display_name, monthly_cost_limit_usd, purchase_action, is_visible from public.ai_plan_definitions order by sort_order;
--   select p.name, r.interval, r.amount_cents, r.active, r.stripe_price_id from public.plan_prices r join public.ai_plan_definitions p on p.id = r.plan_id order by 1, 2;
--   select count(*) from public.subscriptions where plan_id is null;                                                       -> 0
--   select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc ilike '%purchase_action = ''subscription'' limit 1%';  -> 0

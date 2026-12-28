-- ============================================================
-- 740: open sign-up. Any email, no card, for a while.
-- ============================================================
-- Two rules keep new people out today: 241 refuses personal addresses (Native
-- Intelligence was sold to teams, and a personal address was the way round the
-- old one-dollar-a-month free plan: 161), and 243 lets nobody in until Stripe
-- holds a card (trial seats have no AI cap, so the card is what stood between
-- a stranger and the bill).
--
-- This adds a switch that lifts both, with its own caps in the card's place.
-- OFF when the migration is applied: applying it changes nothing for anyone.
--
--   open_signup                  one row: the switch, the trial's length, the
--                                most one person may spend, and the most
--                                everyone together may spend. RLS on, no
--                                policies: only the service role (the admin
--                                console's Invites page) reads or writes it.
--   open_trial                   one row per person who started a trial with no
--                                card: when it ends, their cap (as it was when
--                                they started) and what they have spent. Kept
--                                when the account is deleted (without the
--                                person), so a deleted account neither frees a
--                                second trial nor hides what the first cost.
--   hook_require_work_email      436's body, plus: with the switch on, any
--                                address but a throwaway one may sign up.
--   start_open_trial(user)       starts the trial, once per person and per
--                                mailbox (a+1@gmail.com and a@gmail.com are one
--                                mailbox). Service role only.
--   my_open_trial()              the caller's own trial, for the trial wall and
--                                Settings > Billing.
--   check_ai_usage_limit         669's body plus one branch: a running no-card
--                                trial is allowed ('open_trial') until either
--                                cap is reached ('open_trial_limit_exceeded').
--   resolve_effective_plan       160's body plus: a trial's spend is never
--                                booked as a debt in the person's credits.
--   open_trial_meter_usage       after insert on ai_usage_logs: adds the cost
--                                to the trial, web searches included (their
--                                price is only in the row's metadata).
--
-- Off again:   update public.open_signup set enabled = false;
--              Nobody new gets in without a work email and a card. People
--              already on a trial keep the days they were promised.
-- Stop all AI: update public.open_signup set total_cap_usd = 0;
--
-- What is NOT here: search data, prospecting, enrichment, evals, coding runs,
-- phone and meeting calls are paid for outside the AI usage log, so no cap here
-- could see them. The app refuses them on a no-card trial
-- (src/lib/billing/open-trial.server.ts).
--
-- Order: apply this BEFORE the code that reads it is rolled out (that code
-- treats a missing table as "off"), and switch it on only after: with older
-- code the hook would let people in who then meet the card.
--
-- Additive, re-runnable. ITS OWN begin/commit: a BEGIN ... ROLLBACK wrapped
-- round this file for a rehearsal COMMITS it (strip the two lines first).

begin;

set local lock_timeout = '5s';

-- ── The switch and the trials ──────────────────────────────────────────────

create table if not exists public.open_signup (
  id             boolean primary key default true check (id),
  enabled        boolean not null default false,
  trial_days     integer not null default 7 check (trial_days between 1 and 60),
  person_cap_usd numeric not null default 5 check (person_cap_usd >= 0),
  total_cap_usd  numeric not null default 100 check (total_cap_usd >= 0),
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
insert into public.open_signup (id) values (true) on conflict (id) do nothing;

comment on table public.open_signup is
  'Open sign-up (740): one row. enabled lets any email address sign up and start a trial with no card, within the two caps. Service role only.';

alter table public.open_signup enable row level security;
revoke all on table public.open_signup from public, anon, authenticated;
grant all on table public.open_signup to service_role;

create table if not exists public.open_trial (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid unique references auth.users(id) on delete set null,
  -- sha256 of the mailbox, never the address: it outlives the account.
  mailbox_hash text not null unique,
  started_at   timestamptz not null default now(),
  ends_at      timestamptz not null,
  cap_usd      numeric not null check (cap_usd >= 0),
  spent_usd    numeric not null default 0
);

comment on table public.open_trial is
  'Trials started with no card (740): one per person and per mailbox, with their own AI cap and spend. Service role only; a person reads theirs through my_open_trial().';

alter table public.open_trial enable row level security;
revoke all on table public.open_trial from public, anon, authenticated;
grant all on table public.open_trial to service_role;

-- ── Who may sign up ────────────────────────────────────────────────────────

-- KEEP IN SYNC with DISPOSABLE_EMAIL_DOMAINS in src/lib/auth/work-email.ts
-- (src/lib/billing/__tests__/migration-740.test.ts compares them).
create or replace function public.is_disposable_email_domain(p_domain text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(coalesce(p_domain, '')) = any (array[
    'mailinator.com','guerrillamail.com','10minutemail.com','temp-mail.org',
    'yopmail.com','sharklasers.com','trashmail.com','getnada.com'
  ])
$$;

grant execute on function public.is_disposable_email_domain(text) to supabase_auth_admin;

create or replace function public.hook_require_work_email(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email  text;
  v_domain text;
begin
  v_email := lower(trim(coalesce(event -> 'user' ->> 'email', '')));

  if v_email = '' then
    return '{}'::jsonb;
  end if;

  v_domain := split_part(v_email, '@', 2);

  if not public.is_free_email_domain(v_domain) then
    return '{}'::jsonb;
  end if;

  -- Personal domain, but a workspace invited this address: let them in.
  if exists (
    select 1 from public.invite i
    where lower(i.email) = v_email
      and i.accepted_at is null
      and i.expires_at > now()
  ) then
    return '{}'::jsonb;
  end if;

  -- ...or Dial8 itself invited them from the admin console.
  if exists (
    select 1 from public.signup_invite s
    where s.email = v_email
      and s.used_at is null
      and s.expires_at > now()
  ) then
    return '{}'::jsonb;
  end if;

  -- ...or someone asked to link agents with this address (436).
  if exists (
    select 1 from public.agent_link l
    where l.target_email = v_email
      and l.target_user_id is null
      and l.state = 'requested'
      and (l.expires_at is null or l.expires_at > now())
  ) then
    return '{}'::jsonb;
  end if;

  -- ...or sign-up is open to any address (740), except the throwaway mailboxes.
  if exists (select 1 from public.open_signup s where s.enabled) then
    if not public.is_disposable_email_domain(v_domain) then
      return '{}'::jsonb;
    end if;
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Temporary email addresses can''t be used to sign up. Use an address you keep.'
      )
    );
  end if;

  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Native Intelligence requires a business email to sign up. Personal addresses like Gmail or Yahoo aren''t accepted.'
    )
  );
end;
$$;

grant execute on function public.hook_require_work_email(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_require_work_email(jsonb) from authenticated, anon, public;

-- ── Starting a trial ───────────────────────────────────────────────────────

-- One mailbox, however it is written: the part after + is dropped everywhere,
-- and Gmail ignores dots and answers on two domains.
create or replace function public.signup_mailbox(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  with parts as (
    select split_part(split_part(lower(btrim(coalesce(p_email, ''))), '@', 1), '+', 1) as name,
           split_part(lower(btrim(coalesce(p_email, ''))), '@', 2) as domain
  )
  select case when domain in ('gmail.com', 'googlemail.com')
              then replace(name, '.', '') || '@gmail.com'
              else name || '@' || domain end
  from parts
$$;

revoke execute on function public.signup_mailbox(text) from public, anon, authenticated;
grant execute on function public.signup_mailbox(text) to service_role;

-- 'started', or why not: 'off', 'unconfirmed' (their email is not confirmed),
-- 'used' (they, or this mailbox, had one, or they have held a Stripe
-- subscription), 'full' (everyone's cap is reached).
create or replace function public.start_open_trial(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.open_signup;
  v_email text;
  v_confirmed timestamptz;
  v_started uuid;
begin
  select * into v_switch from public.open_signup;
  if v_switch.enabled is not true then
    return 'off';
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = p_user_id;
  if v_confirmed is null or coalesce(btrim(v_email), '') = '' then
    return 'unconfirmed';
  end if;

  if exists (
    select 1 from public.subscriptions s
    where s.user_id = p_user_id and s.stripe_subscription_id not like 'granted_%'
  ) then
    return 'used';
  end if;

  if (select coalesce(sum(t.spent_usd), 0) from public.open_trial t) >= v_switch.total_cap_usd then
    return 'full';
  end if;

  insert into public.open_trial (user_id, mailbox_hash, ends_at, cap_usd)
  values (
    p_user_id,
    encode(sha256(convert_to(public.signup_mailbox(v_email), 'UTF8')), 'hex'),
    now() + make_interval(days => v_switch.trial_days),
    v_switch.person_cap_usd
  )
  on conflict do nothing
  returning id into v_started;

  return case when v_started is null then 'used' else 'started' end;
end;
$$;

revoke execute on function public.start_open_trial(uuid) from public, anon, authenticated;
grant execute on function public.start_open_trial(uuid) to service_role;

create or replace function public.my_open_trial()
returns table (started_at timestamptz, ends_at timestamptz, cap_usd numeric, spent_usd numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select t.started_at, t.ends_at, t.cap_usd, t.spent_usd
  from public.open_trial t
  where t.user_id = auth.uid()
$$;

revoke execute on function public.my_open_trial() from public, anon;
grant execute on function public.my_open_trial() to authenticated, service_role;

-- ── The usage gate: 669's body plus the no-card trial ──────────────────────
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
    v_from_subscription boolean := false;
    v_override text;
    v_free_until timestamptz;
    v_sub_period_end timestamptz;
    v_cancelling_stale boolean := false;
    v_new_reset timestamptz;
    v_chatgpt_status text;
    v_demo_ws uuid;
    v_demo_cap numeric;
    v_demo_spend numeric;
    v_open_trial public.open_trial;
    v_open_total_cap numeric;
    v_open_total_spent numeric;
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
        SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE purchase_action = 'subscription' LIMIT 1;
    END IF;

    IF v_plan_def IS NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM subscriptions s
            WHERE s.user_id = p_user_id AND s.status IN ('active','trialing')
              AND (s.current_period_end IS NULL OR s.current_period_end > now() - interval '3 days')
        ) INTO v_from_subscription;
        IF v_from_subscription THEN
            SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE purchase_action = 'subscription' LIMIT 1;
        END IF;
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

    SELECT max(s.current_period_end) INTO v_sub_period_end
    FROM subscriptions s
    WHERE s.user_id = p_user_id AND s.status IN ('active','trialing')
      AND s.current_period_end > now();

    SELECT EXISTS (
        SELECT 1 FROM subscriptions s
        WHERE s.user_id = p_user_id AND s.status IN ('active','trialing')
          AND s.cancel_at_period_end = true
          AND s.current_period_end IS NOT NULL AND s.current_period_end <= now()
    ) INTO v_cancelling_stale;

    IF v_user_plan.user_id IS NOT NULL
       AND NOT COALESCE(v_plan_def.is_default, false)
       AND (
         (v_user_plan.usage_reset_date <= now() AND NOT v_cancelling_stale)
         OR (v_sub_period_end IS NOT NULL AND v_user_plan.usage_reset_date IS DISTINCT FROM v_sub_period_end)
       ) THEN
        v_new_reset := COALESCE(v_sub_period_end, date_trunc('month', now()) + interval '1 month');
        UPDATE ai_user_plans SET
            current_period_cost_usd = 0, current_period_tokens = 0, current_period_requests = 0,
            usage_reset_date = v_new_reset, updated_at = now()
        WHERE ai_user_plans.user_id = p_user_id;
        v_user_plan.current_period_cost_usd := 0;
        v_user_plan.current_period_tokens := 0;
        v_user_plan.current_period_requests := 0;
        v_user_plan.usage_reset_date := v_new_reset;
    END IF;

    IF COALESCE(v_plan_def.is_default, false) AND v_credit_balance <= 0 THEN
        -- The no-card trial (migration 740): this person has no override, is not
        -- staff, has no live subscription, no ChatGPT plan, no paid plan and no
        -- credits (each wins above), but started a trial with no card that is
        -- still running. Allowed while their own spend is under their cap and
        -- everyone's together is under the total. Before the self-reported
        -- trial_end_override below, so nothing a person can write in their own
        -- metadata steps round either cap.
        SELECT * INTO v_open_trial FROM public.open_trial t
        WHERE t.user_id = p_user_id AND t.ends_at > now();
        IF v_open_trial.id IS NOT NULL THEN
            SELECT s.total_cap_usd INTO v_open_total_cap FROM public.open_signup s;
            SELECT COALESCE(sum(t.spent_usd), 0) INTO v_open_total_spent FROM public.open_trial t;
            RETURN QUERY SELECT
                v_open_trial.spent_usd < v_open_trial.cap_usd AND v_open_total_spent < COALESCE(v_open_total_cap, 0),
                CASE WHEN v_open_trial.spent_usd < v_open_trial.cap_usd AND v_open_total_spent < COALESCE(v_open_total_cap, 0)
                    THEN 'open_trial' ELSE 'open_trial_limit_exceeded' END::TEXT,
                'Free trial'::TEXT, v_open_trial.spent_usd, v_open_trial.cap_usd, 0::INT, NULL::INT, false,
                NULL::timestamptz, v_credit_balance;
            RETURN;
        END IF;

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

-- ── The logger's plan: 160's body plus the no-card trial ───────────────────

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

  IF v_plan_def IS NULL THEN
    -- Same 3-day freshness window as check_ai_usage_limit so the gate and the
    -- logger never disagree on which plan (and allowance) applies.
    IF EXISTS (
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = p_user_id AND s.status IN ('active','trialing')
        AND (s.current_period_end IS NULL OR s.current_period_end > now() - interval '3 days')
    ) THEN
      SELECT * INTO v_plan_def FROM ai_plan_definitions WHERE purchase_action = 'subscription' LIMIT 1;
    END IF;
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

-- ── The trial's own ledger ─────────────────────────────────────────────────
-- Whose cost counts is the gate's own answer, as for a demo workspace (669), so
-- the two can never disagree: once someone subscribes, their spend stops
-- counting here. Never fails the insert it rides on.

create or replace function public.open_trial_meter_usage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cost numeric := coalesce(new.estimated_cost_usd, 0);
  v_reason text;
begin
  begin
    -- A web search's price rides in the row's metadata, never in its cost.
    if jsonb_typeof(new.metadata -> 'webSearchCostUsd') = 'number' then
      v_cost := v_cost + greatest((new.metadata ->> 'webSearchCostUsd')::numeric, 0);
    end if;
    if v_cost <= 0 or not exists (select 1 from public.open_trial t where t.user_id = new.user_id and t.ends_at > now()) then
      return new;
    end if;
    select g.reason into v_reason from public.check_ai_usage_limit(new.user_id, true) g;
    if v_reason in ('open_trial', 'open_trial_limit_exceeded') then
      update public.open_trial t set spent_usd = t.spent_usd + v_cost where t.user_id = new.user_id;
    end if;
  exception when others then
    raise warning 'open_trial_meter_usage: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.open_trial_meter_usage() from public, anon, authenticated;

drop trigger if exists open_trial_meter_usage on public.ai_usage_logs;
create trigger open_trial_meter_usage
  after insert on public.ai_usage_logs
  for each row execute function public.open_trial_meter_usage();

commit;

-- Verify (read-only):
--   select enabled, trial_days, person_cap_usd, total_cap_usd from public.open_signup;   -> f, 7, 5, 100
--   select position('open_trial_limit_exceeded' in pg_get_functiondef('public.check_ai_usage_limit(uuid, boolean)'::regprocedure)) > 0;  -> true
--   select proacl from pg_proc where oid = 'public.check_ai_usage_limit(uuid, boolean)'::regprocedure;
--     -> {postgres=X/postgres,service_role=X/postgres}

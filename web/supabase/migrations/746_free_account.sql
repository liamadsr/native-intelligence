-- ============================================================
-- 746: the free account. No card, no end date, none of our AI.
-- ============================================================
-- 740 opened sign-up with a trial: seven days, no card, held to an AI cap. From
-- here on someone who joins without paying gets a FREE ACCOUNT instead: the
-- whole workspace for as long as they like, and an agent that runs in their own
-- Claude Code (or on a ChatGPT plan they connected). Native Intelligence's own
-- models never run for it.
--
--   free_account                 one row per person, and per mailbox. RLS on, no
--                                policies: service role only.
--   start_free_account(user)     gives it, with 740's guards: the switch on the
--                                admin Invites page (open_signup.enabled), a
--                                confirmed email, no throwaway address, one per
--                                mailbox. Service role only. Someone who paid
--                                before and stopped may have one too.
--   my_free_account()            whether the caller has one (the trial wall).
--   is_free_account(user)        whether a person is on one NOW: has one, and no
--                                subscription, plan or override wins over it.
--   check_ai_usage_limit         740's body with its trial branch replaced: a
--                                free account answers allowed = false,
--                                'free_account'.
--
-- Everyone who started 740's trial has a free account from this migration on,
-- running or over (the backfill, and the gate and both readers count an
-- open_trial row as one). open_trial and start_open_trial stay as they are: the
-- code before this one keeps working until it is replaced.
--
-- Order: apply this BEFORE the code that reads it is rolled out (that code treats
-- a missing function as "no free accounts"). Between the two, AI stops for people
-- on a trial.
--
-- Additive, re-runnable. ITS OWN begin/commit: a BEGIN ... ROLLBACK wrapped
-- round this file for a rehearsal COMMITS it (strip the two lines first).

begin;

set local lock_timeout = '5s';

create table if not exists public.free_account (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  -- sha256 of the mailbox (signup_mailbox, 740), never the address.
  mailbox_hash text not null unique,
  started_at   timestamptz not null default now()
);

comment on table public.free_account is
  'Free accounts (746): no card, no end date, no use of our AI. One per person and per mailbox. Service role only; a person asks my_free_account().';

alter table public.free_account enable row level security;
revoke all on table public.free_account from public, anon, authenticated;
grant all on table public.free_account to service_role;

insert into public.free_account (user_id, mailbox_hash, started_at)
select t.user_id, t.mailbox_hash, t.started_at
from public.open_trial t
where t.user_id is not null
on conflict do nothing;

-- 'started' (also when they have one already), or why not: 'off', 'unconfirmed'
-- (their email is not confirmed), 'throwaway', 'used' (another account has this
-- mailbox).
create or replace function public.start_free_account(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed timestamptz;
  v_hash text;
begin
  if exists (select 1 from public.free_account f where f.user_id = p_user_id)
     or exists (select 1 from public.open_trial t where t.user_id = p_user_id) then
    return 'started';
  end if;

  if not exists (select 1 from public.open_signup s where s.enabled) then
    return 'off';
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = p_user_id;
  if v_confirmed is null or coalesce(btrim(v_email), '') = '' then
    return 'unconfirmed';
  end if;

  if public.is_disposable_email_domain(split_part(lower(btrim(v_email)), '@', 2)) then
    return 'throwaway';
  end if;

  v_hash := encode(sha256(convert_to(public.signup_mailbox(v_email), 'UTF8')), 'hex');
  if exists (select 1 from public.open_trial t where t.mailbox_hash = v_hash and t.user_id is not null) then
    return 'used';
  end if;

  insert into public.free_account (user_id, mailbox_hash) values (p_user_id, v_hash)
  on conflict do nothing;

  return case when exists (select 1 from public.free_account f where f.user_id = p_user_id)
              then 'started' else 'used' end;
end;
$$;

revoke execute on function public.start_free_account(uuid) from public, anon, authenticated;
grant execute on function public.start_free_account(uuid) to service_role;

create or replace function public.my_free_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.free_account f where f.user_id = auth.uid())
      or exists (select 1 from public.open_trial t where t.user_id = auth.uid())
$$;

revoke execute on function public.my_free_account() from public, anon;
grant execute on function public.my_free_account() to authenticated, service_role;

-- ── The usage gate: 740's body, its trial branch replaced ──────────────────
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

-- Whether a person is on a free account now. The two cheap reads first: nearly
-- everyone who asks has no row, and then the gate is never run.
create or replace function public.is_free_account(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if not exists (select 1 from public.free_account f where f.user_id = p_user_id)
     and not exists (select 1 from public.open_trial t where t.user_id = p_user_id) then
    return false;
  end if;
  select g.reason into v_reason from public.check_ai_usage_limit(p_user_id, true) g;
  return v_reason = 'free_account';
end;
$$;

revoke execute on function public.is_free_account(uuid) from public, anon, authenticated;
grant execute on function public.is_free_account(uuid) to service_role;

commit;

-- Verify (read-only):
--   select count(*) from public.open_trial t where t.user_id is not null
--     and not exists (select 1 from public.free_account f where f.user_id = t.user_id);   -> 0
--   select position('free_account' in pg_get_functiondef('public.check_ai_usage_limit(uuid, boolean)'::regprocedure)) > 0;  -> true
--   select proacl from pg_proc where oid = 'public.check_ai_usage_limit(uuid, boolean)'::regprocedure;
--     -> {postgres=X/postgres,service_role=X/postgres}

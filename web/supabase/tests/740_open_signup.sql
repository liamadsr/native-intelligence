-- DB-level test for migration 740: open sign-up. Off changes nothing; on lets a
-- personal address sign up and start one no-card trial per mailbox, held to a
-- cap per person and one for everyone.
--
-- Run against a database with the migrations applied (never PROD):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/740_open_signup.sql
-- Prints "740 open signup: all checks passed" and leaves nothing behind:
-- everything runs in one transaction that is rolled back. A failed check raises.

begin;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000740', 'jo.doe@gmail.com', now(), '{"full_name":"t740"}'::jsonb),
  ('00000000-0000-4000-8000-000000007401', 'jodoe+second@googlemail.com', now(), '{"full_name":"same mailbox"}'::jsonb),
  ('00000000-0000-4000-8000-000000007402', 't7402@example.invalid', null, '{"full_name":"unconfirmed"}'::jsonb),
  ('00000000-0000-4000-8000-000000007403', 't7403@example.invalid', now(), '{"full_name":"subscribed before"}'::jsonb),
  ('00000000-0000-4000-8000-000000007404', 't7404@example.invalid', now(), '{"full_name":"another"}'::jsonb);
insert into public.subscriptions (user_id, stripe_subscription_id, status, current_period_end)
values ('00000000-0000-4000-8000-000000007403', 'sub_t7403', 'canceled', now() - interval '30 days');

create function pg_temp.hook(p_email text) returns text language sql as $$
  select public.hook_require_work_email(jsonb_build_object('user', jsonb_build_object('email', p_email))) -> 'error' ->> 'message'
$$;
create function pg_temp.spend(p_user uuid, p_usd numeric, p_meta jsonb default '{}'::jsonb) returns void language sql as $$
  select public.log_ai_usage(p_user, 'claude', 'claude-haiku-5-5', 'ai_chat', 10, 10, 1, null, p_meta, p_usd)
$$;

do $t$
declare
  u constant uuid := '00000000-0000-4000-8000-000000000740';
  twin constant uuid := '00000000-0000-4000-8000-000000007401';
  unconfirmed constant uuid := '00000000-0000-4000-8000-000000007402';
  lapsed constant uuid := '00000000-0000-4000-8000-000000007403';
  other constant uuid := '00000000-0000-4000-8000-000000007404';
  r record;
  s text;
  n numeric;
begin
  -- Off, as the migration leaves it: today's rules.
  if (select enabled from public.open_signup) then raise exception '740: the switch must start off'; end if;
  if pg_temp.hook('a@gmail.com') not like '%requires a business email%' then raise exception '740: off, a personal address must be refused'; end if;
  if pg_temp.hook('a@acme.example') is not null then raise exception '740: off, a work address signs up'; end if;
  s := public.start_open_trial(u);
  if s <> 'off' then raise exception '740: off, expected off, got %', s; end if;
  select * into r from public.check_ai_usage_limit(u, true);
  if r.allowed or r.reason <> 'subscription_required' then raise exception '740: off, expected the wall, got % %', r.allowed, r.reason; end if;

  update public.open_signup set enabled = true, trial_days = 7, person_cap_usd = 5, total_cap_usd = 8;

  -- On: anyone but a throwaway address.
  if pg_temp.hook('a@gmail.com') is not null then raise exception '740: on, a personal address must sign up'; end if;
  if pg_temp.hook('a@mailinator.com') not like '%Temporary email%' then raise exception '740: on, a throwaway address must be refused'; end if;

  if public.start_open_trial(unconfirmed) <> 'unconfirmed' then raise exception '740: an unconfirmed email starts nothing'; end if;
  if public.start_open_trial(lapsed) <> 'used' then raise exception '740: a past subscriber gets no free trial'; end if;
  if public.start_open_trial(u) <> 'started' then raise exception '740: the trial must start'; end if;
  if public.start_open_trial(u) <> 'used' then raise exception '740: one trial per person'; end if;
  if public.start_open_trial(twin) <> 'used' then raise exception '740: one trial per mailbox'; end if;

  select * into r from public.check_ai_usage_limit(u, true);
  if not r.allowed or r.reason <> 'open_trial' or r.is_paid_plan or r.cost_limit <> 5 then raise exception '740: on trial, got % % % %', r.allowed, r.reason, r.is_paid_plan, r.cost_limit; end if;
  -- Background jobs ask with one argument.
  select * into r from public.check_ai_usage_limit(u);
  if not r.allowed then raise exception '740: background work must run on the trial, got %', r.reason; end if;

  -- Spend counts, a web search's price too, and none of it becomes a debt.
  perform pg_temp.spend(u, 3);
  perform pg_temp.spend(u, 0, '{"webSearchCostUsd": 0.5}'::jsonb);
  perform pg_temp.spend(u, 0, '{"webSearchCostUsd": "not a number"}'::jsonb);
  select spent_usd into n from public.open_trial where user_id = u;
  if n <> 3.5 then raise exception '740: expected 3.5 spent, got %', n; end if;
  if exists (select 1 from public.ai_user_credits where user_id = u and balance_usd < 0) then raise exception '740: a trial must not leave a debt'; end if;

  -- The person's cap. What they write in their own metadata does not lift it.
  perform pg_temp.spend(u, 2);
  update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('trial_end_override', (now() + interval '1 year')::text) where id = u;
  select * into r from public.check_ai_usage_limit(u, true);
  if r.allowed or r.reason <> 'open_trial_limit_exceeded' then raise exception '740: over the person cap, got % %', r.allowed, r.reason; end if;
  update auth.users set raw_user_meta_data = raw_user_meta_data - 'trial_end_override' where id = u;

  -- The cap for everyone together (5.5 of 8 is spent).
  if public.start_open_trial(other) <> 'started' then raise exception '740: room is left for another person'; end if;
  perform pg_temp.spend(other, 2.6);
  select * into r from public.check_ai_usage_limit(other, true);
  if r.allowed or r.reason <> 'open_trial_limit_exceeded' then raise exception '740: over the total cap, got % %', r.allowed, r.reason; end if;
  delete from public.open_trial where user_id = twin;
  update public.open_signup set total_cap_usd = 0;
  delete from public.subscriptions where user_id = lapsed;
  if public.start_open_trial(lapsed) <> 'full' then raise exception '740: nothing starts once the total is spent'; end if;
  update public.open_signup set total_cap_usd = 100;

  -- Switched off: a running trial keeps its days, nobody new starts.
  update public.open_signup set enabled = false;
  select * into r from public.check_ai_usage_limit(other, true);
  if not r.allowed or r.reason <> 'open_trial' then raise exception '740: switched off, a running trial goes on, got % %', r.allowed, r.reason; end if;
  if public.start_open_trial(lapsed) <> 'off' then raise exception '740: switched off, nobody new starts'; end if;

  -- A subscription wins, and its spend is not the trial's.
  insert into public.subscriptions (user_id, stripe_subscription_id, status, current_period_end) values (other, 'sub_t7404', 'active', now() + interval '30 days');
  select * into r from public.check_ai_usage_limit(other, true);
  if not r.allowed or not r.is_paid_plan then raise exception '740: a subscriber is a subscriber, got %', r.reason; end if;
  perform pg_temp.spend(other, 1);
  select spent_usd into n from public.open_trial where user_id = other;
  if n <> 2.6 then raise exception '740: a subscriber''s spend must not count, got %', n; end if;

  -- Over: the wall, as for anyone.
  update public.open_trial set ends_at = now() - interval '1 minute' where user_id = u;
  select * into r from public.check_ai_usage_limit(u, true);
  if r.allowed or r.reason <> 'subscription_required' then raise exception '740: ended, expected the wall, got % %', r.allowed, r.reason; end if;

  -- A deleted account frees neither the money nor the mailbox.
  delete from auth.users where id = u;
  select count(*) into n from public.open_trial where user_id is null and spent_usd = 5.5;
  if n <> 1 then raise exception '740: a deleted account must leave its trial behind'; end if;
  update public.open_signup set enabled = true;
  if public.start_open_trial(twin) <> 'used' then raise exception '740: the mailbox of a deleted account had its trial'; end if;
end $t$;

-- Only the service role reaches the tables and starts a trial; a person reads their own.
do $t$
begin
  if has_table_privilege('authenticated', 'public.open_signup', 'select') or has_table_privilege('anon', 'public.open_trial', 'select')
     or has_table_privilege('authenticated', 'public.open_trial', 'update')
     or has_function_privilege('authenticated', 'public.start_open_trial(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.check_ai_usage_limit(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'public.my_open_trial()', 'execute')
     or not has_function_privilege('authenticated', 'public.my_open_trial()', 'execute')
     or not has_function_privilege('supabase_auth_admin', 'public.hook_require_work_email(jsonb)', 'execute')
     or not has_function_privilege('supabase_auth_admin', 'public.is_disposable_email_domain(text)', 'execute') then
    raise exception '740: wrong grants';
  end if;
end $t$;

select '740 open signup: all checks passed' as result;
rollback;

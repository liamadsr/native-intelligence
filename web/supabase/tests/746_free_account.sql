-- DB-level test for migration 746: the free account. One per mailbox, no end,
-- and the usage gate never allows it our AI.
--
-- Run against a database with the migrations applied (never PROD):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/746_free_account.sql
-- Prints "746 free account: all checks passed" and leaves nothing behind.
-- (740_open_signup.sql's trial answers are 740's: from 746 on, a trial is a free account.)

begin;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000746', 'jo.doe746@gmail.com', now(), '{"full_name":"t746"}'::jsonb),
  ('00000000-0000-4000-8000-000000007461', 'jodoe746+second@googlemail.com', now(), '{"full_name":"same mailbox"}'::jsonb),
  ('00000000-0000-4000-8000-000000007462', 't7462@example.invalid', null, '{"full_name":"unconfirmed"}'::jsonb);
update public.open_signup set enabled = false;

do $t$
declare
  u constant uuid := '00000000-0000-4000-8000-000000000746';
  r record;
begin
  if public.start_free_account(u) <> 'off' then raise exception '746: switched off, nobody starts'; end if;
  update public.open_signup set enabled = true;
  if public.start_free_account(u) <> 'started' then raise exception '746: it must start'; end if;
  if public.start_free_account('00000000-0000-4000-8000-000000007461') <> 'used' then raise exception '746: one per mailbox'; end if;
  if public.start_free_account('00000000-0000-4000-8000-000000007462') <> 'unconfirmed' then raise exception '746: an unconfirmed email starts nothing'; end if;

  update public.free_account set started_at = now() - interval '60 days' where user_id = u;
  select * into r from public.check_ai_usage_limit(u, true);
  if r.allowed or r.reason <> 'free_account' then raise exception '746: expected the refusal, got % %', r.allowed, r.reason; end if;
  if not public.is_free_account(u) then raise exception '746: still a free account after 60 days'; end if;

  insert into public.subscriptions (user_id, stripe_subscription_id, status, current_period_end) values (u, 'sub_t746', 'active', now() + interval '30 days');
  if public.is_free_account(u) then raise exception '746: a subscription wins'; end if;
  update public.subscriptions set status = 'canceled', current_period_end = now() - interval '10 days' where user_id = u;
  if not public.is_free_account(u) then raise exception '746: back to the free account when it ends'; end if;

  if has_table_privilege('authenticated', 'public.free_account', 'select')
     or has_function_privilege('authenticated', 'public.start_free_account(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.is_free_account(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.my_free_account()', 'execute') then
    raise exception '746: wrong grants';
  end if;
end $t$;

select '746 free account: all checks passed' as result;
rollback;

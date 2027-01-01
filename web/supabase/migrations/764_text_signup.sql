-- ============================================================
-- 764: signing up by text, and signing in with a phone number.
-- ============================================================
-- Takes over 750 (draft, never applied anywhere) and adds what the home page's
-- phone field and the free first look need.
--
--   phone_signup_code            (457) a stranger's text: their name, their
--                                business, what else they wrote, where the tap
--                                on the agree link got to.
--   phone_web_code               a six-digit code asked for on a web page, before
--                                anybody is signed in. Bound to the browser that
--                                asked (challenge_hash), never to an account.
--   text_signup                  one row per account made with a phone number:
--                                where the scripted setup is, and what it cost.
--   text_signup_limits           the owner's limits, one row: new accounts a day
--                                (50), dollars a day, dollars a person, and how
--                                much of a person's may be AI. And whether the
--                                home page shows its phone field (off).
--   text_signup_day              what a UTC day used of them.
--   claim_text_signup            takes one of the day's places, or says why not.
--   release_text_signup          gives it back when the account wasn't made.
--   spend_text_signup            reserves money BEFORE a text or an AI call; false
--                                means it must not happen.
--   claim_first_look             the one free look, once per account and mailbox.
--   start_free_account           (746) also for an account with a confirmed phone
--                                and no email, when it came through the door above.
--   take_phone_web_code          counts and writes one code, in one step.
--   account_for_sign_in_link     whose account an email opens.
--   clear_phone_session_email    takes away the address a phone-only account is
--                                lent for the moment its session is made.
--
-- Everything is service role only: no client reads or writes any of it.
--
-- Order: apply BEFORE the code that needs it is rolled out. The code in
-- production before this one keeps working with it applied.
-- Additive, re-runnable. ITS OWN begin/commit: strip them for a rehearsal.

begin;

set local lock_timeout = '5s';

-- ── A stranger's text (was 750) ────────────────────────────────────────────

alter table public.phone_signup_code
  add column if not exists owner_name text null,
  add column if not exists business_name text null,
  add column if not exists said text null,
  add column if not exists claimed_at timestamptz null,
  add column if not exists signed_up_at timestamptz null;

alter table public.phone_signup_code drop constraint if exists phone_signup_code_words_length;
alter table public.phone_signup_code
  add constraint phone_signup_code_words_length
  check (char_length(owner_name) <= 60 and char_length(business_name) <= 60 and char_length(said) <= 600) not valid;
alter table public.phone_signup_code validate constraint phone_signup_code_words_length;

create index if not exists phone_signup_code_hash_idx on public.phone_signup_code (code_hash);

comment on table public.phone_signup_code is
  'A pending sign-up by text for a number nobody linked (457, 764): the hash of its link''s token, their name, the business''s and what else they wrote, and expiry. Also the per-number send ledger. Service role only (no client policy on purpose).';
comment on column public.phone_signup_code.claimed_at is 'When the link''s button was tapped (764). consumed_at alone means a newer text replaced it.';
comment on column public.phone_signup_code.signed_up_at is 'When the account was made (764). `said` is cleared then.';

-- ── A code asked for on a web page ─────────────────────────────────────────

create table if not exists public.phone_web_code (
  id              uuid primary key default gen_random_uuid(),
  phone_e164      text not null check (phone_e164 ~ '^\+1[2-9][0-9]{9}$'),
  intent          text not null check (intent in ('signup', 'signin')),
  -- sha256 of the token in the asking browser's HttpOnly cookie.
  challenge_hash  text not null unique check (char_length(challenge_hash) = 64),
  code_hash       text not null check (char_length(code_hash) = 64),
  attempts        integer not null default 0 check (attempts between 0 and 5),
  -- The words they ticked; null for a sign-in, which asks for no texts but the code.
  consent_version text null,
  -- A keyed hash, never the address.
  ip_hash         text null,
  expires_at      timestamptz not null,
  verified_at     timestamptz null,
  consumed_at     timestamptz null,
  created_at      timestamptz not null default now()
);
create index if not exists phone_web_code_phone_idx on public.phone_web_code (phone_e164, created_at desc);
create index if not exists phone_web_code_ip_idx on public.phone_web_code (ip_hash, created_at desc) where ip_hash is not null;
create index if not exists phone_web_code_created_idx on public.phone_web_code (created_at desc);

alter table public.phone_web_code enable row level security;
revoke all on table public.phone_web_code from public, anon, authenticated;
grant all on table public.phone_web_code to service_role;
comment on table public.phone_web_code is
  'Six-digit codes asked for on the home page or the sign-in page (764), bound to the browser that asked. Service role only.';

-- ── The sign-up itself, and its limits ─────────────────────────────────────

create table if not exists public.text_signup (
  id            uuid primary key default gen_random_uuid(),
  phone_e164    text not null,
  source        text not null check (source in ('home', 'text')),
  -- Null while the account is being made, and again once it is deleted: the row
  -- stays, so a deleted account is not a second free look.
  user_id       uuid null unique references auth.users(id) on delete set null,
  workspace_id  uuid null references public.workspace(id) on delete set null,
  step          text not null default 'hello'
                check (step in ('hello', 'connect', 'looking', 'reply', 'working', 'today', 'customers', 'ended')),
  step_at       timestamptz not null default now(),
  owner_name    text null check (char_length(owner_name) <= 60),
  asked_again   boolean not null default false,
  reminded_at   timestamptz null,
  looked_at     timestamptz null,
  mailbox_hash  text null unique,
  -- The one thread found and the reply shown: ids, who it goes to, the words.
  find          jsonb null check (pg_column_size(find) <= 16384),
  spent_usd     numeric(10,4) not null default 0,
  ai_usd        numeric(10,4) not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists text_signup_phone_idx on public.text_signup (phone_e164, created_at desc);

alter table public.text_signup enable row level security;
revoke all on table public.text_signup from public, anon, authenticated;
grant all on table public.text_signup to service_role;
comment on table public.text_signup is
  'Accounts made with a phone number (764): the step their setup by text is on, and what it has cost. Service role only.';

create table if not exists public.text_signup_limits (
  id               boolean primary key default true check (id),
  accounts_per_day integer not null default 50 check (accounts_per_day >= 0),
  day_cap_usd      numeric(10,2) not null default 30 check (day_cap_usd >= 0),
  person_cap_usd   numeric(10,2) not null default 0.50 check (person_cap_usd >= 0),
  ai_cap_usd       numeric(10,2) not null default 0.25 check (ai_cap_usd >= 0),
  -- The home page's phone field. Off until the carriers have approved its words.
  home_open        boolean not null default false,
  updated_at       timestamptz not null default now()
);
insert into public.text_signup_limits (id) values (true) on conflict do nothing;
alter table public.text_signup_limits enable row level security;
revoke all on table public.text_signup_limits from public, anon, authenticated;
grant all on table public.text_signup_limits to service_role;
comment on table public.text_signup_limits is
  'The limits on signing up by text (764), one row. accounts_per_day 0 closes it; home_open shows the phone field on the home page. Service role only.';

create table if not exists public.text_signup_day (
  day       date primary key,
  accounts  integer not null default 0,
  spent_usd numeric(10,4) not null default 0
);
alter table public.text_signup_day enable row level security;
revoke all on table public.text_signup_day from public, anon, authenticated;
grant all on table public.text_signup_day to service_role;
comment on table public.text_signup_day is 'What one UTC day used of text_signup_limits (764). Service role only.';

-- Take one of the day's places. reason: 'ok'; 'off' (open sign-up, or the home
-- page's phone field, is switched off); 'full' (the day's places or money are gone); 'recent' (this number made
-- an account in the last 30 days, so a number can't be used for look after look).
create or replace function public.claim_text_signup(p_phone text, p_source text)
returns table (id uuid, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_limits public.text_signup_limits;
  v_day public.text_signup_day;
  v_id uuid;
begin
  if not exists (select 1 from public.open_signup s where s.enabled) then
    return query select null::uuid, 'off'::text; return;
  end if;
  select * into v_limits from public.text_signup_limits l where l.id;
  if p_source = 'home' and not coalesce(v_limits.home_open, false) then
    return query select null::uuid, 'off'::text; return;
  end if;
  insert into public.text_signup_day (day) values (v_today) on conflict do nothing;
  -- This row lock is what makes the count exact when many arrive at once.
  select * into v_day from public.text_signup_day d where d.day = v_today for update;

  if exists (select 1 from public.text_signup t where t.phone_e164 = p_phone and t.created_at > now() - interval '30 days') then
    return query select null::uuid, 'recent'::text; return;
  end if;
  if v_day.accounts >= coalesce(v_limits.accounts_per_day, 0) or v_day.spent_usd >= coalesce(v_limits.day_cap_usd, 0) then
    return query select null::uuid, 'full'::text; return;
  end if;

  update public.text_signup_day d set accounts = d.accounts + 1 where d.day = v_today;
  insert into public.text_signup (phone_e164, source) values (p_phone, p_source) returning text_signup.id into v_id;
  return query select v_id, 'ok'::text;
end;
$$;

create or replace function public.release_text_signup(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created timestamptz;
begin
  delete from public.text_signup t where t.id = p_id and t.user_id is null and t.step = 'hello' returning t.created_at into v_created;
  if v_created is not null then
    update public.text_signup_day d set accounts = greatest(d.accounts - 1, 0) where d.day = (v_created at time zone 'utc')::date;
  end if;
end;
$$;

-- Reserve p_usd before it is spent. p_user null: a code or a number check,
-- before there is a person (the day's money only). p_kind 'ai' also counts
-- against the person's AI share. False: over a limit, or nobody's sign-up.
create or replace function public.spend_text_signup(p_user uuid, p_kind text, p_usd numeric)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_limits public.text_signup_limits;
  v_spent numeric;
  v_row public.text_signup;
begin
  if p_usd is null or p_usd < 0 or p_kind not in ('ai', 'text', 'check') then
    return false;
  end if;
  select * into v_limits from public.text_signup_limits l where l.id;
  insert into public.text_signup_day (day) values (v_today) on conflict do nothing;
  select d.spent_usd into v_spent from public.text_signup_day d where d.day = v_today for update;
  if v_spent + p_usd > coalesce(v_limits.day_cap_usd, 0) then
    return false;
  end if;

  if p_user is not null then
    select * into v_row from public.text_signup t where t.user_id = p_user for update;
    if v_row.id is null
       or v_row.spent_usd + p_usd > coalesce(v_limits.person_cap_usd, 0)
       or (p_kind = 'ai' and v_row.ai_usd + p_usd > coalesce(v_limits.ai_cap_usd, 0)) then
      return false;
    end if;
    update public.text_signup t
       set spent_usd = t.spent_usd + p_usd,
           ai_usd = t.ai_usd + case when p_kind = 'ai' then p_usd else 0 end
     where t.id = v_row.id;
  elsif p_kind = 'ai' then
    return false;
  end if;

  update public.text_signup_day d set spent_usd = d.spent_usd + p_usd where d.day = v_today;
  return true;
end;
$$;

-- The one free look: once per account, and once per mailbox whoever connects it.
create or replace function public.claim_first_look(p_user uuid, p_mailbox text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(public.signup_mailbox(p_mailbox), 'UTF8')), 'hex');
begin
  update public.text_signup t
     set looked_at = now(), mailbox_hash = v_hash, step = 'looking', step_at = now()
   where t.user_id = p_user and t.looked_at is null and t.step in ('hello', 'connect');
  return case when found then 'claimed' else 'done' end;
exception when unique_violation then
  return 'used';
end;
$$;

-- ── The free account, for somebody with only a phone ───────────────────────

create or replace function public.start_free_account(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed timestamptz;
  v_phone_confirmed timestamptz;
  v_hash text;
begin
  if exists (select 1 from public.free_account f where f.user_id = p_user_id)
     or exists (select 1 from public.open_trial t where t.user_id = p_user_id) then
    return 'started';
  end if;

  if not exists (select 1 from public.open_signup s where s.enabled) then
    return 'off';
  end if;

  select u.email, u.email_confirmed_at, u.phone_confirmed_at
    into v_email, v_confirmed, v_phone_confirmed
  from auth.users u where u.id = p_user_id;

  -- 764: no email, but a phone that was proved and a place claimed for it. The
  -- limits on those are claim_text_signup's, so the mark is the account's own.
  if coalesce(btrim(v_email), '') = '' and v_phone_confirmed is not null
     and exists (select 1 from public.text_signup t where t.user_id = p_user_id) then
    insert into public.free_account (user_id, mailbox_hash)
    values (p_user_id, encode(sha256(convert_to('text-signup:' || p_user_id::text, 'UTF8')), 'hex'))
    on conflict do nothing;
    return 'started';
  end if;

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

-- ── A session for somebody with only a phone ───────────────────────────────

-- The sign-in server makes a session from an email's one-time token only. A
-- phone-only account is lent an address that can't exist for that moment
-- (src/lib/auth/phone-session.ts); this takes it away again. It touches no
-- other address.
create or replace function public.clear_phone_session_email(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.identities i
   where i.user_id = p_user_id and i.provider = 'email'
     and lower(i.identity_data ->> 'email') = p_user_id::text || '@phone.invalid';
  update auth.users u
     set email = null, email_confirmed_at = null, updated_at = now()
   where u.id = p_user_id and lower(u.email) = p_user_id::text || '@phone.invalid';
  return found;
end;
$$;

-- One code for a page: counted and written under one lock, so requests sent
-- together can't pass the limits together. 'first' is the number's first code in
-- a day, 'ok' another one; anything else says which limit was reached and writes
-- nothing. Three per number in ten minutes and ten a day; ten an hour and thirty
-- a day from one address; five hundred sign-in codes a day from everybody.
create or replace function public.take_phone_web_code(
  p_phone text, p_intent text, p_challenge_hash text, p_code_hash text, p_consent_version text, p_ip_hash text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('phone_web_code'));
  select count(*) into v_day from public.phone_web_code c where c.phone_e164 = p_phone and c.created_at > now() - interval '1 day';
  if v_day >= 10 or (select count(*) from public.phone_web_code c where c.phone_e164 = p_phone and c.created_at > now() - interval '10 minutes') >= 3 then
    return 'number_full';
  end if;
  if p_ip_hash is not null and (
    (select count(*) from public.phone_web_code c where c.ip_hash = p_ip_hash and c.created_at > now() - interval '1 hour') >= 10
    or (select count(*) from public.phone_web_code c where c.ip_hash = p_ip_hash and c.created_at > now() - interval '1 day') >= 30
  ) then
    return 'address_full';
  end if;
  if p_intent = 'signin' and (select count(*) from public.phone_web_code c where c.intent = 'signin' and c.created_at > now() - interval '1 day') >= 500 then
    return 'day_full';
  end if;
  insert into public.phone_web_code (phone_e164, intent, challenge_hash, code_hash, consent_version, ip_hash, expires_at)
  values (p_phone, p_intent, p_challenge_hash, p_code_hash, p_consent_version, p_ip_hash, now() + interval '10 minutes');
  return case when v_day = 0 then 'first' else 'ok' end;
end;
$$;
revoke execute on function public.take_phone_web_code(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.take_phone_web_code(text, text, text, text, text, text) to service_role;

-- Whose account an email opens: the address they sign in with, or, for somebody
-- who signed up with a phone, the mailbox they connected. The link goes to that
-- address and nowhere else.
create or replace function public.account_for_sign_in_link(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from (
    select u.id, 0 as way, u.created_at from auth.users u
     where lower(u.email) = lower(btrim(p_email)) and u.email_confirmed_at is not null
    union all
    select t.user_id, 1, t.created_at
      from public.text_signup t
      join public.connected_account c on c.user_id = t.user_id
      join auth.users u on u.id = t.user_id
     where lower(c.account_email) = lower(btrim(p_email)) and c.capability = 'email' and u.email is null
  ) found
  order by way, created_at desc
  limit 1;
$$;

revoke execute on function public.account_for_sign_in_link(text) from public, anon, authenticated;
grant execute on function public.account_for_sign_in_link(text) to service_role;
revoke execute on function public.claim_text_signup(text, text) from public, anon, authenticated;
revoke execute on function public.release_text_signup(uuid) from public, anon, authenticated;
revoke execute on function public.spend_text_signup(uuid, text, numeric) from public, anon, authenticated;
revoke execute on function public.claim_first_look(uuid, text) from public, anon, authenticated;
revoke execute on function public.start_free_account(uuid) from public, anon, authenticated;
revoke execute on function public.clear_phone_session_email(uuid) from public, anon, authenticated;
grant execute on function public.claim_text_signup(text, text) to service_role;
grant execute on function public.release_text_signup(uuid) to service_role;
grant execute on function public.spend_text_signup(uuid, text, numeric) to service_role;
grant execute on function public.claim_first_look(uuid, text) to service_role;
grant execute on function public.start_free_account(uuid) to service_role;
grant execute on function public.clear_phone_session_email(uuid) to service_role;

-- ── Links and the text ledger ──────────────────────────────────────────────

-- 'customer_list': a page that takes the owner's customer file. 'sign_in': the
-- second check, and the way back in without the phone: a link to the account's
-- own email.
alter table public.one_time_link drop constraint if exists one_time_link_purpose_check;
alter table public.one_time_link
  add constraint one_time_link_purpose_check check (purpose in ('oauth_connect', 'customer_list', 'sign_in'));

-- 457's list, plus 'setup': the scripted setup's own texts.
alter table public.sms_message drop constraint if exists sms_message_kind_check;
alter table public.sms_message
  add constraint sms_message_kind_check check (
    kind in (
      'text', 'stop', 'start', 'help', 'unknown', 'limited', 'approval', 'code_miss',
      'guest_text', 'guest_invite', 'guest_join',
      'signup_code_miss',
      'verification', 'welcome', 'reply', 'notice', 'unknown_reply', 'auto_reply', 'needs_you', 'approval_result',
      'guest_reply', 'guest_welcome', 'guest_notice',
      'away',
      'signup_code', 'connected',
      'setup'
    )
  );

commit;

-- Verify (read-only):
--   select accounts_per_day, day_cap_usd, person_cap_usd, ai_cap_usd from public.text_signup_limits;  -> 50, 30.00, 0.50, 0.25
--   select relname, relrowsecurity from pg_class where relname in ('phone_web_code','text_signup','text_signup_limits','text_signup_day');  -> all true
--   select proname, proacl from pg_proc where proname in ('claim_text_signup','spend_text_signup','claim_first_look','clear_phone_session_email');  -> service_role only

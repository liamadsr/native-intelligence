-- ============================================================
-- 761: A business's own website books into its calendar here
-- ============================================================
-- NUMBER: 761 is the first free number when this was written: main ends at
-- 754, and open drafts hold 748, 750 and 755 to 760. Re-list before merging,
-- and renumber (the file, this line and
-- src/lib/website-booking/__tests__/migration-761.pglite.test.ts) if taken.
--
-- NEEDS 756 (customers' calls) first: section 4 replaces its two functions.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it.
--
-- What it does (docs/WEBSITE_BOOKING.md is the contract with the website):
--   1. website_connection: a website that books into a workspace's job link.
--      Its key is kept as a hash only, its signing secret encrypted.
--   2. website_booking: what the website calls a booking (its reference), and
--      the meeting_booking that came of it; what the website and its customer
--      last knew; a time held for 30 minutes; two people for one hour.
--      website_booking_event: what happened to it, for the screens.
--      website_owner_email: each email the owner is owed, once.
--      website_request: how many calls a key made, for its limits.
--   3. website_change: what the website still has to hear. A trigger on
--      meeting_booking writes it in the transaction that moved or cancelled
--      the booking, whoever did it, so no change is lost between the two.
--   4. A day's limit counts the times a website holds too, and the limit
--      itself moves to the job link (booking_link.daily_cap), where calls,
--      the website, the booking page and bookings added by hand share it.
--
-- RLS is on with no policy: only the service role reads or writes these. The
-- screens go through routes that check who asks.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The connection -------------------------------------------------------------

-- The limit calls were set to is the job link's now. The first run only: a second would undo an owner who has since taken the limit off.
do $$
begin
  if to_regclass('public.website_connection') is null then
    update public.booking_link l
      set daily_cap = (w.settings->'calls'->>'per_day')::integer, updated_at = now()
      from public.workspace w
      where w.id = l.workspace_id and l.purpose = 'job' and l.daily_cap is null
        and case when jsonb_typeof(w.settings->'calls'->'per_day') = 'number' then (w.settings->'calls'->>'per_day') ~ '^[1-9][0-9]?$' else false end;
  end if;
end;
$$;

create table if not exists public.website_connection (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  link_id uuid not null references public.booking_link (id) on delete cascade,
  -- What the owner typed, as a bare host: the only one ever called.
  host text not null check (host ~ '^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])$' and host like '%.%'),
  -- SHA-256 of the key, in hex. The key is shown once and never stored.
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_last4 text not null check (char_length(key_last4) = 4),
  key_made_at timestamptz not null default now(),
  secret_encrypted text not null,
  enabled boolean not null default false,
  enabled_at timestamptz,
  -- Turned off for good: the row stays, so its key is told "off" and its bookings keep their story.
  disconnected_at timestamptz,
  book_without_asking boolean not null default true,
  email_owner boolean not null default true,
  -- Where the owner is emailed; null: the address they sign in with.
  owner_email text check (char_length(owner_email) <= 200),
  -- When the website last read the open times, and last answered a check.
  last_read_at timestamptz,
  last_ok_at timestamptz,
  checked_at timestamptz,
  misses integer not null default 0,
  -- Since when it hasn't answered: set at the first miss, shown from the third.
  failing_since timestamptz,
  -- The booking emails it told us of, up to here.
  emailed_until timestamptz,
  -- What the website last said of itself: { mode, rules }.
  site jsonb not null default '{}'::jsonb,
  -- The setup's practice booking: { reference, until, … }.
  practice jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists website_connection_live_key on public.website_connection (link_id) where disconnected_at is null;
create index if not exists website_connection_workspace_idx on public.website_connection (workspace_id);
create index if not exists website_connection_owner_idx on public.website_connection (owner_user_id);
create index if not exists website_connection_check_idx on public.website_connection (checked_at) where enabled and disconnected_at is null;

comment on table public.website_connection is
  'A business''s own website that reads open times from its job link and books there (761). One live connection per link. Service role only.';

-- 2. Its bookings -----------------------------------------------------------------

create table if not exists public.website_booking (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  connection_id uuid not null references public.website_connection (id) on delete cascade,
  -- The website's own booking id.
  reference text not null check (reference ~ '^[A-Za-z0-9_:.-]{1,100}$'),
  booking_id uuid references public.meeting_booking (id) on delete set null,
  contact_id uuid references public.contact (id) on delete set null,
  -- held, released: no booking yet. booked: booking_id says the rest. clash: taken by someone else, the owner's to settle. cancelled: over without a booking.
  state text not null default 'held' check (state in ('held', 'released', 'booked', 'clash', 'cancelled')),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  hold_until timestamptz,
  came_by text not null default 'web' check (came_by in ('web', 'assistant')),
  -- Taken by the website while it couldn't reach us; copied in when it was connected.
  alone boolean not null default false,
  copied boolean not null default false,
  practice boolean not null default false,
  -- The customer, the address, the lines and their prices, as the website sent them.
  detail jsonb not null default '{}'::jsonb,
  -- Goes up with every change; the website applies only a higher one.
  seq integer not null default 0,
  -- What the website, and so its customer, last knew, and at which seq. pending: it did this without us and waits for our word. cancelling: the customer cancelled there and knows it.
  site_state text not null default 'none' check (site_state in ('none', 'pending', 'waiting', 'booked', 'cancelling', 'cancelled')),
  site_starts_at timestamptz,
  site_seq integer not null default 0,
  -- When seq last went up, and when the website last heard a number: what it did after is news, though it carries an old one.
  seq_at timestamptz not null default now(),
  site_seq_at timestamptz not null default now(),
  -- Two people for one hour, until the owner chooses (nothing is said to the website meanwhile): { with, name, by, booked_at, offer, at }.
  clash jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, reference)
);

create unique index if not exists website_booking_booking_key on public.website_booking (booking_id) where booking_id is not null;
create index if not exists website_booking_contact_idx on public.website_booking (contact_id) where contact_id is not null;
create index if not exists website_booking_workspace_idx on public.website_booking (workspace_id, created_at desc);
create index if not exists website_booking_clash_idx on public.website_booking (workspace_id) where state = 'clash';

comment on table public.website_booking is
  'A booking as the business''s website names it (761), beside the meeting_booking it became. Service role only.';

create table if not exists public.website_booking_event (
  id uuid primary key default gen_random_uuid(),
  website_booking_id uuid not null references public.website_booking (id) on delete cascade,
  connection_id uuid not null references public.website_connection (id) on delete cascade,
  what text not null check (what in ('booked', 'waiting', 'confirmed', 'clash', 'moved', 'cancelled', 'emailed_booked', 'emailed_moved', 'emailed_cancelled')),
  -- customer, owner, or nobody (it settled by itself, the website's own emails).
  who text check (who in ('customer', 'owner')),
  at timestamptz not null default now(),
  -- { from, to } of a move; { by: 'site' | 'here' } of an email.
  detail jsonb not null default '{}'::jsonb,
  -- The same thing told twice is one line.
  unique (website_booking_id, what, at)
);
create index if not exists website_booking_event_connection_idx on public.website_booking_event (connection_id, at desc);

create table if not exists public.website_owner_email (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.website_connection (id) on delete cascade,
  website_booking_id uuid references public.website_booking (id) on delete cascade,
  kind text not null check (kind in ('booked', 'moved', 'cancelled', 'clash', 'down', 'back')),
  -- One email for one thing: the booking and what happened to it, or the outage.
  once_key text not null unique,
  detail jsonb not null default '{}'::jsonb,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  -- Taken by a sender, and sent.
  claimed_at timestamptz,
  sent_at timestamptz
);
create index if not exists website_owner_email_due_idx on public.website_owner_email (created_at) where sent_at is null;
create index if not exists website_owner_email_connection_idx on public.website_owner_email (connection_id);
create index if not exists website_owner_email_booking_idx on public.website_owner_email (website_booking_id) where website_booking_id is not null;

create table if not exists public.website_request (
  connection_id uuid not null references public.website_connection (id) on delete cascade,
  kind text not null check (kind in ('read', 'write', 'hold')),
  since timestamptz not null default now(),
  calls integer not null default 1,
  primary key (connection_id, kind)
);

-- A merged or moved contact takes them along, as 756 does for calls.
create or replace function public.website_booking_follow_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.merged_into_contact_id is not null
     and new.merged_into_contact_id is distinct from old.merged_into_contact_id then
    update public.website_booking set contact_id = new.merged_into_contact_id, updated_at = now() where contact_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.website_booking_follow_contact() from public, anon, authenticated;
drop trigger if exists website_booking_follow_contact on public.contact;
create trigger website_booking_follow_contact
  after update of merged_into_contact_id on public.contact
  for each row execute function public.website_booking_follow_contact();

-- A time the website holds is a claim on the owner's time like any other.
alter table public.host_time_claim add column if not exists website_booking_id uuid references public.website_booking (id) on delete cascade;
create index if not exists host_time_claim_website_idx on public.host_time_claim (website_booking_id) where website_booking_id is not null;
alter table public.host_time_claim drop constraint if exists host_time_claim_kind_check;
alter table public.host_time_claim
  add constraint host_time_claim_kind_check check (
    (kind = 'hold' and offer_id is not null and slot_id is not null and expires_at is not null and claim_key = offer_id)
    or (kind = 'hold' and website_booking_id is not null and expires_at is not null and claim_key = website_booking_id)
    or (kind = 'booking' and booking_id is not null and claim_key = booking_id)
  );

alter table public.meeting_booking drop constraint if exists meeting_booking_channel_check;
alter table public.meeting_booking
  add constraint meeting_booking_channel_check check (channel is null or channel in ('sms', 'link', 'phone', 'owner', 'website'));

-- 3. What the website still has to hear ------------------------------------------------

create table if not exists public.website_change (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.website_connection (id) on delete cascade,
  website_booking_id uuid not null references public.website_booking (id) on delete cascade,
  seq integer not null,
  state text not null check (state in ('booked', 'cancelled')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- The website emails the customer about it; false when the owner did from here.
  tell boolean not null default true,
  -- Not sent before then: a move whose calendar refuses is put back, and this goes with it.
  not_before timestamptz not null,
  -- Counted before the call: from the first on, the website may have it whatever we heard.
  attempts integer not null default 0,
  -- What it is to the customer, once the website has it and only its email is owed.
  news text check (news in ('booked', 'moved', 'cancelled')),
  last_error text check (char_length(last_error) <= 200),
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  -- When the website said its email went out.
  emailed_at timestamptz,
  gave_up_at timestamptz
);
-- One waits per booking: a later change takes its place.
create unique index if not exists website_change_open_key on public.website_change (website_booking_id) where delivered_at is null and gave_up_at is null;
create index if not exists website_change_due_idx on public.website_change (not_before) where delivered_at is null and gave_up_at is null;
create index if not exists website_change_connection_idx on public.website_change (connection_id);

comment on table public.website_change is
  'What a website must still be told of a booking (761), written in the transaction that changed it. Holds the whole truth, not a step.';

-- The booking as it is against what the website knows: one open change when they differ, none when they don't. The caller has the website_booking row locked.
create or replace function public.website_booking_compare(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.website_booking%rowtype;
  b public.meeting_booking%rowtype;
  v_state text;
  v_start timestamptz;
  v_end timestamptz;
  v_same boolean;
begin
  select * into w from public.website_booking where id = p_id for update;
  if not found or w.practice or w.clash is not null then return; end if;
  if w.booking_id is not null then
    select * into b from public.meeting_booking where id = w.booking_id;
    v_state := case when b.state = 'confirmed' then 'booked' when b.state in ('requested', 'booking') then 'waiting' else 'cancelled' end;
    v_start := coalesce(b.starts_at, w.starts_at);
    v_end := coalesce(b.ends_at, w.ends_at);
  elsif w.state = 'cancelled' then
    v_state := 'cancelled'; v_start := w.starts_at; v_end := w.ends_at;
  else
    return; -- a hold, or two people for one hour: nothing is decided yet
  end if;

  v_same := (v_state = 'cancelled' and w.site_state = 'cancelled')
     or (v_state = 'booked' and w.site_state = 'booked' and v_start = w.site_starts_at);
  -- It has the change, and only its email is owed.
  if v_same and exists (select 1 from public.website_change c where c.website_booking_id = p_id and c.delivered_at is null and c.gave_up_at is null and c.seq = w.site_seq and c.state = v_state and c.starts_at = v_start) then
    return;
  end if;
  -- One it was sent and never answered for says otherwise: it may have that one, so it is told again.
  if v_state = 'waiting' or w.site_state = 'none'
     or (v_same and not exists (select 1 from public.website_change c where c.website_booking_id = p_id and c.delivered_at is null and c.attempts > 0 and c.seq > w.site_seq)) then
    delete from public.website_change where website_booking_id = p_id and delivered_at is null and gave_up_at is null;
    return;
  end if;
  -- Said already, and not heard yet.
  if exists (select 1 from public.website_change c where c.website_booking_id = p_id and c.delivered_at is null and c.gave_up_at is null and c.state = v_state and c.starts_at = v_start) then
    return;
  end if;
  update public.website_booking set seq = seq + 1, seq_at = now(), updated_at = now() where id = p_id returning seq into w.seq;
  delete from public.website_change where website_booking_id = p_id and delivered_at is null and gave_up_at is null;
  insert into public.website_change (connection_id, website_booking_id, seq, state, starts_at, ends_at, not_before, tell)
  values (w.connection_id, p_id, w.seq, v_state, v_start, v_end, now() + interval '90 seconds', w.site_state <> 'cancelling' or v_state <> 'cancelled');
end;
$$;
revoke all on function public.website_booking_compare(uuid) from public, anon, authenticated;
grant execute on function public.website_booking_compare(uuid) to service_role;

create or replace function public.website_booking_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.state is not distinct from old.state and new.starts_at is not distinct from old.starts_at then return null; end if;
  select id into v_id from public.website_booking where booking_id = new.id;
  if v_id is not null then perform public.website_booking_compare(v_id); end if;
  return null;
end;
$$;
revoke all on function public.website_booking_changed() from public, anon, authenticated;
drop trigger if exists website_booking_changed on public.meeting_booking;
create trigger website_booking_changed
  after update of state, starts_at on public.meeting_booking
  for each row when (new.source = 'customer') execute function public.website_booking_changed();

-- What the website knows from here on (our answer to it, or a change it took): its new number. A change that is no news any more goes.
create or replace function public.website_booking_known(p_id uuid, p_state text, p_starts_at timestamptz, p_seq integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.website_booking%rowtype;
begin
  select * into w from public.website_booking where id = p_id for update;
  if not found then return null; end if;
  -- Heard late: it knows something newer already.
  if p_seq is not null and p_seq < w.site_seq then return w.seq; end if;
  if p_seq is null then
    -- Our answer to it is newer than anything sent before.
    delete from public.website_change where website_booking_id = p_id and delivered_at is null and attempts > 0;
    if w.site_state is distinct from p_state or w.site_starts_at is distinct from p_starts_at then
      w.seq := w.seq + 1;
      w.seq_at := now();
    end if;
  end if;
  update public.website_booking
    set site_state = p_state, site_starts_at = p_starts_at, seq = w.seq, seq_at = w.seq_at, site_seq = coalesce(p_seq, w.seq), site_seq_at = now(), updated_at = now()
    where id = p_id;
  perform public.website_booking_compare(p_id);
  select seq into w.seq from public.website_booking where id = p_id;
  return w.seq;
end;
$$;
revoke all on function public.website_booking_known(uuid, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.website_booking_known(uuid, text, timestamptz, integer) to service_role;

-- 4. One limit on a day ----------------------------------------------------------------

-- The jobs a day already has: live bookings, and times a website holds.
create or replace function public.customer_jobs_in_day(p_host uuid, p_workspace uuid, p_day_start timestamptz, p_day_end timestamptz, p_except_booking uuid, p_except_website uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select count(*) from public.meeting_booking b
    where b.host_user_id = p_host and b.workspace_id = p_workspace and b.source = 'customer'
      and b.id is distinct from p_except_booking
      and b.starts_at >= p_day_start and b.starts_at < p_day_end
      -- A request nobody answered in a day has lapsed (BOOKING_REQUEST_TTL_MS).
      and (b.state in ('booking', 'confirmed') or (b.state = 'requested' and b.created_at > now() - interval '24 hours'))
  )::integer + (
    select count(*) from public.host_time_claim c
    where c.host_user_id = p_host and c.workspace_id = p_workspace and c.kind = 'hold' and c.website_booking_id is not null
      and c.website_booking_id is distinct from p_except_website
      and c.expires_at > now()
      and c.starts_at >= p_day_start and c.starts_at < p_day_end
  )::integer
$$;
revoke all on function public.customer_jobs_in_day(uuid, uuid, timestamptz, timestamptz, uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_jobs_in_day(uuid, uuid, timestamptz, timestamptz, uuid, uuid) to service_role;

create or replace function public.lock_booking_day(p_host uuid, p_day_start timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  -- One booking at a time for this host and day: a second waits here, then counts the first.
  select pg_advisory_xact_lock(hashtextextended('book_day:' || p_host::text || ':' || extract(epoch from p_day_start)::text, 0))
$$;
revoke all on function public.lock_booking_day(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.lock_booking_day(uuid, timestamptz) to service_role;

create or replace function public.book_meeting_in_day(
  p_booking jsonb,
  p_hosts uuid[],
  p_claim_expires_at timestamptz,
  p_day_start timestamptz,
  p_day_end timestamptz,
  p_cap integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_host uuid := (p_booking->>'host_user_id')::uuid;
begin
  if v_host is null or p_cap is null or p_day_end <= p_day_start then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform public.lock_booking_day(v_host, p_day_start);
  if public.customer_jobs_in_day(v_host, (p_booking->>'workspace_id')::uuid, p_day_start, p_day_end, (p_booking->>'id')::uuid, null) >= p_cap then
    return jsonb_build_object('status', 'day_full');
  end if;
  return public.book_meeting(p_booking, p_hosts, p_claim_expires_at);
end;
$$;

create or replace function public.move_meeting_in_day(
  p_booking_id uuid,
  p_from_start timestamptz,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_customer_confirmed_at timestamptz,
  p_day_start timestamptz,
  p_day_end timestamptz,
  p_cap integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_host uuid;
  v_workspace uuid;
begin
  select host_user_id, workspace_id into v_host, v_workspace from public.meeting_booking where id = p_booking_id;
  if v_host is null or p_cap is null or p_day_end <= p_day_start then
    return jsonb_build_object('status', 'changed');
  end if;
  perform public.lock_booking_day(v_host, p_day_start);
  if public.customer_jobs_in_day(v_host, v_workspace, p_day_start, p_day_end, p_booking_id, null) >= p_cap then
    return jsonb_build_object('status', 'day_full');
  end if;
  return public.move_meeting_booking(p_booking_id, p_from_start, p_starts_at, p_ends_at, p_customer_confirmed_at);
end;
$$;

revoke execute on function public.book_meeting_in_day(jsonb, uuid[], timestamptz, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.book_meeting_in_day(jsonb, uuid[], timestamptz, timestamptz, timestamptz, integer) to service_role;
revoke execute on function public.move_meeting_in_day(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.move_meeting_in_day(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer) to service_role;

-- Hold a time for the website: ok (with until), taken, day_full, or booked when the reference already is one.
create or replace function public.website_hold(
  p_connection uuid,
  p_reference text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_until timestamptz,
  p_day_start timestamptz,
  p_day_end timestamptz,
  p_cap integer,
  p_practice boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.website_connection%rowtype;
  w public.website_booking%rowtype;
begin
  select * into c from public.website_connection where id = p_connection;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  perform public.lock_booking_day(c.owner_user_id, p_day_start);
  insert into public.website_booking (workspace_id, connection_id, reference, state, starts_at, ends_at, practice)
  values (c.workspace_id, c.id, p_reference, 'released', p_starts_at, p_ends_at, p_practice)
  on conflict (connection_id, reference) do nothing;
  select * into w from public.website_booking where connection_id = p_connection and reference = p_reference for update;
  if w.state in ('booked', 'clash') and w.site_state <> 'cancelled' then
    return jsonb_build_object('status', 'booked', 'id', w.id);
  end if;
  if w.state = 'held' and w.starts_at = p_starts_at and w.hold_until > now() then
    return jsonb_build_object('status', 'ok', 'id', w.id, 'until', w.hold_until);
  end if;

  delete from public.host_time_claim h
  where h.host_user_id = c.owner_user_id and h.expires_at is not null and h.expires_at <= now()
    and (h.kind = 'hold' or not exists (select 1 from public.meeting_booking b where b.id = h.booking_id and b.state in ('requested', 'booking', 'confirmed')));
  if p_cap is not null and public.customer_jobs_in_day(c.owner_user_id, c.workspace_id, p_day_start, p_day_end, null, w.id) >= p_cap then
    return jsonb_build_object('status', 'day_full', 'id', w.id);
  end if;
  begin
    delete from public.host_time_claim where website_booking_id = w.id;
    insert into public.host_time_claim (workspace_id, host_user_id, starts_at, ends_at, kind, claim_key, website_booking_id, expires_at)
    values (c.workspace_id, c.owner_user_id, p_starts_at, p_ends_at, 'hold', w.id, w.id, p_until);
  exception when exclusion_violation then
    -- The time it held before, if any, is still held.
    return jsonb_build_object('status', 'taken', 'id', w.id);
  end;
  update public.website_booking
    set state = 'held', booking_id = null, clash = null, site_state = 'none', starts_at = p_starts_at, ends_at = p_ends_at, hold_until = p_until, updated_at = now()
    where id = w.id;
  return jsonb_build_object('status', 'ok', 'id', w.id, 'until', p_until);
end;
$$;

-- Book for the website, its own hold given up in the same transaction. A reference that is a booking already is `exists`.
create or replace function public.website_book(
  p_connection uuid,
  p_reference text,
  p_booking jsonb,
  p_claim_expires_at timestamptz,
  p_day_start timestamptz,
  p_day_end timestamptz,
  p_cap integer,
  p_row jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.website_connection%rowtype;
  w public.website_booking%rowtype;
  v jsonb;
  v_starts timestamptz := (p_booking->>'starts_at')::timestamptz;
  v_ends timestamptz := (p_booking->>'ends_at')::timestamptz;
begin
  select * into c from public.website_connection where id = p_connection;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  perform public.lock_booking_day(c.owner_user_id, p_day_start);
  insert into public.website_booking (workspace_id, connection_id, reference, state, starts_at, ends_at, practice)
  values (c.workspace_id, c.id, p_reference, 'released', v_starts, v_ends, coalesce((p_row->>'practice')::boolean, false))
  on conflict (connection_id, reference) do nothing;
  select * into w from public.website_booking where connection_id = p_connection and reference = p_reference for update;
  -- One the website itself cancelled may be booked anew; one the owner called off is still theirs to hear of.
  if w.booking_id is not null and w.site_state <> 'cancelled' then
    return jsonb_build_object('status', 'exists', 'id', w.id, 'booking_id', w.booking_id);
  end if;
  if w.state = 'cancelled' and w.site_state <> 'cancelled' then
    return jsonb_build_object('status', 'exists', 'id', w.id, 'booking_id', null);
  end if;
  begin
    delete from public.host_time_claim where website_booking_id = w.id;
    v := case when p_cap is null
      then public.book_meeting(p_booking, array[(p_booking->>'host_user_id')::uuid], p_claim_expires_at)
      else public.book_meeting_in_day(p_booking, array[(p_booking->>'host_user_id')::uuid], p_claim_expires_at, p_day_start, p_day_end, p_cap) end;
    if v->>'status' <> 'booked' then
      raise exception using errcode = 'NI761';
    end if;
  exception when sqlstate 'NI761' then
    return v || jsonb_build_object('id', w.id); -- its hold is back as it was
  end;
  delete from public.website_change where website_booking_id = w.id and delivered_at is null and gave_up_at is null;
  update public.website_booking
    set state = 'booked', booking_id = (p_booking->>'id')::uuid, contact_id = nullif(p_booking->>'contact_id', '')::uuid,
        starts_at = v_starts, ends_at = v_ends, hold_until = null, clash = null,
        came_by = coalesce(p_row->>'came_by', came_by), alone = coalesce((p_row->>'alone')::boolean, false), copied = coalesce((p_row->>'copied')::boolean, false),
        detail = coalesce(p_row->'detail', detail),
        site_state = coalesce(p_row->>'site_state', 'none'), site_starts_at = nullif(p_row->>'site_starts_at', '')::timestamptz,
        updated_at = now()
    where id = w.id;
  return jsonb_build_object('status', 'booked', 'id', w.id, 'booking_id', p_booking->>'id');
end;
$$;

-- The owner takes two at one time: this booking has the hour with no claim of its own (the other's claim keeps it shut).
create or replace function public.website_take_both(p_id uuid, p_booking jsonb, p_starts_at timestamptz, p_ends_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.website_booking%rowtype;
begin
  select * into w from public.website_booking where id = p_id for update;
  if not found or w.clash is null then return jsonb_build_object('status', 'changed'); end if;
  if w.booking_id is not null then
    -- It had another hour, and its customer moved to this one.
    update public.meeting_booking set starts_at = p_starts_at, ends_at = p_ends_at, updated_at = now() where id = w.booking_id and state = 'confirmed';
    if not found then return jsonb_build_object('status', 'changed'); end if;
    delete from public.host_time_claim where booking_id = w.booking_id;
  else
    perform public.write_meeting_booking(p_booking, '{}'::uuid[], null);
  end if;
  update public.website_booking
    set state = 'booked', booking_id = coalesce(w.booking_id, (p_booking->>'id')::uuid), clash = null, starts_at = p_starts_at, ends_at = p_ends_at, updated_at = now()
    where id = p_id;
  perform public.website_booking_compare(p_id);
  return jsonb_build_object('status', 'booked');
end;
$$;
revoke all on function public.website_take_both(uuid, jsonb, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.website_take_both(uuid, jsonb, timestamptz, timestamptz) to service_role;

-- Let a held time go. Never a booking.
create or replace function public.website_release(p_connection uuid, p_reference text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.website_booking where connection_id = p_connection and reference = p_reference and state = 'held' for update;
  if v_id is null then return false; end if;
  delete from public.host_time_claim where website_booking_id = v_id;
  update public.website_booking set state = 'released', hold_until = null, updated_at = now() where id = v_id;
  return true;
end;
$$;

-- One more call of this kind, unless its window is full.
create or replace function public.website_request_allowed(p_connection uuid, p_kind text, p_cap integer, p_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls integer;
begin
  insert into public.website_request as r (connection_id, kind) values (p_connection, p_kind)
  on conflict (connection_id, kind) do update
    set calls = case when r.since <= now() - make_interval(secs => p_seconds) then 1 else r.calls + 1 end,
        since = case when r.since <= now() - make_interval(secs => p_seconds) then now() else r.since end
  returning calls into v_calls;
  return v_calls <= p_cap;
end;
$$;

revoke all on function public.website_hold(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer, boolean) from public, anon, authenticated;
grant execute on function public.website_hold(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer, boolean) to service_role;
revoke all on function public.website_book(uuid, text, jsonb, timestamptz, timestamptz, timestamptz, integer, jsonb) from public, anon, authenticated;
grant execute on function public.website_book(uuid, text, jsonb, timestamptz, timestamptz, timestamptz, integer, jsonb) to service_role;
revoke all on function public.website_release(uuid, text) from public, anon, authenticated;
grant execute on function public.website_release(uuid, text) to service_role;
revoke all on function public.website_request_allowed(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.website_request_allowed(uuid, text, integer, integer) to service_role;

-- 5. Who may touch the tables -------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['website_connection', 'website_booking', 'website_booking_event', 'website_owner_email', 'website_request', 'website_change'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

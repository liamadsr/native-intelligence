-- ============================================================
-- 756: Customers' calls (the agent answers a business's phone and books)
-- ============================================================
-- NUMBER: checked again on 2026-12-31: main ends at 763 and nobody else has
-- 756. It may be applied after 763: the two touch nothing in common, and no
-- migration after 754 in main changes what this one replaces. It must go
-- before 761 (the website's booking doors), which builds on it. Re-list before
-- merging, and renumber (the file, this line and
-- src/lib/customer-calls/__tests__/migration-756.pglite.test.ts) if taken.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it.
--
-- What it does:
--   1. customer_call: one row per call to a business's answering number: who
--      called, what was said (words only, there is no recording), what came
--      of it, the yes to the read-back, and the text the owner is owed.
--      Read by who sees its contact; a call with no contact yet by its owner.
--      The server alone writes it.
--   2. A contact folded into another, or moved, takes its calls along.
--   3. book_meeting_in_day: 581's book_meeting behind a limit on the jobs a
--      host takes in one day, counted under a lock, so two calls at once can't
--      both take a day's last place.
--   4. contact.source takes 'phone' (production's list, plus one).
--
-- The answering rules (hours aside) are workspace.settings.calls, not a table.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The table ----------------------------------------------------------------

create table if not exists public.customer_call (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  -- Whose calendar it books on, and who is told: the answering number's owner.
  user_id uuid not null references auth.users (id) on delete cascade,
  contact_id uuid references public.contact (id) on delete set null,
  booking_id uuid references public.meeting_booking (id) on delete set null,
  -- customer; test: the business's own people trying it; code: the phone company's call that reads out a code.
  kind text not null default 'customer' check (kind in ('customer', 'test', 'code')),
  -- The carrier's id of the call; null for a try in the browser.
  call_sid text unique,
  caller_phone text,
  -- The one-time token the call is handed to the voice with: its hash, cleared as it is used.
  token_hash text unique,
  session_id text,
  state text not null default 'ringing' check (state in ('ringing', 'live', 'ended')),
  outcome text check (outcome in ('booked', 'changed', 'left', 'question', 'message', 'sales', 'silent', 'hung_up', 'code')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  seconds integer not null default 0 check (seconds >= 0),
  -- [{ who: 'caller' | 'agent', text, ms }]
  turns jsonb not null default '[]'::jsonb,
  -- The job as it was understood, the read-back and the yes to it, and what happened to the booking since.
  details jsonb not null default '{}'::jsonb,
  summary text check (char_length(summary) <= 600),
  -- The text the owner gets, when it may go, and when it went.
  alert_text text check (char_length(alert_text) <= 1200),
  alert_due_at timestamptz,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customer_call_workspace_idx on public.customer_call (workspace_id, started_at desc);
create index if not exists customer_call_contact_idx on public.customer_call (contact_id, started_at desc) where contact_id is not null;
create index if not exists customer_call_booking_idx on public.customer_call (booking_id) where booking_id is not null;
create index if not exists customer_call_user_idx on public.customer_call (user_id);
create index if not exists customer_call_alert_idx on public.customer_call (alert_due_at) where alert_due_at is not null and alerted_at is null;

alter table public.customer_call enable row level security;
revoke all on table public.customer_call from public, anon, authenticated;
grant select on table public.customer_call to authenticated;
grant select, insert, update, delete on table public.customer_call to service_role;

-- The contact's own rule decides: the subquery runs as the reader.
drop policy if exists customer_call_select on public.customer_call;
create policy customer_call_select on public.customer_call
  for select to authenticated
  using (
    case
      when contact_id is null then user_id = (select auth.uid()) and public.is_workspace_member(workspace_id)
      else exists (select 1 from public.contact c where c.id = customer_call.contact_id)
    end
  );

comment on table public.customer_call is
  'A call to a business''s answering number (756): the words, what came of it and the text owed to the owner. No audio is kept. Written by the server.';

-- 2. A merged or moved contact takes its calls ----------------------------------

create or replace function public.customer_call_follow_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.merged_into_contact_id is not null
     and new.merged_into_contact_id is distinct from old.merged_into_contact_id then
    update public.customer_call set contact_id = new.merged_into_contact_id, updated_at = now() where contact_id = new.id;
  elsif new.workspace_id is distinct from old.workspace_id then
    update public.customer_call set workspace_id = new.workspace_id, updated_at = now() where contact_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.customer_call_follow_contact() from public, anon, authenticated;

drop trigger if exists customer_call_follow_contact on public.contact;
create trigger customer_call_follow_contact
  after update of merged_into_contact_id, workspace_id on public.contact
  for each row execute function public.customer_call_follow_contact();

-- 3. A booking inside a day's limit ---------------------------------------------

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
  v_taken integer;
begin
  if v_host is null or p_cap is null or p_day_end <= p_day_start then
    return jsonb_build_object('status', 'invalid');
  end if;
  -- One booking at a time for this host and day: a second waits here, then counts the first.
  perform pg_advisory_xact_lock(hashtextextended('book_day:' || v_host::text || ':' || extract(epoch from p_day_start)::text, 0));

  select count(*) into v_taken
  from public.meeting_booking b
  where b.host_user_id = v_host
    and b.workspace_id = (p_booking->>'workspace_id')::uuid
    and b.source = 'customer'
    and b.id <> (p_booking->>'id')::uuid
    and b.starts_at >= p_day_start and b.starts_at < p_day_end
    -- A request nobody answered in a day has lapsed (BOOKING_REQUEST_TTL_MS).
    and (b.state in ('booking', 'confirmed') or (b.state = 'requested' and b.created_at > now() - interval '24 hours'));
  if v_taken >= p_cap then
    return jsonb_build_object('status', 'day_full');
  end if;
  return public.book_meeting(p_booking, p_hosts, p_claim_expires_at);
end;
$$;

comment on function public.book_meeting_in_day(jsonb, uuid[], timestamptz, timestamptz, timestamptz, integer) is
  'book_meeting (581) behind a limit on the host''s customer jobs in one day (756), counted under a lock. Adds the status day_full. Service role only.';

revoke execute on function public.book_meeting_in_day(jsonb, uuid[], timestamptz, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.book_meeting_in_day(jsonb, uuid[], timestamptz, timestamptz, timestamptz, integer) to service_role;

-- The same limit for a booking moved onto a day.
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
  v_taken integer;
begin
  select host_user_id, workspace_id into v_host, v_workspace from public.meeting_booking where id = p_booking_id;
  if v_host is null or p_cap is null or p_day_end <= p_day_start then
    return jsonb_build_object('status', 'changed');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('book_day:' || v_host::text || ':' || extract(epoch from p_day_start)::text, 0));
  select count(*) into v_taken
  from public.meeting_booking b
  where b.host_user_id = v_host
    and b.workspace_id = v_workspace
    and b.source = 'customer'
    and b.id <> p_booking_id
    and b.starts_at >= p_day_start and b.starts_at < p_day_end
    and (b.state in ('booking', 'confirmed') or (b.state = 'requested' and b.created_at > now() - interval '24 hours'));
  if v_taken >= p_cap then
    return jsonb_build_object('status', 'day_full');
  end if;
  return public.move_meeting_booking(p_booking_id, p_from_start, p_starts_at, p_ends_at, p_customer_confirmed_at);
end;
$$;

comment on function public.move_meeting_in_day(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer) is
  'move_meeting_booking (581) behind the same limit on a day as book_meeting_in_day (756). Service role only.';

revoke execute on function public.move_meeting_in_day(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.move_meeting_in_day(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, integer) to service_role;

-- 4. Contacts made by a call -----------------------------------------------------

alter table public.contact drop constraint if exists contact_source_check;
alter table public.contact
  add constraint contact_source_check check (source in ('manual', 'email_sync', 'calendar_sync', 'capture_participant', 'csv_import', 'member', 'hubspot_sync', 'prospecting', 'web_form', 'sms', 'import', 'phone')) not valid;
alter table public.contact validate constraint contact_source_check;

notify pgrst, 'reload schema';

commit;

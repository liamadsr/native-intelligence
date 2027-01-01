-- ============================================================
-- 766: Website chat: customers write on a business's own website
-- ============================================================
-- NUMBER: 766 is the first free number when this was written: main's newest
-- are 754 and 763, and 750, 755 to 762, 764 and 765 belong to open pull
-- requests. Re-list main's migrations before merging, and renumber (the file,
-- this line and src/lib/site-chat/__tests__/migration-766.pglite.test.ts) if
-- it is taken. If another migration that changes _wsmerge_generic_restamp,
-- notification_type_check or the lead checks lands first, carry its changes
-- over here: this file restates all of them.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded. Needs 743, 748 and 763.
--
-- PROD ORDER: apply this BEFORE rolling out the code that reads it. The code
-- before it reads none of this, so applying it early is harmless.
--
-- What it does:
--   1. site_chat: the chat on a business's website, one per workspace: its
--      public key, the addresses it works on, who answers first, its hours,
--      its look, who is told. Off until an owner puts it on.
--   2. site_chat_page: what each page of the website says, which is what the
--      agent may answer from.
--   3. site_chat_thread: one visitor's conversation. site_chat_message: what
--      was said in it, and by whom (visitor, agent, person).
--   4. site_chat_block: a visitor kept out for 30 days.
--   5. site_chat_hit: counts for the limits, one row per key and window.
--   6. Functions that have to be one step: taking a conversation (first to
--      answer has it), and counting against a limit.
--   7. 'chat' as a way a lead came in, 'web' as a way a booking and a front
--      desk conversation came in, two notification types, and a private
--      bucket for photos.
--   8. A merged contact's conversations follow it; the workspace merge learns
--      about the one-per-workspace row.
-- Service role only, all of it: a member reads a conversation through the app,
-- which checks they are on the chat's list (src/lib/site-chat/people.ts).

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The chat on a website ----------------------------------------------------------

create table if not exists public.site_chat (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspace (id) on delete cascade,
  -- Public: it is in the website's own code. It opens nothing but this chat, from these addresses.
  key text not null unique check (key ~ '^[A-Za-z0-9_-]{24}$'),
  origins text[] not null default '{}' check (cardinality(origins) <= 10),
  -- 'setup': only its owner sees it. 'on': it is on the website. 'off': taken off.
  state text not null default 'setup' check (state in ('setup', 'on', 'off')),
  answers text not null default 'agent' check (answers in ('agent', 'people_first', 'people')),
  ask_contact text not null default 'needed' check (ask_contact in ('needed', 'always')),
  offer_times boolean not null default true,
  -- What always waits for a person, in the owner's words.
  waits text[] not null default '{}' check (cardinality(waits) <= 20),
  -- {days: [1,2,...], start: "08:00", end: "18:00"}, in time_zone.
  hours jsonb not null default '{"days":[1,2,3,4,5,6],"start":"08:00","end":"18:00"}'::jsonb check (jsonb_typeof(hours) = 'object'),
  time_zone text not null default 'America/New_York' check (char_length(time_zone) <= 60),
  -- {name, label, color, greeting, suggestions, privacyUrl}
  look jsonb not null default '{}'::jsonb check (jsonb_typeof(look) = 'object'),
  -- Who is told and may read: auth users of this workspace.
  tell uuid[] not null default '{}' check (cardinality(tell) <= 50),
  agent_daily_cap integer not null default 300 check (agent_daily_cap between 1 and 5000),
  keep_days integer not null default 90 check (keep_days between 30 and 365),
  pages_read_at timestamptz,
  -- Another company's chat seen on the website ("Tidio"), which comes off in the same change.
  other_chat text check (char_length(other_chat) <= 40),
  put_on_at timestamptz,
  -- When the website last asked for its button; when it was first missing, and when its owner was told.
  seen_at timestamptz,
  gone_at timestamptz,
  told_gone_at timestamptz,
  -- Whose bookings, mail and allowance it uses. Their account gone, the next read gives it to who runs the workspace: the customers' conversations stay.
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists site_chat_created_by_idx on public.site_chat (created_by);

-- 2. What the website says ----------------------------------------------------------

create table if not exists public.site_chat_page (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  site_id uuid not null references public.site_chat (id) on delete cascade,
  url text not null check (url ~ '^https?://' and char_length(url) <= 500),
  title text not null check (char_length(title) between 1 and 160),
  body text not null check (char_length(body) <= 20000),
  read_at timestamptz not null default now(),
  unique (site_id, url)
);
create index if not exists site_chat_page_workspace_idx on public.site_chat_page (workspace_id);

-- 3. Conversations ------------------------------------------------------------------

create table if not exists public.site_chat_thread (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  site_id uuid not null references public.site_chat (id) on delete cascade,
  -- SHA-256 of the random id the visitor's browser keeps. The id itself is never stored.
  visitor_hash text not null check (visitor_hash ~ '^[0-9a-f]{64}$'),
  -- SHA-256 of the connection, salted: for limits and blocking, never shown.
  connection_hash text check (connection_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'agent' check (state in ('agent', 'waiting', 'person', 'finished')),
  -- The owner trying it before it is on the website: never in the list, never in Leads.
  trial boolean not null default false,
  page_url text check (char_length(page_url) <= 500),
  page_title text check (char_length(page_title) <= 160),
  visitor_name text check (char_length(visitor_name) <= 120),
  visitor_email text check (char_length(visitor_email) <= 320),
  visitor_phone text check (char_length(visitor_phone) <= 40),
  is_returning boolean not null default false,
  contact_id uuid references public.contact (id) on delete set null,
  -- Who answers: one person, the first to.
  person_id uuid references auth.users (id) on delete set null,
  person_since timestamptz,
  -- What waits for a person: {question, note, options: [{label, text}]}. Written by a model, shown as words only.
  need jsonb check (need is null or jsonb_typeof(need) = 'object'),
  need_since timestamptz,
  reminded_at timestamptz,
  emailed_at timestamptz,
  summary text check (char_length(summary) <= 200),
  last_text text check (char_length(last_text) <= 200),
  last_at timestamptz not null default now(),
  visitor_seen_at timestamptz not null default now(),
  visitor_left_at timestamptz,
  visitor_typing_at timestamptz,
  person_typing_at timestamptz,
  person_seen_at timestamptz,
  -- One answer is written at a time.
  answering_at timestamptz,
  -- The mail conversation an answer went out on, so what comes back lands here.
  mail_user_id uuid references auth.users (id) on delete set null,
  mail_thread_id text,
  booking_id uuid references public.meeting_booking (id) on delete set null,
  finished_at timestamptz,
  finished_why text check (finished_why in ('person', 'agent', 'quiet', 'abuse', 'blocked', 'not_customer')),
  created_at timestamptz not null default now()
);
create index if not exists site_chat_thread_list_idx on public.site_chat_thread (workspace_id, state, last_at desc);
-- One conversation for each browser, whatever it sends at once.
create unique index if not exists site_chat_thread_visitor_idx on public.site_chat_thread (site_id, visitor_hash, trial);
create index if not exists site_chat_thread_contact_idx on public.site_chat_thread (contact_id) where contact_id is not null;
create index if not exists site_chat_thread_person_idx on public.site_chat_thread (person_id) where person_id is not null;
create index if not exists site_chat_thread_mail_user_idx on public.site_chat_thread (mail_user_id) where mail_user_id is not null;
create index if not exists site_chat_thread_mail_idx on public.site_chat_thread (workspace_id, mail_thread_id) where mail_thread_id is not null;
create index if not exists site_chat_thread_booking_idx on public.site_chat_thread (booking_id) where booking_id is not null;
create index if not exists site_chat_thread_waiting_idx on public.site_chat_thread (need_since) where state = 'waiting';

create table if not exists public.site_chat_message (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  thread_id uuid not null references public.site_chat_thread (id) on delete cascade,
  -- 'note': a line of ours ("You joined at 10:47"), never a message.
  author text not null check (author in ('visitor', 'agent', 'person', 'note')),
  person_id uuid references auth.users (id) on delete set null,
  body text not null default '' check (char_length(body) <= 4000),
  -- [{path, width, height}], in the bucket below.
  photos jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 4),
  -- {source: {title, url}, form: 'contact', times: [{start, label}], note: 'joined'}
  extra jsonb not null default '{}'::jsonb check (jsonb_typeof(extra) = 'object'),
  -- 'email': it went, or came, by email.
  via text not null default 'chat' check (via in ('chat', 'email')),
  failed boolean not null default false,
  -- The sender's own id for it: the same message twice is one row.
  client_id text check (char_length(client_id) <= 200),
  created_at timestamptz not null default now(),
  unique (thread_id, client_id)
);
create index if not exists site_chat_message_thread_idx on public.site_chat_message (thread_id, id);
create index if not exists site_chat_message_workspace_idx on public.site_chat_message (workspace_id, created_at desc);
create index if not exists site_chat_message_person_idx on public.site_chat_message (person_id) where person_id is not null;

-- 4. Kept out -----------------------------------------------------------------------

create table if not exists public.site_chat_block (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  site_id uuid not null references public.site_chat (id) on delete cascade,
  visitor_hash text not null,
  connection_hash text,
  blocked_by uuid references auth.users (id) on delete set null,
  until timestamptz not null default now() + interval '30 days',
  created_at timestamptz not null default now()
);
create index if not exists site_chat_block_site_idx on public.site_chat_block (site_id, until);
create index if not exists site_chat_block_workspace_idx on public.site_chat_block (workspace_id);
create index if not exists site_chat_block_by_idx on public.site_chat_block (blocked_by) where blocked_by is not null;

-- 5. Limits -------------------------------------------------------------------------

create table if not exists public.site_chat_hit (
  bucket text not null check (char_length(bucket) <= 200),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);
create index if not exists site_chat_hit_window_idx on public.site_chat_hit (window_start);

alter table public.site_chat enable row level security;
alter table public.site_chat_page enable row level security;
alter table public.site_chat_thread enable row level security;
alter table public.site_chat_message enable row level security;
alter table public.site_chat_block enable row level security;
alter table public.site_chat_hit enable row level security;
revoke all on table public.site_chat, public.site_chat_page, public.site_chat_thread, public.site_chat_message, public.site_chat_block, public.site_chat_hit from public, anon, authenticated;
grant select, insert, update, delete on table public.site_chat, public.site_chat_page, public.site_chat_thread, public.site_chat_message, public.site_chat_block, public.site_chat_hit to service_role;

-- 6. One step each ------------------------------------------------------------------

-- One more against a limit. True while it is within it. Two at once are both counted.
create or replace function public.site_chat_take(p_bucket text, p_window_seconds integer, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
begin
  insert into public.site_chat_hit as h (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = h.hits + 1
  returning hits into n;
  return n <= p_limit;
end;
$$;

-- Who has the conversation: the first person to answer. Returns whoever has it now.
create or replace function public.site_chat_claim(p_workspace_id uuid, p_thread_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  holder uuid;
begin
  update public.site_chat_thread
     set person_id = p_user_id, person_since = now(), state = 'person', answering_at = null,
         finished_at = null, finished_why = null
   where id = p_thread_id and workspace_id = p_workspace_id and (person_id is null or state <> 'person');
  select person_id into holder from public.site_chat_thread where id = p_thread_id and workspace_id = p_workspace_id;
  return holder;
end;
$$;

revoke all on function public.site_chat_take(text, integer, integer) from public, anon, authenticated;
revoke all on function public.site_chat_claim(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.site_chat_take(text, integer, integer) to service_role;
grant execute on function public.site_chat_claim(uuid, uuid, uuid) to service_role;

-- 7. A new way in -------------------------------------------------------------------

alter table public.lead drop constraint if exists lead_source_check;
alter table public.lead add constraint lead_source_check
  check (source in ('phone', 'email', 'form', 'booking', 'text', 'manual', 'chat'));
alter table public.lead drop constraint if exists lead_later_sources_check;
alter table public.lead add constraint lead_later_sources_check
  check (later_sources <@ array['phone', 'email', 'form', 'booking', 'text', 'manual', 'chat']::text[] and cardinality(later_sources) <= 7);
alter table public.lead drop constraint if exists lead_last_source_check;
alter table public.lead add constraint lead_last_source_check
  check (last_source in ('phone', 'email', 'form', 'booking', 'text', 'manual', 'chat'));

alter table public.meeting_booking drop constraint if exists meeting_booking_channel_check;
alter table public.meeting_booking
  add constraint meeting_booking_channel_check check (channel is null or channel in ('sms', 'link', 'phone', 'owner', 'web'));

-- The front desk's channels (474's list, with 'web'). A website's conversation is kept
-- above, where everyone on the list can read it; this only lets the front desk name it.
alter table public.chat_conversations drop constraint if exists chat_conversations_outside_channel_check;
alter table public.chat_conversations
  add constraint chat_conversations_outside_channel_check
  check (
    outside_channel is null
    or (
      is_home is null
      and (
        outside_channel = 'slack'
        or (outside_channel = 'team_chat' and agent_guest_id is null)
        or (outside_channel in ('sms', 'dial8', 'web') and agent_guest_id is not null)
      )
    )
  );

alter table public.notification drop constraint if exists notification_type_check;
alter table public.notification add constraint notification_type_check check (type = any (array[
  'action_assigned', 'action_unassigned', 'action_status_changed', 'capture_shared', 'comment_added',
  'comment_reply', 'decision_confirmed', 'cycle_started', 'project_status_changed', 'meeting_starting_soon',
  'contact_followup_due', 'flow_run_output', 'reminder', 'work_needs_you', 'work_failed', 'agent_digest',
  'workspace_merged', 'agent_check_in', 'agent_look_ahead', 'agent_message', 'team_chat_message',
  'meeting_waiting', 'email_send_failed', 'mentioned', 'record_shared',
  'github_review_requested', 'github_pr_comment', 'github_checks_failed',
  'lead_new', 'lead_waiting',
  'site_chat_waiting', 'site_chat_reminder'
])) not valid;
alter table public.notification validate constraint notification_type_check;

alter table public.notification drop constraint if exists notification_target_type_check;
alter table public.notification add constraint notification_target_type_check check (target_type in (
  'action', 'capture', 'document', 'project', 'contact', 'company',
  'cycle', 'comment', 'decision', 'share', 'flow_run', 'flow', 'agent_run',
  'initiative',
  'work_item', 'email_draft', 'sequence',
  'team_chat_message', 'team_chat_channel',
  'canvas', 'spreadsheet',
  'github_pr',
  'attachment',
  'data_row',
  'site_chat_thread'
)) not valid;
alter table public.notification validate constraint notification_target_type_check;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-chat-photos', 'site-chat-photos', false, 10485760, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 8. Merges -------------------------------------------------------------------------

-- A merged contact's conversations go to the one that stays.
create or replace function public.site_chat_follow_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.site_chat_thread set contact_id = new.merged_into_contact_id where contact_id = new.id;
  return null;
end;
$$;
revoke all on function public.site_chat_follow_contact() from public, anon, authenticated;
drop trigger if exists site_chat_follow_contact on public.contact;
create trigger site_chat_follow_contact
  after update of merged_into_contact_id on public.contact
  for each row
  when (new.merged_into_contact_id is not null and new.merged_into_contact_id is distinct from old.merged_into_contact_id)
  execute function public.site_chat_follow_contact();

-- The workspace merge (763's function, the website chat added).
CREATE OR REPLACE FUNCTION public._wsmerge_generic_restamp(p_source uuid, p_dest uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; n int; v_out jsonb := '{}'::jsonb;
BEGIN
  -- Joining (645): the source's link, listed domains and switches end with
  -- it. They are never handed to the destination, which keeps its own.
  DELETE FROM public.workspace_join_link WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_domain WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_settings WHERE workspace_id = p_source;
  -- Leads (748): when the source was last used is its own; the destination
  -- keeps its row.
  DELETE FROM public.lead_workspace WHERE workspace_id = p_source;
  -- Website (763): one kept website per workspace. The destination's stays when
  -- it has one; the source's forms and their links move over either way.
  DELETE FROM public.website_keep k WHERE k.workspace_id = p_source
     AND EXISTS (SELECT 1 FROM public.website_keep d WHERE d.workspace_id = p_dest);
  -- Website chat (766): one per workspace. The destination's stays when it has
  -- one, and the source's conversations move under it: nobody's chat is lost.
  UPDATE public.site_chat_thread t SET site_id = d.id
    FROM public.site_chat s, public.site_chat d
   WHERE s.workspace_id = p_source AND d.workspace_id = p_dest AND t.site_id = s.id;
  DELETE FROM public.site_chat s WHERE s.workspace_id = p_source
     AND EXISTS (SELECT 1 FROM public.site_chat d WHERE d.workspace_id = p_dest);
  -- Deals first (473): pipelines and stages fold by name, so a deal is never
  -- re-stamped while its stage is still the other workspace's.
  v_out := v_out || public._wsmerge_deals(p_source, p_dest);
  -- One per person or per workspace (707): vocabulary, a day's auto-archive,
  -- a private thread, booking pages. Settled here, or the loop stops on them.
  v_out := v_out || public._wsmerge_one_per_owner(p_source, p_dest);
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id'
      AND c.table_name NOT IN ('workspace', 'workspace_move_log', 'workspace_merge', 'cloud_browser')
    ORDER BY c.table_name
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.%I SET workspace_id = $1 WHERE workspace_id = $2', r.table_name) USING p_dest, p_source;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'merge cannot re-stamp %: a uniqueness this merge does not resolve (%)', r.table_name, SQLERRM
        USING ERRCODE = 'P0008';
    END;
    IF n > 0 THEN
      v_out := v_out || jsonb_build_object(r.table_name, n);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;

notify pgrst, 'reload schema';

commit;

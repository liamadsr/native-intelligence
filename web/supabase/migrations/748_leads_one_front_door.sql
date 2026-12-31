-- ============================================================
-- 748: One front door into Leads (forms, bookings and texts join calls and mail)
-- ============================================================
-- NUMBER: 748 is the first free number after main's newest (747) when this
-- was written; 744, 745 and 746 belong to open pull requests. Re-list main's
-- migrations before merging, and renumber (the file, this line and
-- src/lib/leads/__tests__/migration-748.pglite.test.ts) if main took it.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded. Needs 743.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it. Leads
-- and every form (data_form.brings_work) read these columns.
--
-- What it does:
--   1. lead: the other ways the same person got in touch; when a booked person
--      is expected and for what; where a reply goes when there is no mail
--      thread (the address typed in the form, or their texts); the quote they
--      sent; who they may already be; the text to the owner; a reply being
--      written, and one that didn't reach them. Leads from
--      before are marked as texted, so applying this texts nobody.
--   2. lead_workspace: per workspace, when an answered text last counted as
--      use, and when the "you've been away" text went. Service role only.
--   3. data_form.brings_work: a submission of this form is a new lead.
--   4. A merged contact's lead takes the new columns along (743's trigger).

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The lead -------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lead' and column_name = 'texted_at') then
    alter table public.lead add column texted_at timestamptz;
    update public.lead set texted_at = now();
  end if;
end $$;

alter table public.lead
  -- The ways in after the first (source), in order: "Website form, then text".
  add column if not exists later_sources text[] not null default '{}',
  -- A finished booking: when they are expected, and what for.
  add column if not exists booked_for timestamptz,
  add column if not exists booked_what text,
  -- Typed in a form or named in the site's mail: where the reply goes. Never
  -- put on a contact that was already there (nobody has proven it is theirs).
  add column if not exists reach_email text,
  add column if not exists reach_phone text,
  add column if not exists reply_subject text,
  -- They text the business's number: the reply goes there.
  add column if not exists guest_id uuid references public.agent_guest (id) on delete set null,
  add column if not exists quote_id uuid references public.customer_quote (id) on delete set null,
  -- The yes by text that would send the reply.
  add column if not exists approval_id uuid references public.tool_approval (id) on delete set null,
  -- Someone already in the contacts with this name: the person says whether it is them.
  add column if not exists maybe_same_as uuid references public.contact (id) on delete set null,
  -- A reply is being written since, and when the person last pressed Stop.
  add column if not exists writing_at timestamptz,
  add column if not exists writing_stopped_at timestamptz,
  -- Why the last reply provably didn't reach them (lib/leads/failure.ts).
  add column if not exists reply_failed text,
  -- The last text sent, kept until they write again: a carrier can say minutes
  -- later that it never arrived, and then its words and its clock come back.
  add column if not exists sent_sid text,
  add column if not exists sent_text text,
  add column if not exists sent_waiting_since timestamptz,
  -- The person chose another number for this reply: a text or a call, never a mail.
  add column if not exists by_phone boolean not null default false,
  -- The way they used last (later_sources holds each way once), and when the booking came in.
  add column if not exists last_source text,
  add column if not exists booked_at timestamptz;

alter table public.lead drop constraint if exists lead_later_sources_check;
alter table public.lead add constraint lead_later_sources_check
  check (later_sources <@ array['phone', 'email', 'form', 'booking', 'text', 'manual']::text[] and cardinality(later_sources) <= 6);
alter table public.lead drop constraint if exists lead_front_door_lengths;
alter table public.lead add constraint lead_front_door_lengths
  check (char_length(booked_what) <= 200 and char_length(reach_email) <= 320 and char_length(reach_phone) <= 40 and char_length(reply_subject) <= 200);

alter table public.lead drop constraint if exists lead_last_source_check;
alter table public.lead add constraint lead_last_source_check
  check (last_source in ('phone', 'email', 'form', 'booking', 'text', 'manual'));
alter table public.lead drop constraint if exists lead_reply_failed_check;
alter table public.lead add constraint lead_reply_failed_check
  check (reply_failed in ('landline', 'unreachable', 'opted_out', 'no_number', 'daily_cap', 'refused'));

create index if not exists lead_sent_sid_idx on public.lead (sent_sid) where sent_sid is not null;
create index if not exists lead_guest_idx on public.lead (guest_id) where guest_id is not null;
create index if not exists lead_quote_idx on public.lead (quote_id) where quote_id is not null;
create index if not exists lead_approval_idx on public.lead (approval_id) where approval_id is not null;
create index if not exists lead_maybe_same_idx on public.lead (maybe_same_as) where maybe_same_as is not null;
create index if not exists lead_untold_idx on public.lead (last_contact_at) where texted_at is null or notified_at is null;

-- 2. The workspace's own ----------------------------------------------------------

create table if not exists public.lead_workspace (
  workspace_id uuid primary key references public.workspace (id) on delete cascade,
  last_used_at timestamptz,
  away_told_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.lead_workspace enable row level security;
revoke all on table public.lead_workspace from public, anon, authenticated;
grant select, insert, update, delete on table public.lead_workspace to service_role;
comment on table public.lead_workspace is
  'Leads, per workspace (748): when an approval answered by text last counted as use, and when the one "you have been away" text went. Service role only.';

-- The workspace merge (707's function, one DELETE added): one row per workspace,
-- so the source's goes before the generic re-stamp would collide on it.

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

REVOKE EXECUTE ON FUNCTION public._wsmerge_generic_restamp(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Whether the assistant's answer to this guest's latest text waits for the
-- owner's yes: decided when the text arrives, so an answer finished after the
-- lead was settled another way is never sent by itself.
alter table public.agent_guest add column if not exists answers_held boolean not null default false;
comment on column public.agent_guest.answers_held is
  'Leads (748): the answer to their latest text goes out only on the owner''s yes.';

-- 3. Forms ------------------------------------------------------------------------

alter table public.data_form add column if not exists brings_work boolean not null default false;
comment on column public.data_form.brings_work is
  'A submission is someone asking for work (748): it goes on Leads.';

-- 4. A merged or moved contact takes its lead (743's function, with the new columns) ---

create or replace function public.lead_follow_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  gone public.lead%rowtype;
begin
  if new.merged_into_contact_id is not null
     and new.merged_into_contact_id is distinct from old.merged_into_contact_id then
    delete from public.lead where contact_id = new.id returning * into gone;
    if found then
      insert into public.lead as l (
        id, workspace_id, contact_id, user_id, source, request, turn, waiting_since, opened_at, last_contact_at,
        answered_at, can_text, can_text_note, notified_at, nudged_at, reply_text, provider, account_id,
        provider_thread_id, last_message_id, send_ref, created_at,
        later_sources, booked_for, booked_what, reach_email, reach_phone, reply_subject, guest_id, quote_id,
        approval_id, texted_at, reply_failed, sent_sid, sent_text, sent_waiting_since,
        writing_at, writing_stopped_at, by_phone, last_source, booked_at)
      select gone.id, c.workspace_id, c.id, gone.user_id, gone.source, gone.request, gone.turn, gone.waiting_since,
             gone.opened_at, gone.last_contact_at, gone.answered_at, gone.can_text, gone.can_text_note,
             gone.notified_at, gone.nudged_at, gone.reply_text, gone.provider, gone.account_id,
             gone.provider_thread_id, gone.last_message_id, gone.send_ref, gone.created_at,
             gone.later_sources, gone.booked_for, gone.booked_what, gone.reach_email, gone.reach_phone,
             gone.reply_subject, gone.guest_id, gone.quote_id, gone.approval_id, gone.texted_at,
             gone.reply_failed, gone.sent_sid, gone.sent_text, gone.sent_waiting_since,
             gone.writing_at, gone.writing_stopped_at, gone.by_phone, gone.last_source, gone.booked_at
        from public.contact c
       where c.id = new.merged_into_contact_id
      on conflict (contact_id) do update set
        turn = case when l.turn = 'yours' or excluded.turn = 'yours' then 'yours' else 'theirs' end,
        -- least() skips a null: the earliest wait there is.
        waiting_since = least(l.waiting_since, excluded.waiting_since),
        -- The first way in is the earlier one's; every other way comes after it, once.
        source = case when excluded.opened_at < l.opened_at then excluded.source else l.source end,
        later_sources = (
          select coalesce(array_agg(s.way order by s.at), '{}')
            from (
              select w.way, min(w.at) as at
                from unnest(
                  case when excluded.opened_at < l.opened_at
                    then excluded.later_sources || l.source || l.later_sources
                    else l.later_sources || excluded.source || excluded.later_sources end
                ) with ordinality as w (way, at)
               where w.way <> (case when excluded.opened_at < l.opened_at then excluded.source else l.source end)
               group by w.way
            ) s),
        opened_at = least(l.opened_at, excluded.opened_at),
        last_contact_at = greatest(l.last_contact_at, excluded.last_contact_at),
        request = coalesce(l.request, excluded.request),
        can_text = coalesce(l.can_text, excluded.can_text),
        can_text_note = coalesce(l.can_text_note, excluded.can_text_note),
        reply_text = coalesce(l.reply_text, excluded.reply_text),
        -- What happened to a reply goes with the reply that is kept.
        -- (a mail's words are its draft, not reply_text).
        reply_failed = case when l.reply_text is null and l.provider_thread_id is null then excluded.reply_failed else l.reply_failed end,
        by_phone = case when l.reply_text is null and l.provider_thread_id is null then excluded.by_phone else l.by_phone end,
        -- A Stop on either is a Stop: an answer still being written is dropped.
        writing_at = greatest(l.writing_at, excluded.writing_at),
        writing_stopped_at = greatest(l.writing_stopped_at, excluded.writing_stopped_at),
        last_source = case when excluded.last_contact_at > l.last_contact_at then excluded.last_source else l.last_source end,
        booked_at = case when l.booked_for is null then excluded.booked_at else l.booked_at end,
        sent_text = case when l.sent_sid is null then excluded.sent_text else l.sent_text end,
        sent_waiting_since = case when l.sent_sid is null then excluded.sent_waiting_since else l.sent_waiting_since end,
        sent_sid = coalesce(l.sent_sid, excluded.sent_sid),
        answered_at = greatest(l.answered_at, excluded.answered_at),
        booked_for = coalesce(l.booked_for, excluded.booked_for),
        booked_what = coalesce(l.booked_what, excluded.booked_what),
        reach_email = coalesce(l.reach_email, excluded.reach_email),
        reach_phone = coalesce(l.reach_phone, excluded.reach_phone),
        reply_subject = coalesce(l.reply_subject, excluded.reply_subject),
        guest_id = coalesce(l.guest_id, excluded.guest_id),
        quote_id = coalesce(l.quote_id, excluded.quote_id),
        -- Told about once is told.
        notified_at = coalesce(l.notified_at, excluded.notified_at),
        texted_at = coalesce(l.texted_at, excluded.texted_at),
        approval_id = coalesce(l.approval_id, excluded.approval_id),
        maybe_same_as = case when l.maybe_same_as = new.id then null else l.maybe_same_as end,
        -- Someone waiting for a mail's answer keeps their thread, and whose mailbox it is in.
        user_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.user_id else l.user_id end,
        provider = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.provider else l.provider end,
        account_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.account_id else l.account_id end,
        last_message_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.last_message_id else l.last_message_id end,
        send_ref = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.send_ref else l.send_ref end,
        provider_thread_id = case when l.provider_thread_id is null and excluded.turn = 'yours' then excluded.provider_thread_id else l.provider_thread_id end,
        updated_at = now();
    end if;
    -- "Is this the same person?" about a contact that is gone is answered.
    update public.lead set maybe_same_as = null where maybe_same_as = new.id;
  elsif new.workspace_id is distinct from old.workspace_id then
    update public.lead set workspace_id = new.workspace_id, updated_at = now() where contact_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.lead_follow_contact() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;

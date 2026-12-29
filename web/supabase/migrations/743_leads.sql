-- ============================================================
-- 743: Leads (the Leads page: everyone who got in touch, by whose turn it is)
-- ============================================================
-- NUMBER: 743 is the first free number after main's newest (742) when this
-- was written. Re-list main's migrations before merging, and renumber (the
-- file, this line and src/lib/leads/__tests__/migration-743.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it. The
-- Leads page, its count in the sidebar and the lead part of a contact's page
-- read this table.
--
-- What it does:
--   1. lead: one row per person who got in touch, on their contact. It holds
--      whose turn it is to answer, since when the person waits, a one-line
--      summary of what they asked for (never the mail itself), and the reply
--      drafted for a caller. Won and Lost are NOT here: a lead is closed by
--      its deal's stage. Who may read a lead is who may see its contact; the
--      server alone writes it (the routes check the person first).
--   2. A contact folded into another takes its lead along: the clock keeps
--      its earliest time. A contact moved to another workspace takes its lead.
--   3. notification types lead_new and lead_waiting (695's list, plus two).
--   0. (first, outside the transaction) 'lead' in view_entity_type, so a view
--      of the Leads page can be saved.

-- 0. Saved views on the Leads page. Before the transaction, as 717 does: a new
-- enum value can't be used in the transaction that adds it.
alter type public.view_entity_type add value if not exists 'lead';

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The table ----------------------------------------------------------------

create table if not exists public.lead (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  -- One lead per person: calling twice is the same lead.
  contact_id uuid not null references public.contact (id) on delete cascade,
  -- Whose lead it is: the mailbox's person, or who added it. They are told and reminded.
  user_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('phone', 'email', 'form', 'booking', 'text', 'manual')),
  request text check (char_length(request) <= 200),
  turn text not null default 'yours' check (turn in ('yours', 'theirs')),
  -- When they first got in touch and nobody had answered; null when it is their turn.
  waiting_since timestamptz,
  opened_at timestamptz not null default now(),
  last_contact_at timestamptz not null default now(),
  answered_at timestamptz,
  can_text boolean,
  can_text_note text check (char_length(can_text_note) <= 120),
  notified_at timestamptz,
  nudged_at timestamptz,
  -- The reply written for a caller. A mail's reply is its email_draft row.
  reply_text text check (char_length(reply_text) <= 4000),
  provider text check (provider in ('google', 'microsoft')),
  account_id uuid,
  provider_thread_id text,
  -- The last message or call counted, so the same one read twice counts once.
  last_message_id text,
  -- Held while the reply goes out, so two clicks send one.
  sending_at timestamptz,
  -- The Message-ID of a reply whose send was started: still here when it is not known whether it went out.
  send_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lead_contact_key unique (contact_id),
  constraint lead_turn_clock check ((turn = 'yours') = (waiting_since is not null))
);

create index if not exists lead_workspace_idx on public.lead (workspace_id, last_contact_at desc);
create index if not exists lead_user_idx on public.lead (user_id);
create index if not exists lead_thread_idx on public.lead (user_id, provider_thread_id) where provider_thread_id is not null;
create index if not exists lead_waiting_idx on public.lead (waiting_since) where turn = 'yours' and (nudged_at is null or notified_at is null);

alter table public.lead enable row level security;
revoke all on table public.lead from public, anon, authenticated;
grant select on table public.lead to authenticated;
grant select, insert, update, delete on table public.lead to service_role;

-- The contact's own rule decides: the subquery runs as the reader.
drop policy if exists lead_select_with_contact on public.lead;
create policy lead_select_with_contact on public.lead
  for select to authenticated
  using (exists (select 1 from public.contact c where c.id = lead.contact_id));

comment on table public.lead is
  'Someone who got in touch (743), one per contact: whose turn it is, since when they wait, and what they asked for in a line. Closed by the deal''s stage, not here. Read by who sees the contact; written by the server.';

-- 2. A merged or moved contact takes its lead ------------------------------------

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
        provider_thread_id, last_message_id, send_ref, created_at)
      select gone.id, c.workspace_id, c.id, gone.user_id, gone.source, gone.request, gone.turn, gone.waiting_since,
             gone.opened_at, gone.last_contact_at, gone.answered_at, gone.can_text, gone.can_text_note,
             gone.notified_at, gone.nudged_at, gone.reply_text, gone.provider, gone.account_id,
             gone.provider_thread_id, gone.last_message_id, gone.send_ref, gone.created_at
        from public.contact c
       where c.id = new.merged_into_contact_id
      on conflict (contact_id) do update set
        turn = case when l.turn = 'yours' or excluded.turn = 'yours' then 'yours' else 'theirs' end,
        -- least() skips a null: the earliest wait there is.
        waiting_since = least(l.waiting_since, excluded.waiting_since),
        opened_at = least(l.opened_at, excluded.opened_at),
        last_contact_at = greatest(l.last_contact_at, excluded.last_contact_at),
        request = coalesce(l.request, excluded.request),
        can_text = coalesce(l.can_text, excluded.can_text),
        can_text_note = coalesce(l.can_text_note, excluded.can_text_note),
        reply_text = coalesce(l.reply_text, excluded.reply_text),
        answered_at = greatest(l.answered_at, excluded.answered_at),
        -- Someone waiting for a mail's answer keeps their thread, and whose mailbox it is in.
        user_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.user_id else l.user_id end,
        provider = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.provider else l.provider end,
        account_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.account_id else l.account_id end,
        last_message_id = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.last_message_id else l.last_message_id end,
        send_ref = case when l.provider_thread_id is null and excluded.provider_thread_id is not null and excluded.turn = 'yours' then excluded.send_ref else l.send_ref end,
        provider_thread_id = case when l.provider_thread_id is null and excluded.turn = 'yours' then excluded.provider_thread_id else l.provider_thread_id end,
        updated_at = now();
    end if;
  elsif new.workspace_id is distinct from old.workspace_id then
    update public.lead set workspace_id = new.workspace_id, updated_at = now() where contact_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.lead_follow_contact() from public, anon, authenticated;

drop trigger if exists lead_follow_contact on public.contact;
create trigger lead_follow_contact
  after update of merged_into_contact_id, workspace_id on public.contact
  for each row execute function public.lead_follow_contact();

-- 3. Notification types: 695's list, with lead_new and lead_waiting ---------------

alter table public.notification drop constraint if exists notification_type_check;
alter table public.notification add constraint notification_type_check check (type = any (array[
  'action_assigned', 'action_unassigned', 'action_status_changed', 'capture_shared', 'comment_added',
  'comment_reply', 'decision_confirmed', 'cycle_started', 'project_status_changed', 'meeting_starting_soon',
  'contact_followup_due', 'flow_run_output', 'reminder', 'work_needs_you', 'work_failed', 'agent_digest',
  'workspace_merged', 'agent_check_in', 'agent_look_ahead', 'agent_message', 'team_chat_message',
  'meeting_waiting', 'email_send_failed', 'mentioned', 'record_shared',
  'github_review_requested', 'github_pr_comment', 'github_checks_failed',
  'lead_new', 'lead_waiting'
])) not valid;
alter table public.notification validate constraint notification_type_check;

notify pgrst, 'reload schema';

commit;

-- ============================================================
-- 765: the iPhone Home Screen widget: its key, and what changed for it.
-- ============================================================
-- The widget runs in a process of its own and is not signed in. Sharing the
-- app's session could sign the app out (both would rotate the same refresh
-- token), so the widget has a key of its own. The key only reads what the
-- widget shows and checks off one of the person's own to-dos
-- (src/lib/widget, GET /api/widget and the routes beside it).
--
--   1. widget_key: one row per install. Only the SHA-256 of the key is kept.
--      Issuing again for an install replaces its row, whoever held it. It
--      goes with its person, its workspace, and the person's membership of
--      that workspace (the trigger on member below); every request checks
--      the membership again as well. push_token is the token WidgetKit gave
--      the widget, push_due says something changed since the last push and
--      pushed_at is when that was.
--
--   2. widget_change: "something this person's widget shows changed", one
--      row per change, written by triggers and read and deleted every
--      minute by the sweep (src/lib/widget/push.ts), which sends at most one
--      push per install every few minutes. Triggers and not the routes,
--      because the iPhone app, the agents and the jobs write these tables
--      without passing through one place. Rows are only ever added here: a
--      flag on widget_key would make two writers wait for each other.
--
--      What counts: an attention card that arrives, changes or settles; work
--      that starts or stops waiting for the person, or takes up or lets go of
--      a to-do; a to-do that arrives, goes, or changes in what the widget
--      shows or whose it is; an email draft that starts or stops waiting.
--
--      A row is written only when the person has a live key with a push
--      token in that workspace, so for everyone else a trigger is one index
--      read. The functions are plain and defensive, with no exception block:
--      one on a row trigger opens a subtransaction per row (489, item 6).
--      Nothing they write can break a constraint: no foreign keys, no unique
--      key but the identity.
--
--   3. entity_activity_actor (489) learns one more thing: server code
--      holding the service key may say a change is a member's own
--      (x-activity-actor: member, with x-activity-user). A to-do checked off
--      on the widget then reads as the person's in its history, as it does
--      from the app, instead of the system's. Everything else in it is 489's.
--
-- Workspace merge (402, 707): widget_key and widget_change have workspace_id
-- and take the generic re-stamp. Neither has a unique key that includes it
-- and neither references member, so the merge has nothing to settle. A person
-- in both workspaces loses the source member row and with it the key they had
-- there; the app asks for a new one.
--
-- Both tables are the service role's alone: RLS on, no policy, nothing
-- granted to a client. Additive. Idempotent. No backslashes.
-- ------------------------------------------------------------

begin;

SET LOCAL lock_timeout = '5s';

-- ── 1. The key ──────────────────────────────────────────────────────────────
create table if not exists public.widget_key (
  id uuid primary key default gen_random_uuid(),
  install_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspace(id) on delete cascade,
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  bundle_id text not null check (char_length(bundle_id) between 1 and 200),
  environment text not null check (environment in ('sandbox', 'production')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  push_token text check (push_token is null or push_token ~ '^[0-9a-f]{64,200}$'),
  push_due boolean not null default false,
  pushed_at timestamptz
);

create unique index if not exists widget_key_install_key on public.widget_key (install_id);
create unique index if not exists widget_key_hash_key on public.widget_key (key_hash);
create index if not exists widget_key_person_idx on public.widget_key (user_id, workspace_id);
create index if not exists widget_key_workspace_idx on public.widget_key (workspace_id);
create index if not exists widget_key_due_idx on public.widget_key (pushed_at) where push_due and push_token is not null;

alter table public.widget_key enable row level security;
revoke all on table public.widget_key from public, anon, authenticated;
grant select, insert, update, delete on table public.widget_key to service_role;

comment on table public.widget_key is
  'The iPhone widget''s keys, one per install: reads what the widget shows and checks off the person''s own to-dos. Only the SHA-256 is kept. Service role only.';
comment on column public.widget_key.install_id is
  'The app''s own id for this install. Issuing again for it replaces the row.';
comment on column public.widget_key.push_token is
  'The token WidgetKit gave the widget (not the app''s own push token). Null: none yet, or Apple said it is gone.';
comment on column public.widget_key.push_due is
  'Something the widget shows changed since the last push.';

-- ── 2. What changed ─────────────────────────────────────────────────────────
create table if not exists public.widget_change (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  workspace_id uuid not null,
  created_at timestamptz not null default now()
);

alter table public.widget_change enable row level security;
revoke all on table public.widget_change from public, anon, authenticated;
grant select, insert, update, delete on table public.widget_change to service_role;

comment on table public.widget_change is
  'Something a person''s widget shows changed. Written by triggers, read and deleted by the widget push sweep. Service role only.';

-- One change for one person, when they have a widget to tell. Not inside a
-- workspace merge, which re-stamps every row.
create or replace function public.widget_mark(p_user uuid, p_workspace uuid)
returns void
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  insert into public.widget_change (user_id, workspace_id)
  select p_user, p_workspace
   where p_user is not null
     and p_workspace is not null
     and coalesce(current_setting('dial8.workspace_merge', true), '') = ''
     and exists (
       select 1 from public.widget_key k
        where k.user_id = p_user and k.workspace_id = p_workspace
          and k.push_token is not null and k.expires_at > now()
     );
$$;

-- The same, for a member.
create or replace function public.widget_mark_member(p_member uuid, p_workspace uuid)
returns void
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select public.widget_mark(m.user_id, p_workspace) from public.member m where m.id = p_member;
$$;

-- A card or a job of one member's (attention_item, tracked_job).
create or replace function public.widget_member_row_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    perform public.widget_mark_member(old.member_id, old.workspace_id);
  else
    perform public.widget_mark_member(new.member_id, new.workspace_id);
  end if;
  return null;
end;
$$;

-- An email draft of one person's.
create or replace function public.widget_draft_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    perform public.widget_mark(old.user_id, old.workspace_id);
  else
    perform public.widget_mark(new.user_id, new.workspace_id);
  end if;
  return null;
end;
$$;

-- A to-do: whose list it is on (the assignee's, or with none its maker's),
-- and whose it was before when it changed hands.
create or replace function public.widget_todo_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op <> 'DELETE' then
    if new.assignee_id is null then
      perform public.widget_mark(new.user_id, new.workspace_id);
    else
      perform public.widget_mark_member(new.assignee_id, new.workspace_id);
    end if;
    if tg_op = 'INSERT' then
      return null;
    end if;
    if new.assignee_id is not distinct from old.assignee_id
       and new.user_id is not distinct from old.user_id
       and new.workspace_id is not distinct from old.workspace_id then
      return null;
    end if;
  end if;
  if old.assignee_id is null then
    perform public.widget_mark(old.user_id, old.workspace_id);
  else
    perform public.widget_mark_member(old.assignee_id, old.workspace_id);
  end if;
  return null;
end;
$$;

-- A membership that ends takes the person's keys for that workspace with it.
create or replace function public.widget_key_member_gone_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.widget_key k where k.user_id = old.user_id and k.workspace_id = old.workspace_id;
  return null;
end;
$$;

revoke all on function public.widget_mark(uuid, uuid) from public, anon, authenticated;
revoke all on function public.widget_mark_member(uuid, uuid) from public, anon, authenticated;
revoke all on function public.widget_member_row_trigger() from public, anon, authenticated;
revoke all on function public.widget_draft_trigger() from public, anon, authenticated;
revoke all on function public.widget_todo_trigger() from public, anon, authenticated;
revoke all on function public.widget_key_member_gone_trigger() from public, anon, authenticated;

drop trigger if exists widget_key_member_gone on public.member;
create trigger widget_key_member_gone
  after delete on public.member
  for each row execute function public.widget_key_member_gone_trigger();

drop trigger if exists widget_card_added on public.attention_item;
create trigger widget_card_added
  after insert on public.attention_item
  for each row when (new.status = 'pending')
  execute function public.widget_member_row_trigger();

drop trigger if exists widget_card_changed on public.attention_item;
create trigger widget_card_changed
  after update of status, title, payload, expires_at on public.attention_item
  for each row
  when (
    (new.status = 'pending' or old.status = 'pending')
    and (new.status is distinct from old.status
      or new.title is distinct from old.title
      or new.payload is distinct from old.payload
      or new.expires_at is distinct from old.expires_at)
  )
  execute function public.widget_member_row_trigger();

drop trigger if exists widget_card_gone on public.attention_item;
create trigger widget_card_gone
  after delete on public.attention_item
  for each row when (old.status = 'pending')
  execute function public.widget_member_row_trigger();

-- A job an agent does for a to-do takes it off the person's list while it runs.
drop trigger if exists widget_work_added on public.tracked_job;
create trigger widget_work_added
  after insert on public.tracked_job
  for each row
  when (new.status in ('needs_input', 'needs_review')
    or (new.status in ('queued', 'running', 'waiting_on_child') and new.source ->> 'action_id' is not null))
  execute function public.widget_member_row_trigger();

drop trigger if exists widget_work_changed on public.tracked_job;
create trigger widget_work_changed
  after update of status, title on public.tracked_job
  for each row
  when (
    (new.status is distinct from old.status
      and (new.status in ('needs_input', 'needs_review')
        or old.status in ('needs_input', 'needs_review')
        or (new.source ->> 'action_id' is not null
          and (new.status in ('queued', 'running', 'waiting_on_child')) is distinct from (old.status in ('queued', 'running', 'waiting_on_child')))))
    or (new.status in ('needs_input', 'needs_review') and new.title is distinct from old.title)
  )
  execute function public.widget_member_row_trigger();

drop trigger if exists widget_work_gone on public.tracked_job;
create trigger widget_work_gone
  after delete on public.tracked_job
  for each row
  when (old.status in ('needs_input', 'needs_review')
    or (old.status in ('queued', 'running', 'waiting_on_child') and old.source ->> 'action_id' is not null))
  execute function public.widget_member_row_trigger();

drop trigger if exists widget_draft_added on public.email_draft;
create trigger widget_draft_added
  after insert on public.email_draft
  for each row when (new.status in ('pending_review', 'edited'))
  execute function public.widget_draft_trigger();

drop trigger if exists widget_draft_changed on public.email_draft;
create trigger widget_draft_changed
  after update of status, to_emails, provider_draft_id on public.email_draft
  for each row
  when (
    (coalesce(new.status, '') in ('pending_review', 'edited')) is distinct from (coalesce(old.status, '') in ('pending_review', 'edited'))
    or (new.status in ('pending_review', 'edited')
      and (new.to_emails is distinct from old.to_emails or new.provider_draft_id is distinct from old.provider_draft_id))
  )
  execute function public.widget_draft_trigger();

drop trigger if exists widget_draft_gone on public.email_draft;
create trigger widget_draft_gone
  after delete on public.email_draft
  for each row when (old.status in ('pending_review', 'edited'))
  execute function public.widget_draft_trigger();

-- A suggestion from a meeting is nobody's to-do until somebody says yes to it.
drop trigger if exists widget_todo_added on public.actions;
create trigger widget_todo_added
  after insert on public.actions
  for each row when (new.confirmation <> 'suggested')
  execute function public.widget_todo_trigger();

drop trigger if exists widget_todo_changed on public.actions;
create trigger widget_todo_changed
  after update of status_id, title, due_at, assignee_id, user_id, workspace_id, confirmation, is_dismissed, snoozed_until on public.actions
  for each row
  when (
    (new.confirmation <> 'suggested' or old.confirmation <> 'suggested')
    and (new.status_id is distinct from old.status_id
      or new.title is distinct from old.title
      or new.due_at is distinct from old.due_at
      or new.assignee_id is distinct from old.assignee_id
      or new.user_id is distinct from old.user_id
      or new.workspace_id is distinct from old.workspace_id
      or new.confirmation is distinct from old.confirmation
      or new.is_dismissed is distinct from old.is_dismissed
      or new.snoozed_until is distinct from old.snoozed_until)
  )
  execute function public.widget_todo_trigger();

drop trigger if exists widget_todo_gone on public.actions;
create trigger widget_todo_gone
  after delete on public.actions
  for each row when (old.confirmation <> 'suggested')
  execute function public.widget_todo_trigger();

-- ── 3. A person's own change, made by the server for them ───────────────────
create or replace function public.entity_activity_actor(out actor_kind text, out actor_user_id uuid)
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  claims text := nullif(current_setting('request.jwt.claims', true), '');
  jwt_role text;
  raw text;
  h jsonb;
  u text;
begin
  actor_user_id := auth.uid();
  if actor_user_id is not null then
    actor_kind := 'member';
    return;
  end if;
  actor_kind := 'system';
  if claims is not null and pg_input_is_valid(claims, 'jsonb') then
    jwt_role := claims::jsonb ->> 'role';
  end if;
  jwt_role := coalesce(jwt_role, nullif(current_setting('request.jwt.claim.role', true), ''));
  if jwt_role is distinct from 'service_role' then
    return;
  end if;
  raw := nullif(current_setting('request.headers', true), '');
  if raw is null or not pg_input_is_valid(raw, 'jsonb') then
    return;
  end if;
  h := raw::jsonb;
  if jsonb_typeof(h) <> 'object' then
    return;
  end if;
  u := h ->> 'x-activity-user';
  if h ->> 'x-activity-actor' = 'agent' then
    actor_kind := 'agent';
    if u is not null and pg_input_is_valid(u, 'uuid') then
      actor_user_id := u::uuid;
    end if;
  elsif h ->> 'x-activity-actor' = 'member' and u is not null and pg_input_is_valid(u, 'uuid') then
    actor_kind := 'member';
    actor_user_id := u::uuid;
  end if;
end;
$$;

revoke all on function public.entity_activity_actor() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;

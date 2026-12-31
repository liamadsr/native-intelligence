-- ============================================================
-- 753: the steps under a reply, done with its Send when they are ticked
--      (page "Mail: lanes, snooze and one Send" in the master design file)
-- ============================================================
-- NUMBER: see 751. Re-list main and the open pull requests before merging, and
-- renumber (the file, this line and
-- src/lib/email/__tests__/migration-753.pglite.test.ts) if it is taken.
--
-- HOW TO APPLY: as 751 says: piped into psql in the database container,
-- `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its own
-- begin/commit). Safe to run twice: every statement is guarded.
--
-- PROD ORDER: after 752, and BEFORE switching NEXT_PUBLIC_MAIL_LANES on. The
-- code works without it: a reply is only sent, with no steps under it.
--
-- What it does: mail_step, one row for each thing a reply promises (a call to
-- book, a row to change, a task): the exact call the server would run and its
-- hash. The browser only ever sends back the ids that were ticked. A step is
-- claimed (offered -> running) before it runs, so it runs once.
--
-- PRIVACY: the step's own words and `quote`, the words of the person's own
-- reply that promise it (cleared once it is settled; a step nobody took goes
-- after a week). Nothing of the other person's email.
--
-- Additive: no existing table is changed.

begin;

SET LOCAL lock_timeout = '5s';

create table if not exists public.mail_step (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  provider_thread_id text not null check (char_length(provider_thread_id) between 1 and 512),
  draft_hash text not null check (char_length(draft_hash) = 64),
  position smallint not null check (position between 0 and 2),
  tool text not null check (tool in ('none', 'create_calendar_event', 'write_rows', 'create_action')),
  input jsonb not null default '{}'::jsonb,
  input_hash text not null,
  title text not null default '' check (char_length(title) <= 200),
  detail text not null default '' check (char_length(detail) <= 400),
  done_words text not null default '' check (char_length(done_words) <= 300),
  quote text check (char_length(quote) <= 300),
  was text check (char_length(was) <= 200),
  status text not null default 'offered' check (status in ('offered', 'running', 'done', 'failed', 'unknown', 'left')),
  problem text check (char_length(problem) <= 300),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (user_id, provider_thread_id, draft_hash, position)
);

create index if not exists mail_step_workspace_idx on public.mail_step (workspace_id);

alter table public.mail_step enable row level security;
revoke all on table public.mail_step from public, anon, authenticated;
grant select, insert, update, delete on table public.mail_step to service_role;

comment on table public.mail_step is
  'What a reply promises, done with its Send when ticked (753). Service role only: the app reads and writes it for its owner.';
comment on column public.mail_step.tool is
  'The one tool the step runs. none: this reply was read and promises nothing.';
comment on column public.mail_step.draft_hash is
  'The reply it was read from (sha256 of its text, its people and the zone): another one is read again.';
comment on column public.mail_step.was is
  'A row''s value when the step was offered: when it has changed since, the step is not done.';

notify pgrst, 'reload schema';

commit;

-- ============================================================
-- 732: jobs waiting for a computer, and the run that fell back
--      (docs/plans/models-and-jobs.md §4, phase 3)
-- ============================================================
-- NUMBER: 732 is the first free number after this branch's newest (731) when
-- this was written. Re-list main's migrations before merging, and renumber
-- (the file, this line and src/lib/ai/jobs/__tests__/migration-732.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply 729 first (this needs nothing of it, but the page that
-- shows these rows saves its rule there). Apply this BEFORE rolling out the
-- code that writes it (src/lib/ai/jobs/waits.ts). That code also works
-- without it: with no table a job still waits as its rule says (its session's
-- own expiry), it is just not listed under "Waiting for a computer", and Run
-- now / Cancel answer that nothing is waiting. Without the column a run that
-- fell back is still recorded on its usage rows (730's fell_back_from).
--
-- What it does:
--   1. public.ai_job_wait: one row per job waiting for one of the person's
--      computers: what waits (subject_kind + subject_id: a queued
--      local_agent_session, or a background job's work run (agent_run) that
--      sends its model calls to a model on the computer, phase 4), which computer, since and until when, what
--      happens then, and how it ended (status). Written only by the service
--      role (the waits module and its Inngest function); the person reads
--      their own (the Models page's Activity tab).
--   2. agent_run.fell_back_from: the engine a run fell back from (a job meant
--      for a computer, run on our models instead), checked against the
--      engines as 730's column on ai_usage_logs is. NOT VALID: no existing
--      row is read.
--
-- Additive only: one new table, one nullable column, their checks, policy
-- and grants. No row is written or changed.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. ai_job_wait --------------------------------------------------------------

create table if not exists public.ai_job_wait (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid,
  job_key text not null check (job_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  device_id uuid not null,
  subject_kind text not null check (subject_kind in ('local_agent_session', 'agent_run')),
  subject_id uuid not null,
  label text not null default '' check (char_length(label) <= 300),
  then_action text not null check (then_action in ('fallback', 'skip')),
  -- The engine the job was set to when it began waiting: a run that falls
  -- back is stamped fell back from it. Null: not said (read as 'local').
  engine text check (engine is null or engine in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'waiting' check (status in ('waiting', 'ran', 'fell_back', 'skipped', 'cancelled')),
  resolved_at timestamptz,
  reason text check (reason is null or char_length(reason) <= 500),
  constraint ai_job_wait_expires_check check (expires_at > started_at),
  constraint ai_job_wait_resolved_check check ((status = 'waiting') = (resolved_at is null)),
  -- One wait per thing waiting.
  constraint ai_job_wait_subject_key unique (subject_kind, subject_id),
  -- The computer is one of the person's own (410); removing it ends its waits' rows.
  constraint ai_job_wait_device_fkey foreign key (user_id, device_id)
    references public.user_device (user_id, id) on delete cascade
);

-- The Activity tab's read: a person's waiting rows, soonest to end first.
create index if not exists ai_job_wait_user_status_idx on public.ai_job_wait (user_id, status, expires_at);

comment on table public.ai_job_wait is
  'A job waiting for one of the person''s computers (732, docs/plans/models-and-jobs.md §4): what, which computer, since, until, what then, and how it ended. Written only by the service role; the person reads their own.';

alter table public.ai_job_wait enable row level security;

drop policy if exists ai_job_wait_select_own on public.ai_job_wait;
create policy ai_job_wait_select_own on public.ai_job_wait
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.ai_job_wait from public, anon, authenticated;
grant select on table public.ai_job_wait to authenticated;
grant all on table public.ai_job_wait to service_role;

-- 2. agent_run.fell_back_from ---------------------------------------------------

alter table public.agent_run add column if not exists fell_back_from text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agent_run_fell_back_from_check' and conrelid = 'public.agent_run'::regclass) then
    alter table public.agent_run add constraint agent_run_fell_back_from_check
      check (fell_back_from is null or fell_back_from in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local')) not valid;
  end if;
end $$;

comment on column public.agent_run.fell_back_from is
  'The engine this run fell back from (732): a job meant for one of the person''s computers, run on our models instead. Null: it ran where it was meant to.';

notify pgrst, 'reload schema';

commit;

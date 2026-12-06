-- ============================================================
-- 729: a person's setting per AI job (docs/plans/models-and-jobs.md §2)
-- ============================================================
-- NUMBER: 729 is the first free number after main's newest (728) when this
-- was written. Re-list main's migrations before merging, and renumber (the
-- file, this line and src/lib/ai/jobs/__tests__/migration-729.test.ts) if
-- main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit; with the flag it runs the same, psql only warning that a
-- transaction is already in progress). It ends by telling the data API to
-- reload its schema, so that row's second step is not needed. Safe to run
-- twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it
-- (src/lib/ai/jobs/*). That code also works without it: with no table, a
-- read finds no rows, so every job runs Auto, and the main agent's pick is
-- read from the account as today (src/lib/ai/agent-model-store.ts). Saving a
-- setting on the new Models page needs the table (the main agent's pick
-- alone saves without it: it never lives here). Applying it early is
-- harmless: nothing reads the table before that code.
--
-- What it does:
--   1. public.ai_job_setting: one row per person and job they changed. No
--      row is Auto (the job's catalog default, src/lib/ai/jobs/catalog.ts).
--      Per person, across their workspaces, as the account's agent_model is.
--      job_key is checked against the catalog in code, not here: a job added
--      or retired in code needs no migration. A row naming a job the code no
--      longer knows is ignored.
--      Columns phase 1 does not use yet (the computer engines, device_id and
--      the rule for when a computer can't be reached) are here so phase 2
--      and 3 need no migration of this table. if_unavailable null is the
--      job's own rule (by its urgency).
--   2. RLS: the person reads their own rows; only the service role writes
--      (the API routes under /api/account/ai-jobs, keyed on the verified user).
--   The main agent's pick ('main_messages') is NOT here: in phase 1 the
--   account's `agent_model` is its one store (agent-model-store.ts), read and
--   written by the chat, /api/account/agent-model and the Models page alike,
--   so no copy can disagree with it. The code never writes or reads a row
--   for that job (src/lib/ai/jobs/store.ts ACCOUNT_KEPT_JOBS).
--
-- Additive only: one new table, its policy and grants. Nothing existing
-- changes, and no row is written.

begin;

SET LOCAL lock_timeout = '5s';

create table if not exists public.ai_job_setting (
  user_id uuid not null references auth.users(id) on delete cascade,
  job_key text not null check (job_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  engine text not null default 'ours' check (engine in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local')),
  model text check (model is null or char_length(model) between 1 and 200),
  effort text check (effort is null or effort ~ '^[a-z][a-z0-9_-]{0,39}$'),
  device_id uuid,
  if_unavailable text check (if_unavailable is null or if_unavailable in ('wait', 'fallback', 'skip')),
  wait_minutes integer check (wait_minutes is null or wait_minutes between 1 and 10080),
  wait_then text check (wait_then is null or wait_then in ('fallback', 'skip')),
  updated_at timestamptz not null default now(),
  primary key (user_id, job_key),
  -- A computer engine names the computer; a server engine names none.
  constraint ai_job_setting_device_check check (
    (engine in ('claude_code', 'codex', 'local')) = (device_id is not null)
  ),
  -- 'wait' says how long and what then; the other rules, and none (null),
  -- carry neither. A CASE, not an OR of two ANDs: with if_unavailable null,
  -- `if_unavailable = 'wait' and ...` is NULL, and a CHECK that is NULL
  -- passes, so the OR form let a null rule carry a wait.
  constraint ai_job_setting_wait_check check (
    case when if_unavailable = 'wait' then wait_minutes is not null and wait_then is not null
         else wait_minutes is null and wait_then is null end
  ),
  -- The computer is one of the person's own (410). Removing it takes the
  -- setting with it: the job then runs Auto.
  constraint ai_job_setting_device_fkey foreign key (user_id, device_id)
    references public.user_device (user_id, id) on delete cascade
);

comment on table public.ai_job_setting is
  'A person''s setting per AI job (729, docs/plans/models-and-jobs.md): engine, model, effort and the rule for an unreachable computer. No row is Auto (the job''s catalog default, src/lib/ai/jobs/catalog.ts). Written only by the service role; the person reads their own.';

alter table public.ai_job_setting enable row level security;

drop policy if exists ai_job_setting_select_own on public.ai_job_setting;
create policy ai_job_setting_select_own on public.ai_job_setting
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.ai_job_setting from public, anon, authenticated;
grant select on table public.ai_job_setting to authenticated;
grant all on table public.ai_job_setting to service_role;

notify pgrst, 'reload schema';

commit;

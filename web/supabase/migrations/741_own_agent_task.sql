-- ============================================================
-- 741: short jobs and meetings on the person's own coding agent
--      (docs/plans/models-and-jobs.md, "Built: every job that can run on
--      your own coding agent")
-- ============================================================
-- NUMBER: 741 is the first free number after main's newest (740) when this
-- was written. Re-list main's migrations before merging, and renumber (the
-- file, this line and src/lib/ai/jobs/__tests__/migration-741.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: 734 first (background sessions). Apply this BEFORE rolling
-- out the code that writes it. That code also works without it: a short job
-- or a meeting set to the person's own coding agent then runs on our models.
--
-- What it does:
--   1. own_agent_task: one short piece of work handed to the person's own
--      coding agent in a background session (734): a title, a draft, a memory
--      pass, the look-ahead, or one turn of the meeting copilot. The session
--      names it in its key (`own-agent-task:<id>`). `brief` is what the agent
--      reads, `answer_schema` the shape it must answer in, `answer` what it
--      answered. `live` holds a meeting turn's own claims, `calls` the tool
--      calls it made, in order.
--      Private text (brief, live, answer, calls) lives here only while the
--      work runs: whoever waits for the answer clears it on reading it
--      (closed_at), and the daily purge deletes rows older than a day
--      (/api/cron/local-agent-purge).
--      The service role only: no person reads or writes it, RLS on with no
--      policy.
--   2. own_agent_task_add_call: appends one tool call to a task that is still
--      open, atomically (two calls may run at once).
--
-- Additive: no existing table is touched.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The table ----------------------------------------------------------------

create table if not exists public.own_agent_task (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  device_id uuid not null,
  job_key text not null check (job_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,63}$'),
  brief jsonb,
  answer_schema jsonb,
  live jsonb,
  calls jsonb not null default '[]'::jsonb check (jsonb_typeof(calls) = 'array'),
  answer jsonb,
  answered_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists own_agent_task_created_idx on public.own_agent_task (created_at);
create index if not exists own_agent_task_user_idx on public.own_agent_task (user_id);
create index if not exists own_agent_task_workspace_idx on public.own_agent_task (workspace_id);

alter table public.own_agent_task enable row level security;
revoke all on table public.own_agent_task from public, anon, authenticated;
grant select, insert, update, delete on table public.own_agent_task to service_role;

comment on table public.own_agent_task is
  'One short piece of work on the person''s own coding agent (741): its background session''s key names it. Service role only; its private text is cleared when the answer is read, and the row purged after a day.';

-- 2. One more call, atomically ---------------------------------------------------

create or replace function public.own_agent_task_add_call(p_task uuid, p_call jsonb)
returns integer
language sql
set search_path = ''
as $$
  update public.own_agent_task
     set calls = calls || jsonb_build_array(p_call)
   where id = p_task
     and closed_at is null
  returning jsonb_array_length(calls);
$$;

revoke all on function public.own_agent_task_add_call(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.own_agent_task_add_call(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;

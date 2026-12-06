-- ============================================================
-- 733: a background job's model calls answered by a model on the
--      person's computer (docs/plans/models-and-jobs.md, phase 4)
-- ============================================================
-- NUMBER: 733 is the first free number after this branch's newest (732) when
-- this was written. Re-list main's migrations before merging, and renumber
-- (the file, this line and src/lib/ai/jobs/__tests__/migration-733.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: 729, 730, 731 and 732 first (the job settings name the
-- computer, the usage rows carry the engine, the computer says it has a model,
-- and a run waits in 732's table). Apply this BEFORE rolling out the code that
-- writes it (src/lib/local-agent/local-model-calls.ts). Without it nobody can
-- pick "A local model" for a job (the Jobs tab offers it only when the table
-- answers), and a job saved with it runs on our models.
--
-- What it does:
--   1. public.local_model_call: one model call of a server job (the Dreamer,
--      a helper, a briefing, a draft...) waiting for, or answered by, the
--      model the person picked on one of their computers. The job stays on
--      the server: its agent loop, tools and data. Only the model call goes
--      to the computer, which reads its request through the app and posts the
--      answer back. The request and the answer are cleared as soon as the
--      answer is read (they hold the person's data). Written and read only by
--      the service role (the app's routes, for the person signed in on that
--      computer); nobody reads it through the data API.
--   2. agent_run.local_model_device_id: the computer whose model a work run
--      thinks with, set when it is dispatched there. Its tool calls are then
--      held for the person's yes when risky (src/app/api/internal/work-run/tool).
--      Null: our models (or the person's ChatGPT plan).
--
-- Additive only: one new table, one nullable column, their checks and grants.
-- No row is written or changed.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. local_model_call ---------------------------------------------------------

create table if not exists public.local_model_call (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  job_key text not null check (job_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  -- What made the call: a work run (agent_run's id), or a one-shot (no row).
  subject_kind text not null check (subject_kind in ('agent_run', 'utility')),
  subject_id uuid,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'answered', 'failed', 'expired')),
  -- The OpenAI chat-completions request, already cleaned by the server (no
  -- model, no address, no secret). Cleared once the answer is read.
  request jsonb check (request is null or (jsonb_typeof(request) = 'object' and pg_column_size(request) <= 4194304)),
  -- The computer's answer, as the model gave it. Cleared once read.
  reply jsonb check (reply is null or (jsonb_typeof(reply) = 'object' and pg_column_size(reply) <= 1048576)),
  -- The computer's sentence when it failed.
  reason text check (reason is null or char_length(reason) <= 500),
  model_label text check (model_label is null or char_length(model_label) <= 256),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  answered_at timestamptz,
  expires_at timestamptz not null,
  constraint local_model_call_expires_check check (expires_at > created_at),
  constraint local_model_call_subject_check check ((subject_kind = 'agent_run') = (subject_id is not null)),
  -- The computer is one of the person's own (410); removing it ends its calls.
  constraint local_model_call_device_fkey foreign key (user_id, device_id)
    references public.user_device (user_id, id) on delete cascade
);

-- The computer's pending list: its calls still waiting, oldest first.
create index if not exists local_model_call_device_pending_idx
  on public.local_model_call (user_id, device_id, created_at) where status = 'pending';
-- The sweep of old rows.
create index if not exists local_model_call_created_idx on public.local_model_call (created_at);

comment on table public.local_model_call is
  'A server job''s model call answered by the model on one of the person''s computers (733, docs/plans/models-and-jobs.md phase 4). Request and reply are cleared once read. Service role only.';

alter table public.local_model_call enable row level security;

revoke all on table public.local_model_call from public, anon, authenticated;
grant all on table public.local_model_call to service_role;

-- 2. agent_run.local_model_device_id -----------------------------------------

alter table public.agent_run add column if not exists local_model_device_id uuid;

comment on column public.agent_run.local_model_device_id is
  'The computer whose model this work run thinks with (733): its model calls go there, and its risky tool calls wait for the person''s yes. Null: our models or the person''s ChatGPT plan.';

notify pgrst, 'reload schema';

commit;

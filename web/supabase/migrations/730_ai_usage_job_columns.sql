-- ============================================================
-- 730: what each model call was, what ran it, where, and who paid
-- (docs/plans/models-and-jobs.md §6, the usage ledger)
-- ============================================================
-- NUMBER: 730 follows this branch's 729 (ai_job_setting). Re-list main's
-- migrations before merging, and renumber (the file, this line and
-- src/lib/ai/jobs/__tests__/migration-730.test.ts) if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, and WITHOUT --single-transaction: the last
-- statement builds an index CONCURRENTLY (ai_usage_logs is large and written
-- on every model call; a plain CREATE INDEX would block those writes while it
-- builds), and that cannot run inside a transaction. Each statement is its
-- own transaction, except the trigger's pair, which holds its own
-- begin/commit. It ends by telling the data API to reload its schema, so
-- that row's second step is not needed.
--   * Safe to run twice: every statement is guarded (IF NOT EXISTS, a check
--     of pg_constraint, CREATE OR REPLACE, DROP ... IF EXISTS).
--   * A CONCURRENTLY build that fails (the lock timeout, a cancel) leaves an
--     INVALID index under the same name, and IF NOT EXISTS then skips it.
--     Fix: `drop index concurrently if exists public.ai_usage_logs_user_created_job_idx;`
--     and run this file again. To check:
--     select indexrelid::regclass from pg_index where not indisvalid;
--
-- LOCKS: nothing here rewrites or scans ai_usage_logs while holding a lock
-- that blocks its writes.
--   * The six columns are nullable with no default: adding them changes the
--     catalog only (no rewrite); the ACCESS EXCLUSIVE lock is held for
--     milliseconds, and `lock_timeout` (5s) gives up rather than queue behind
--     a long transaction (then run the file again).
--   * The checks are added NOT VALID and left so: no validation scan. Every
--     row inserted from now on is checked; the rows before have only nulls in
--     these columns, so there is nothing to validate.
--   * The trigger's DROP/CREATE takes a short SHARE ROW EXCLUSIVE lock (it
--     waits for in-flight inserts, then blocks inserts for milliseconds).
--   * The index is built CONCURRENTLY (no write lock while it builds).
--   * agent_run gets one nullable column and a NOT VALID check, the same way.
--
-- ⛔ PROD ORDER: either order; applying it BEFORE rolling out the code is
-- better. The code never writes these columns by name: every usage writer
-- puts the six values into the row's `metadata` (src/lib/ai/auth.ts
-- runLogUsageRpc, src/lib/ai/jobs/usage.ts), and the trigger below copies
-- them into the columns. So the code bills exactly as before with or without
-- this migration. Without it, the Models page shows no cost per job (the
-- cost function is missing: `cost30d` is null) and Activity reads the raw
-- rows of the last 7 days (at most 500) instead of the grouped function.
-- Rows written between the roll-out and this migration keep their values in
-- `metadata` only; the readers derive their job from `feature` like the
-- rows written before this change.
--
-- What it does:
--   1. ai_usage_logs gains job_key, engine, place, device_id, payer and
--      fell_back_from, all nullable. The lists in the checks are the code's
--      (src/lib/ai/jobs/catalog.ts: JOB_ENGINES, JobPlace, JobPayer;
--      job_key is checked by shape, as 729 does, so a job added in code
--      needs no migration). Pinned by migration-730.test.ts.
--   2. A BEFORE INSERT trigger copies those six values from the row's
--      `metadata` into the columns when the insert did not set them. A value
--      outside the lists is dropped (null), never refused: a usage row is a
--      bill, and a bad label must never lose it.
--   3. agent_run gains job_key (which job a run is), nullable.
--   4. Two read functions for the service role (the routes under
--      /api/account/ai-jobs, keyed on the verified user): the last N days of
--      a person's rows grouped by job and model (cost), and grouped into
--      readable rows (Activity). Rows written before this change have no
--      job_key: the code derives it from `feature`, except the main chat's
--      and a work run's (`ai_chat`, `work_run`), which can be any of several
--      jobs: those stay without a job (summed apart on the Models page as
--      earlier, unsplit work; src/lib/ai/jobs/usage.ts AMBIGUOUS_FEATURES).
--   5. An index for "this person's rows since a date, by job and model":
--      (user_id, created_at desc) carrying the grouped columns, so the cost
--      read can be served from the index alone.
--
-- Additive only. log_ai_usage and log_ai_usage_once are not changed.

set lock_timeout = '5s';

-- 1. The columns ---------------------------------------------------------------

alter table public.ai_usage_logs
  add column if not exists job_key text,
  add column if not exists engine text,
  add column if not exists place text,
  add column if not exists device_id uuid,
  add column if not exists payer text,
  add column if not exists fell_back_from text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_usage_logs_job_key_check' and conrelid = 'public.ai_usage_logs'::regclass) then
    alter table public.ai_usage_logs add constraint ai_usage_logs_job_key_check
      check (job_key is null or job_key ~ '^[a-z][a-z0-9_]{1,63}$') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_usage_logs_engine_check' and conrelid = 'public.ai_usage_logs'::regclass) then
    alter table public.ai_usage_logs add constraint ai_usage_logs_engine_check
      check (engine is null or engine in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_usage_logs_place_check' and conrelid = 'public.ai_usage_logs'::regclass) then
    alter table public.ai_usage_logs add constraint ai_usage_logs_place_check
      check (place is null or place in ('server', 'sandbox', 'device')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_usage_logs_payer_check' and conrelid = 'public.ai_usage_logs'::regclass) then
    alter table public.ai_usage_logs add constraint ai_usage_logs_payer_check
      check (payer is null or payer in ('credits', 'own_key', 'chatgpt_plan', 'own_agent', 'local')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_usage_logs_fell_back_from_check' and conrelid = 'public.ai_usage_logs'::regclass) then
    alter table public.ai_usage_logs add constraint ai_usage_logs_fell_back_from_check
      check (fell_back_from is null or fell_back_from in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local')) not valid;
  end if;
end
$$;

comment on column public.ai_usage_logs.job_key is
  'The AI job this call was (730; src/lib/ai/jobs/catalog.ts JOB_KEYS). Null on rows before 730 and on work that is no job (embeddings, transcription, quick decisions): readers derive it from feature.';
comment on column public.ai_usage_logs.engine is
  'What did the thinking (730): ours (our models through the Gateway), chatgpt_plan, claude_code, codex, local.';
comment on column public.ai_usage_logs.place is
  'Where the call ran (730): server, sandbox (a cloud coding run), device (one of the person''s computers).';
comment on column public.ai_usage_logs.device_id is
  'The computer, when place is device (730; user_device.id). No foreign key: a removed computer keeps its history.';
comment on column public.ai_usage_logs.payer is
  'Who paid (730): credits (the Gateway''s credits), own_key (our own provider key at the Gateway), chatgpt_plan, own_agent, local. Null when the call''s answer did not say.';
comment on column public.ai_usage_logs.fell_back_from is
  'The engine the job was set to when this call ran on another one because that engine could not be reached (730). Null when it ran as set.';

-- 2. The trigger: metadata → columns -----------------------------------------

begin;

create or replace function public.ai_usage_logs_ledger_from_metadata()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  m jsonb := new.metadata;
  v text;
begin
  if m is null or jsonb_typeof(m) <> 'object' then
    return new;
  end if;
  if new.job_key is null then
    v := m ->> 'job_key';
    if v ~ '^[a-z][a-z0-9_]{1,63}$' then new.job_key := v; end if;
  end if;
  if new.engine is null then
    v := m ->> 'engine';
    if v in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local') then new.engine := v; end if;
  end if;
  if new.place is null then
    v := m ->> 'place';
    if v in ('server', 'sandbox', 'device') then new.place := v; end if;
  end if;
  if new.device_id is null then
    v := m ->> 'device_id';
    if v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then new.device_id := v::uuid; end if;
  end if;
  if new.payer is null then
    v := m ->> 'payer';
    if v in ('credits', 'own_key', 'chatgpt_plan', 'own_agent', 'local') then new.payer := v; end if;
  end if;
  if new.fell_back_from is null then
    v := m ->> 'fell_back_from';
    if v in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'local') then new.fell_back_from := v; end if;
  end if;
  return new;
end
$function$;

drop trigger if exists ai_usage_logs_ledger on public.ai_usage_logs;
create trigger ai_usage_logs_ledger
  before insert on public.ai_usage_logs
  for each row execute function public.ai_usage_logs_ledger_from_metadata();

commit;

-- 3. agent_run.job_key ---------------------------------------------------------

alter table public.agent_run add column if not exists job_key text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agent_run_job_key_check' and conrelid = 'public.agent_run'::regclass) then
    alter table public.agent_run add constraint agent_run_job_key_check
      check (job_key is null or job_key ~ '^[a-z][a-z0-9_]{1,63}$') not valid;
  end if;
end
$$;

comment on column public.agent_run.job_key is
  'The AI job this run is (730; src/lib/ai/jobs/catalog.ts). Null on runs before 730: readers derive it from kind, origin and server_helper.';

-- 4. The read functions (service role only) -----------------------------------

-- A person's spend since p_since, grouped by job, feature and model. One row
-- per group; the code maps rows with no job_key by feature and merges.
create or replace function public.ai_usage_cost_by_job(p_user_id uuid, p_since timestamptz)
returns table (job_key text, feature text, provider text, model text, calls bigint, cost_usd numeric)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  select l.job_key, l.feature, l.provider, l.model, count(*)::bigint, coalesce(sum(l.estimated_cost_usd), 0)::numeric
    from public.ai_usage_logs l
   where l.user_id = p_user_id
     and l.created_at >= p_since
   group by l.job_key, l.feature, l.provider, l.model
$function$;

-- A person's calls since p_since, grouped into rows a person can read: one
-- per run when the row names one (an agent run, a computer's job), else one
-- per job, model and hour. Newest first, at most p_limit. run_id names its
-- kind: 'agent_run:<id>' or 'local_agent_session:<id>'.
create or replace function public.ai_usage_activity(p_user_id uuid, p_since timestamptz, p_limit integer default 300)
returns table (
  job_key text, feature text, provider text, model text, engine text, place text, payer text, fell_back_from text,
  run_id text, hour timestamptz, calls bigint, cost_usd numeric, started_at timestamptz, ended_at timestamptz
)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  select g.job_key, g.feature, g.provider, g.model, g.engine, g.place, g.payer, g.fell_back_from,
         g.run_id, g.hour, count(*)::bigint, coalesce(sum(g.estimated_cost_usd), 0)::numeric,
         min(g.created_at), max(g.created_at)
    from (
      select l.job_key, l.feature, l.provider, l.model, l.engine, l.place, l.payer, l.fell_back_from,
             l.estimated_cost_usd, l.created_at,
             coalesce('agent_run:' || (l.metadata ->> 'agent_run_id'),
                      'local_agent_session:' || (l.metadata ->> 'local_agent_session_id')) as run_id,
             case when coalesce(l.metadata ->> 'agent_run_id', l.metadata ->> 'local_agent_session_id') is null
                  then date_trunc('hour', l.created_at) end as hour
        from public.ai_usage_logs l
       where l.user_id = p_user_id
         and l.created_at >= p_since
    ) g
   group by g.job_key, g.feature, g.provider, g.model, g.engine, g.place, g.payer, g.fell_back_from, g.run_id, g.hour
   order by max(g.created_at) desc
   limit greatest(1, least(coalesce(p_limit, 300), 1000))
$function$;

revoke all on function public.ai_usage_cost_by_job(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_usage_cost_by_job(uuid, timestamptz) to service_role;
revoke all on function public.ai_usage_activity(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_usage_activity(uuid, timestamptz, integer) to service_role;

notify pgrst, 'reload schema';

reset lock_timeout;

-- 5. The index (CONCURRENTLY: outside any transaction, last) -------------------

-- This index leads with the same (user_id, created_at desc) as 158's
-- idx_ai_usage_logs_user_created, which becomes redundant; dropping it is a separate, later step.
create index concurrently if not exists ai_usage_logs_user_created_job_idx
  on public.ai_usage_logs (user_id, created_at desc)
  include (job_key, feature, provider, model, estimated_cost_usd);

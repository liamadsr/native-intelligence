-- ============================================================
-- 737: GitHub Copilot as a job's engine ('copilot')
--      (docs/plans/models-and-jobs.md, phase 5: the person's own coding agent)
-- ============================================================
-- NUMBER: 737 is the first free number after main's newest (735) and an open
-- pull request's 736 when this was written. Re-list main's migrations before
-- merging, and renumber (the file, this line and
-- src/lib/ai/jobs/__tests__/migration-737.pglite.test.ts) if main took it
-- meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit, and the two validations after it must run outside it).
-- It ends by telling the data API to reload its schema. Safe to run twice:
-- a check is replaced only while it doesn't name 'copilot' yet, the trigger
-- function is CREATE OR REPLACE, and validating a valid check does nothing.
--
-- ⛔ PROD ORDER: after 729, 730 and 732 (it changes their checks). Apply it
-- BEFORE rolling out the code that offers GitHub Copilot
-- (src/lib/ai/jobs/catalog.ts OWN_AGENT_JOB_ENGINES). That code also works
-- without it: nothing existing changes, and only choosing GitHub Copilot for
-- a job fails, with the save route's own sentence (the setting's engine
-- check refuses the row). A computer can only take such a job once its app
-- is at least 0.2.125 and the person said yes there, so before this nothing
-- runs on it.
--
-- What it does: every list of engines takes 'copilot', in the code's order
-- (JOB_ENGINES):
--   1. ai_job_setting: the engine check, and the device check (a computer
--      engine names the computer) (729);
--   2. ai_usage_logs: the engine and fell_back_from checks (730), and the
--      trigger that copies them from a row's metadata (730's
--      ai_usage_logs_ledger_from_metadata: without this a 'copilot' value
--      is dropped to null there, never refused);
--   3. ai_job_wait.engine and agent_run.fell_back_from (732).
--
-- LOCKS: each check is dropped and added again NOT VALID in one transaction
-- (a writer never sees a table without it), under `lock_timeout` 5s: the
-- ACCESS EXCLUSIVE lock is held for milliseconds, and the transaction gives
-- up rather than queue behind a long one (then run the file again). No
-- table is rewritten or scanned under that lock. Each check keeps the
-- validity it had: ai_job_setting's and ai_job_wait's (validated when their
-- tables were made) are validated again after the commit, each its own
-- statement, which takes only a SHARE UPDATE EXCLUSIVE lock (reads and
-- writes go on) over small tables; ai_usage_logs' and agent_run's were left
-- NOT VALID by 730 and 732 and stay so (no scan of the usage ledger).
--
-- Nothing else: no row is written, no column added.

begin;

SET LOCAL lock_timeout = '5s';

do $$
declare
  engines constant text := '''ours'', ''chatgpt_plan'', ''claude_code'', ''codex'', ''copilot'', ''local''';
  t record;
begin
  for t in
    select * from (values
      ('public.ai_job_setting', 'ai_job_setting_engine_check', 'engine in (' || engines || ')'),
      ('public.ai_job_setting', 'ai_job_setting_device_check', '(engine in (''claude_code'', ''codex'', ''copilot'', ''local'')) = (device_id is not null)'),
      ('public.ai_usage_logs', 'ai_usage_logs_engine_check', 'engine is null or engine in (' || engines || ')'),
      ('public.ai_usage_logs', 'ai_usage_logs_fell_back_from_check', 'fell_back_from is null or fell_back_from in (' || engines || ')'),
      ('public.ai_job_wait', 'ai_job_wait_engine_check', 'engine is null or engine in (' || engines || ')'),
      ('public.agent_run', 'agent_run_fell_back_from_check', 'fell_back_from is null or fell_back_from in (' || engines || ')')
    ) as c(tbl, conname, def)
  loop
    if to_regclass(t.tbl) is null then
      continue;
    end if;
    if exists (
      select 1 from pg_constraint
      where conname = t.conname and conrelid = t.tbl::regclass and pg_get_constraintdef(oid) like '%''copilot''%'
    ) then
      continue;
    end if;
    execute format('alter table %s drop constraint if exists %I', t.tbl, t.conname);
    execute format('alter table %s add constraint %I check (%s) not valid', t.tbl, t.conname, t.def);
  end loop;
end
$$;

comment on column public.ai_usage_logs.engine is
  'What did the thinking (730, 737): ours (our models through the Gateway), chatgpt_plan, claude_code, codex, copilot, local.';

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
    if v in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'copilot', 'local') then new.engine := v; end if;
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
    if v in ('ours', 'chatgpt_plan', 'claude_code', 'codex', 'copilot', 'local') then new.fell_back_from := v; end if;
  end if;
  return new;
end
$function$;

commit;

-- The three checks that were valid before are validated again (each its own
-- statement, outside the transaction above: SHARE UPDATE EXCLUSIVE only).
alter table public.ai_job_setting validate constraint ai_job_setting_engine_check;
alter table public.ai_job_setting validate constraint ai_job_setting_device_check;
alter table public.ai_job_wait validate constraint ai_job_wait_engine_check;

notify pgrst, 'reload schema';

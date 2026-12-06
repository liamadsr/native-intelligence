-- ============================================================
-- 734: background jobs on the person's own coding agent
--      (docs/plans/models-and-jobs.md, phase 5)
-- ============================================================
-- NUMBER: 734 is the first free number after this branch's newest (733) when
-- this was written. Re-list main's migrations before merging, and renumber
-- (the file, this line and src/lib/ai/jobs/__tests__/migration-734.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: 729, 730, 731, 732 and 733 first (the job settings name the
-- computer, the usage rows carry the engine, the computer's asks are 731's
-- table, a run waits in 732's table). Apply this BEFORE rolling out the code
-- that writes it. That code also works without it: no computer is offered for
-- background jobs (user_device.background_agents isn't there), the ask is
-- refused, and a job saved with its own agent runs on our models.
--
-- What it does:
--   1. local_agent_session: a third mode, `background`: a server background
--      job (the Dreamer, a helper's work run) handed to the person's own
--      coding agent on their computer, unattended and restricted (our tools
--      only, over our MCP server; no shell, no files, no folder of theirs: an
--      empty scratch folder the desktop makes per job). Such a session has no
--      folder, and only such a session has none (folder_id is nullable now,
--      with a check). `agent_run_id` names the work run it drives. The mode
--      check is re-created under its own name (410's inline check), NOT VALID:
--      no existing row is read (every one is 'read' or 'edit').
--   2. user_device.background_agents: the coding agents the person said yes
--      to, ON THAT COMPUTER, for background jobs (its app's heartbeat says
--      it; only the computer's own native confirm changes it). A JSON array
--      of worker ids, size-checked.
--   3. local_model_request: a second kind of ask, `background_agent`: the
--      page asking the computer to allow (or no longer allow) one coding
--      agent for background jobs. `server` then holds the worker id, `allow`
--      the ask, and `model` is null. 731's rows are `local_model`.
--   4. agent_run.own_agent_device_id and own_agent_session_id: the computer
--      whose coding agent runs this work run, and its session. Null: it runs
--      on the server.
--   5. A trigger on local_agent_session: a new live background session is
--      refused (OWN_AGENT_FULL) when the person's computer already has two,
--      decided under a per-person-and-computer lock so two dispatches can't
--      both take the last place.
--
-- 729's, 730's and 732's checks on engine, place, payer and fell_back_from
-- already take claude_code, device and own_agent: nothing to widen.
--
-- Additive but for two things on local_agent_session: folder_id loses NOT
-- NULL (only a background session may leave it empty, by the new check) and
-- the mode check is re-created with the new value. No row is written or
-- changed.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. local_agent_session: mode 'background', no folder, its work run ----------

alter table public.local_agent_session alter column folder_id drop not null;

do $$
declare
  def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
    where conname = 'local_agent_session_mode_check' and conrelid = 'public.local_agent_session'::regclass;
  if def is null or position('background' in def) = 0 then
    alter table public.local_agent_session drop constraint if exists local_agent_session_mode_check;
    alter table public.local_agent_session add constraint local_agent_session_mode_check
      check (mode in ('read', 'edit', 'background')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'local_agent_session_background_folder_check' and conrelid = 'public.local_agent_session'::regclass) then
    -- A background session has no folder of the person's, and only it has none.
    alter table public.local_agent_session add constraint local_agent_session_background_folder_check
      check ((mode = 'background') = (folder_id is null)) not valid;
  end if;
end $$;

alter table public.local_agent_session add column if not exists agent_run_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'local_agent_session_agent_run_id_fkey' and conrelid = 'public.local_agent_session'::regclass) then
    alter table public.local_agent_session add constraint local_agent_session_agent_run_id_fkey
      foreign key (agent_run_id) references public.agent_run (id) on delete set null;
  end if;
end $$;

create index if not exists local_agent_session_agent_run_idx
  on public.local_agent_session (agent_run_id) where agent_run_id is not null;

comment on column public.local_agent_session.agent_run_id is
  'Mode background (734): the work run this session drives on the person''s own coding agent. Its finish settles the run. Null otherwise.';

-- 2. user_device.background_agents ---------------------------------------------

alter table public.user_device add column if not exists background_agents jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_device_background_agents_check') then
    alter table public.user_device
      add constraint user_device_background_agents_check check (
        background_agents is null
        or (jsonb_typeof(background_agents) = 'array'
            and jsonb_array_length(background_agents) <= 16
            and pg_column_size(background_agents) <= 2048)
      ) not valid;
  end if;
end $$;

comment on column public.user_device.background_agents is
  'Models-and-jobs phase 5 (734): the coding agents (worker ids) the person allowed, on this computer''s own confirm, to run background jobs here. Written by the heartbeat only. Null: not said.';

-- 3. local_model_request: kind and allow ----------------------------------------

alter table public.local_model_request add column if not exists kind text not null default 'local_model';
alter table public.local_model_request add column if not exists allow boolean;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'local_model_request_kind_check' and conrelid = 'public.local_model_request'::regclass) then
    alter table public.local_model_request add constraint local_model_request_kind_check
      check (kind in ('local_model', 'background_agent'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'local_model_request_background_check' and conrelid = 'public.local_model_request'::regclass) then
    -- A model change carries no allow; a background ask names one worker and an allow, never a model.
    alter table public.local_model_request add constraint local_model_request_background_check
      check (
        (kind = 'local_model' and allow is null)
        or (kind = 'background_agent' and allow is not null and model is null and server ~ '^[a-z][a-z0-9-]{0,39}$')
      );
  end if;
end $$;

comment on column public.local_model_request.kind is
  'Models-and-jobs (734): `local_model` (731: change the computer''s local model) or `background_agent` (allow or stop one coding agent running background jobs there; `server` holds the worker id).';

-- 4. agent_run: the computer whose own agent runs it -------------------------------

alter table public.agent_run add column if not exists own_agent_device_id uuid;
alter table public.agent_run add column if not exists own_agent_session_id uuid;

comment on column public.agent_run.own_agent_device_id is
  'The computer whose own coding agent runs this work run (734), in a background session (own_agent_session_id). Null: it runs on the server.';

-- 5. At most two live background jobs per person and computer, atomically -------
--    (src/lib/agent-run/own-agent-run.ts OWN_AGENT_JOBS_PER_COMPUTER_MAX). The
--    count and the insert are one decision: a lock per person and computer for
--    the inserting transaction (627's pattern), then the count, which reads
--    every row committed before the lock was taken. Two dispatches at the same
--    moment can't both take the last place. Only new background rows are
--    checked: a status change never adds a live job.

create or replace function public.local_agent_session_background_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  live int;
begin
  if new.mode is distinct from 'background'
     or new.status not in ('queued', 'starting', 'running', 'waiting', 'interrupted') then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('local_agent_background:' || new.user_id::text || ':' || new.device_id::text, 0));
  select count(*) into live
    from public.local_agent_session s
   where s.user_id = new.user_id
     and s.device_id = new.device_id
     and s.mode = 'background'
     and s.status in ('queued', 'starting', 'running', 'waiting', 'interrupted');
  if live >= 2 then
    raise exception 'OWN_AGENT_FULL: this computer is already running 2 background jobs'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function public.local_agent_session_background_cap() from public, anon, authenticated;

drop trigger if exists local_agent_session_background_cap on public.local_agent_session;
create trigger local_agent_session_background_cap
  before insert on public.local_agent_session
  for each row execute function public.local_agent_session_background_cap();

notify pgrst, 'reload schema';

commit;

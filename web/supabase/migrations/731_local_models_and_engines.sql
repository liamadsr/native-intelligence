-- ============================================================
-- 731: what each computer runs models on, and asking it to change
--      (docs/plans/models-and-jobs.md, phase 2: the Engines tab)
-- ============================================================
-- NUMBER: 731 is the first free number after 730 when this was written (729
-- and 730 are this branch's, not yet applied). Re-list main's migrations
-- before merging, and renumber (the file, this line and
-- src/lib/ai/jobs/__tests__/migration-731*.test.ts) if main took it.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ORDER: either way round. Before it, the code that reads it finds nothing:
-- the Engines tab shows no local models for a computer and offers no change
-- (src/lib/local-agent/local-models.ts reads the column and the table
-- best-effort), and a heartbeat's local models are dropped, never the beat.
-- After it with older code, nothing reads or writes either.
--
-- What it does:
--   1. user_device.local_models: what the computer's app last said of its
--      model servers (local_models_list), copied by the heartbeat: each
--      server's kind, address, whether it answers, its models' NAMES (labels
--      only: nothing is ever sent to them from here), whether the person
--      added it, and the one chosen. Null: the app didn't say (an older one).
--   2. public.local_model_request: Settings asking a computer to change its
--      local model. The page can only ask: the computer's app shows a native
--      confirm naming the server and the model, and only the person's yes
--      there changes anything. A row is the ask and its answer, nothing
--      more. The person reads their own; only the service role writes.
--   3. ai_usage_own_key_fallbacks(since): for admins only (the service
--      role), the calls on a vendor we hold our own key for that were billed
--      to the Gateway's credits instead, per vendor (the durable form of
--      src/lib/ai/auth.ts checkOwnKeyBilling's warning). Reads 730's payer
--      column; before 730 it can't be created, so apply 730 first.
--
-- Additive only.

begin;

SET LOCAL lock_timeout = '5s';

alter table public.user_device
  add column if not exists local_models jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_device_local_models_check') then
    alter table public.user_device
      add constraint user_device_local_models_check check (
        local_models is null
        or (jsonb_typeof(local_models) = 'object' and pg_column_size(local_models) <= 32768)
      ) not valid;
  end if;
end
$$;

comment on column public.user_device.local_models is
  'Models-and-jobs phase 2 (731): the computer''s model servers as its app last said (local_models_list): kind, address, answering, model names (labels only), added by the person, and the one chosen. Written by the heartbeat only. Null: not said.';

create table if not exists public.local_model_request (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  -- `ollama` / `lmstudio` (a server the app found itself), an address the
  -- person typed (http://<host>:<port>, checked again on the computer), or
  -- `relay` (back to Native Intelligence's models).
  server text not null check (char_length(server) between 1 and 200),
  model text check (model is null or char_length(model) between 1 and 256),
  status text not null default 'pending'
    check (status in ('pending', 'delivered', 'confirmed', 'declined', 'failed', 'expired')),
  -- The computer's sentence when it failed.
  message text check (message is null or char_length(message) <= 500),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  constraint local_model_request_device_fkey foreign key (user_id, device_id)
    references public.user_device (user_id, id) on delete cascade
);

create index if not exists local_model_request_device_pending_idx
  on public.local_model_request (user_id, device_id, created_at)
  where status in ('pending', 'delivered');

comment on table public.local_model_request is
  'Models-and-jobs phase 2 (731): Settings asking a computer to change its local model. Only the person''s yes in the computer''s native confirm changes anything; a row is the ask and its answer. Written only by the service role; the person reads their own.';

alter table public.local_model_request enable row level security;

drop policy if exists local_model_request_select_own on public.local_model_request;
create policy local_model_request_select_own on public.local_model_request
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.local_model_request from public, anon, authenticated;
grant select on table public.local_model_request to authenticated;
grant all on table public.local_model_request to service_role;

create or replace function public.ai_usage_own_key_fallbacks(p_since timestamptz, p_vendors text[])
returns table (vendor text, own_key_calls bigint, credit_calls bigint, credit_cost_usd numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with seen as (
    select lower(split_part(regexp_replace(l.model, '^gateway/', ''), '/', 1)) as v, l.payer, l.estimated_cost_usd
    from public.ai_usage_logs l
    where l.created_at >= p_since
      and l.payer in ('own_key', 'credits')
      and position('/' in regexp_replace(l.model, '^gateway/', '')) > 1
  )
  select r.v,
         count(*) filter (where r.payer = 'own_key'),
         count(*) filter (where r.payer = 'credits'),
         coalesce(sum(r.estimated_cost_usd) filter (where r.payer = 'credits'), 0)
  from seen r
  where r.v = any (p_vendors)
  group by r.v
$function$;

revoke all on function public.ai_usage_own_key_fallbacks(timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.ai_usage_own_key_fallbacks(timestamptz, text[]) to service_role;

notify pgrst, 'reload schema';

commit;

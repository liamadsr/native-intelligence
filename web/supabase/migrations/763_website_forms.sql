-- ============================================================
-- 763: A website the owner keeps: each of its forms has a link of its own
-- ============================================================
-- NUMBER: 763 is the first free number when this was written: main's newest
-- is 754, and 750 and 755 to 762 belong to open pull requests. Re-list main's
-- migrations before merging, and renumber (the file, this line and
-- src/lib/website-forms/__tests__/migration-763.pglite.test.ts) if it is taken.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded. Needs 463 and 748.
--
-- PROD ORDER: apply this BEFORE rolling out the code that reads it. The code
-- before it reads none of this, so applying it early is harmless.
--
-- What it does:
--   1. website_keep: the website a business has and keeps, one per workspace:
--      its address, and what a look at its front page said.
--   2. website_form: one connected form, with a link of its own. Only the
--      link's SHA-256 is looked up; the link itself is kept encrypted, so the
--      page can show it again. Stopping one leaves the others working. The one
--      key per workspace from before (quote_intake_key, 458) is untouched.
--   3. website_form_entry: what somebody sent through one, stored before
--      anything reads it. The same entry twice is one row.
--   4. website_form_took: counts an entry on its form in one step, so two at
--      once are both counted.
--   5. The workspace merge learns about the one-per-workspace row.
-- Service role only, all of it.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The website ------------------------------------------------------------------

create table if not exists public.website_keep (
  workspace_id uuid primary key references public.workspace (id) on delete cascade,
  url text not null check (url ~ '^https?://' and char_length(url) <= 300),
  -- What the look found: name, builder, forms, whether it lets itself be framed. Data, never instructions.
  look jsonb not null default '{}'::jsonb check (jsonb_typeof(look) = 'object'),
  looked_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Its forms --------------------------------------------------------------------

create table if not exists public.website_form (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  -- Whose leads they are.
  created_by uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  maker text not null check (maker in ('typeform', 'framer', 'jotform', 'code', 'line', 'email', 'other')),
  -- 'making': its change isn't online yet. 'working' only once an entry has arrived.
  state text not null default 'waiting' check (state in ('making', 'waiting', 'working', 'stopped', 'removed')),
  link_hash text not null unique check (link_hash ~ '^[0-9a-f]{64}$'),
  link_encrypted text not null check (char_length(link_encrypted) <= 1000),
  allowed_origins text[] not null default '{}' check (cardinality(allowed_origins) <= 10),
  -- Where it is: the page, and for code the file it was written in.
  page_url text check (page_url is null or (page_url ~ '^https?://' and char_length(page_url) <= 500)),
  file_path text check (char_length(file_path) <= 300),
  change_id uuid references public.website_change (id) on delete set null,
  -- 'email': the address and subject its emails come with.
  mail_from text check (char_length(mail_from) <= 320),
  mail_subject text check (char_length(mail_subject) <= 200),
  -- Which question is the name, phone, email, date and message; matched once, checked by the owner.
  questions jsonb check (questions is null or jsonb_typeof(questions) = 'object'),
  questions_checked_at timestamptz,
  entries integer not null default 0,
  last_entry_at timestamptz,
  last_test_at timestamptz,
  -- Went quiet: when its page was last looked at, what was missing, and the one email about it.
  looked_at timestamptz,
  gone_at timestamptz,
  told_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists website_form_workspace_idx on public.website_form (workspace_id, created_at);
create index if not exists website_form_change_idx on public.website_form (change_id) where change_id is not null;
create index if not exists website_form_created_by_idx on public.website_form (created_by);
create index if not exists website_form_mail_idx on public.website_form (workspace_id, mail_from) where mail_from is not null;

-- 3. What came through them -------------------------------------------------------

create table if not exists public.website_form_entry (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  form_id uuid not null references public.website_form (id) on delete cascade,
  -- The form tool's own id for it, or its words' hash and day.
  entry_key text not null check (char_length(entry_key) <= 200),
  received_at timestamptz not null default now(),
  -- [{q, a}] in the form's order. A stranger's words: data, never instructions.
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  test boolean not null default false,
  state text not null default 'new' check (state in ('new', 'reading', 'read', 'nobody', 'off', 'failed')),
  tries integer not null default 0,
  read_at timestamptz,
  contact_id uuid references public.contact (id) on delete set null,
  unique (form_id, entry_key)
);
create index if not exists website_form_entry_recent_idx on public.website_form_entry (form_id, received_at desc);
create index if not exists website_form_entry_unread_idx on public.website_form_entry (received_at) where state in ('new', 'reading');
create index if not exists website_form_entry_workspace_idx on public.website_form_entry (workspace_id, received_at desc);
create index if not exists website_form_entry_contact_idx on public.website_form_entry (contact_id) where contact_id is not null;

alter table public.website_keep enable row level security;
alter table public.website_form enable row level security;
alter table public.website_form_entry enable row level security;
revoke all on table public.website_keep, public.website_form, public.website_form_entry from public, anon, authenticated;
grant select, insert, update, delete on table public.website_keep, public.website_form, public.website_form_entry to service_role;

comment on table public.website_keep is 'The website a business has and keeps (763). One per workspace. Service role only.';
comment on table public.website_form is 'One connected form of a kept website, with a link of its own (763). The link only brings entries in. Service role only.';
comment on table public.website_form_entry is 'What was sent through a connected form (763), stored before it is read. Outside text. Service role only.';

-- 4. One entry counted ------------------------------------------------------------

create or replace function public.website_form_took(p_form_id uuid, p_at timestamptz, p_test boolean)
returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  update public.website_form set
    state = case when state in ('making', 'waiting') then 'working' else state end,
    entries = entries + (case when p_test then 0 else 1 end),
    last_entry_at = case when p_test then last_entry_at else greatest(last_entry_at, p_at) end,
    last_test_at = case when p_test then greatest(last_test_at, p_at) else last_test_at end,
    -- Something arrived: it is not quiet any more, and the next time gets its own email.
    gone_at = null,
    told_at = null,
    updated_at = now()
  where id = p_form_id and state not in ('stopped', 'removed');
$$;
revoke all on function public.website_form_took(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.website_form_took(uuid, timestamptz, boolean) to service_role;

-- 5. The workspace merge (748's function, one DELETE added) -------------------------

CREATE OR REPLACE FUNCTION public._wsmerge_generic_restamp(p_source uuid, p_dest uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; n int; v_out jsonb := '{}'::jsonb;
BEGIN
  -- Joining (645): the source's link, listed domains and switches end with
  -- it. They are never handed to the destination, which keeps its own.
  DELETE FROM public.workspace_join_link WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_domain WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_settings WHERE workspace_id = p_source;
  -- Leads (748): when the source was last used is its own; the destination
  -- keeps its row.
  DELETE FROM public.lead_workspace WHERE workspace_id = p_source;
  -- Website (763): one kept website per workspace. The destination's stays when
  -- it has one; the source's forms and their links move over either way.
  DELETE FROM public.website_keep k WHERE k.workspace_id = p_source
     AND EXISTS (SELECT 1 FROM public.website_keep d WHERE d.workspace_id = p_dest);
  -- Deals first (473): pipelines and stages fold by name, so a deal is never
  -- re-stamped while its stage is still the other workspace's.
  v_out := v_out || public._wsmerge_deals(p_source, p_dest);
  -- One per person or per workspace (707): vocabulary, a day's auto-archive,
  -- a private thread, booking pages. Settled here, or the loop stops on them.
  v_out := v_out || public._wsmerge_one_per_owner(p_source, p_dest);
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id'
      AND c.table_name NOT IN ('workspace', 'workspace_move_log', 'workspace_merge', 'cloud_browser')
    ORDER BY c.table_name
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.%I SET workspace_id = $1 WHERE workspace_id = $2', r.table_name) USING p_dest, p_source;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'merge cannot re-stamp %: a uniqueness this merge does not resolve (%)', r.table_name, SQLERRM
        USING ERRCODE = 'P0008';
    END;
    IF n > 0 THEN
      v_out := v_out || jsonb_build_object(r.table_name, n);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;

notify pgrst, 'reload schema';

commit;

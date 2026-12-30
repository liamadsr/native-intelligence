-- ============================================================
-- 755: customers' own websites, made and hosted by us (the Website page)
-- ============================================================
-- NUMBER: main's newest is 754. Re-list main's migrations before merging, and renumber (this file, this
-- line and src/lib/sites/__tests__/migration-755.pglite.test.ts) if main took
-- 755 meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: apply this BEFORE rolling out the code that reads it.
--
-- Not 463's website_site, a site the business already has in a repository.
--
--   1. customer_site          one per workspace: the draft (pages as data,
--                             never HTML), the change waiting for a yes, what
--                             the owner told us, its address and state.
--   2. customer_site_version  each version that went online, whole and never
--                             changed, so going back is one write at the host.
--   3. customer_site_event    each time it was made, changed, went online or
--                             came off: who said yes, how, and how long it took.
--   4. customer_site_photo    the owner's photos, re-encoded, in a private bucket.
--   5. customer_site_request  one row per form post, by the post's own id, so
--                             a post handed over twice is one lead and one text.
--   6. customer_site_report   "Report this page". Read by our admins only.
--   7. customer_site_link     /w/<code>: look at the draft and add photos,
--                             without signing in. The code's SHA-256 only.
--   8. customer_site_closing  addresses the host has yet to confirm closed. A
--                             deleted site leaves its own here, whoever or
--                             whatever deleted it.
--   9. A workspace merge where both have a website refuses (P0008).
--
-- Workspace members read 1 to 4 of their own workspace. 5 to 8 are the
-- server's. Only the server writes any of them.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The site -----------------------------------------------------------------

create table if not exists public.customer_site (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  -- Who hears about its requests and says yes. When their account goes, the
  -- business keeps its site and the app picks who owns the business now.
  owner_user_id uuid references auth.users (id) on delete set null,
  status text not null default 'new' check (status in ('new', 'making', 'draft', 'online', 'offline', 'taken_down')),
  -- Its name in the free address: <address>.<SITES_DOMAIN>.
  address text not null check (address ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'),
  -- Where it starts from. Only 'new' today; a copy of a site they have gets its own word here.
  origin text not null default 'new' check (origin in ('new')),
  told jsonb not null default '[]'::jsonb check (jsonb_typeof(told) = 'array'),
  draft jsonb check (draft is null or pg_column_size(draft) < 200000),
  draft_hash text check (draft_hash ~ '^[0-9a-f]{64}$'),
  change jsonb,
  making jsonb,
  -- Why this draft can't go online, as our check found it.
  stop jsonb,
  live_version_id uuid,
  -- The last day of the line on top of what is online: it comes down after it.
  live_notice_until date,
  -- A yes whose upload failed: tried again until it is online or the draft changes.
  retry jsonb,
  approval_id uuid references public.tool_approval (id) on delete set null,
  -- Held while a version goes online, so two yeses put up one.
  publishing_at timestamptz,
  taken_down_at timestamptz,
  taken_down_reason text check (char_length(taken_down_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_site_workspace_key unique (workspace_id),
  constraint customer_site_address_key unique (address),
  constraint customer_site_draft_hash check ((draft is null) = (draft_hash is null))
);
create index if not exists customer_site_owner_idx on public.customer_site (owner_user_id);
create index if not exists customer_site_approval_idx on public.customer_site (approval_id) where approval_id is not null;
create index if not exists customer_site_making_idx on public.customer_site (updated_at) where status = 'making';
create index if not exists customer_site_failed_idx on public.customer_site (updated_at) where retry is not null;
create index if not exists customer_site_notice_idx on public.customer_site (live_notice_until) where live_notice_until is not null;

-- 2. Its versions ---------------------------------------------------------------

create table if not exists public.customer_site_version (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  number integer not null check (number > 0),
  title text not null check (char_length(title) between 1 and 120),
  content jsonb not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  -- How the owner said yes the last time it went online.
  said_yes text not null check (said_yes in ('app', 'text', 'chat', 'auto')),
  online_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customer_site_version_number_key unique (site_id, number),
  constraint customer_site_version_content_key unique (site_id, content_hash)
);
create index if not exists customer_site_version_workspace_idx on public.customer_site_version (workspace_id);

alter table public.customer_site drop constraint if exists customer_site_live_version_fkey;
alter table public.customer_site add constraint customer_site_live_version_fkey
  foreign key (live_version_id) references public.customer_site_version (id) on delete set null;
create index if not exists customer_site_live_version_idx on public.customer_site (live_version_id) where live_version_id is not null;

-- 3. What happened to it ----------------------------------------------------------

create table if not exists public.customer_site_event (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  kind text not null check (kind in ('made', 'changed', 'failed', 'online', 'offline', 'taken_down', 'put_back')),
  version_id uuid references public.customer_site_version (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  said_yes text check (said_yes in ('app', 'text', 'chat', 'auto')),
  took_ms integer check (took_ms >= 0),
  created_at timestamptz not null default now()
);
create index if not exists customer_site_event_site_idx on public.customer_site_event (site_id, kind, created_at desc);
create index if not exists customer_site_event_workspace_idx on public.customer_site_event (workspace_id);
create index if not exists customer_site_event_version_idx on public.customer_site_event (version_id) where version_id is not null;
create index if not exists customer_site_event_user_idx on public.customer_site_event (user_id) where user_id is not null;

-- 4. Its photos -------------------------------------------------------------------

create table if not exists public.customer_site_photo (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  path text not null,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  color text check (color ~ '^#[0-9a-f]{6}$'),
  -- What the owner says is on it.
  note text check (char_length(note) <= 160),
  created_at timestamptz not null default now()
);
create index if not exists customer_site_photo_site_idx on public.customer_site_photo (site_id, created_at);
create index if not exists customer_site_photo_workspace_idx on public.customer_site_photo (workspace_id);

-- At most 30 (SITE_LIMITS.photos), counted one insert at a time.
create or replace function public.customer_site_photo_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.customer_site s where s.id = new.site_id for update;
  if (select count(*) from public.customer_site_photo p where p.site_id = new.site_id) >= 30 then
    raise exception 'This website has all the photos it can hold' using errcode = 'P0010';
  end if;
  return new;
end;
$$;
revoke all on function public.customer_site_photo_limit() from public, anon, authenticated;
drop trigger if exists customer_site_photo_limit on public.customer_site_photo;
create trigger customer_site_photo_limit
  before insert on public.customer_site_photo
  for each row execute function public.customer_site_photo_limit();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('customer-sites', 'customer-sites', false, 12582912, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 5. Its form's posts ---------------------------------------------------------------

create table if not exists public.customer_site_request (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  post_id text not null check (post_id ~ '^[0-9a-f]{32}$'),
  sent_at timestamptz not null,
  received_at timestamptz not null default now(),
  -- The app was away when it was sent, and the host kept it.
  late boolean not null default false,
  quote_id uuid references public.customer_quote (id) on delete set null,
  contact_id uuid references public.contact (id) on delete set null,
  -- The one text to the owner: claimed here before it is sent.
  text_claimed_at timestamptz,
  constraint customer_site_request_post_key unique (site_id, post_id)
);
create index if not exists customer_site_request_workspace_idx on public.customer_site_request (workspace_id, received_at desc);
create index if not exists customer_site_request_untold_idx on public.customer_site_request (received_at) where text_claimed_at is null;
create index if not exists customer_site_request_quote_idx on public.customer_site_request (quote_id) where quote_id is not null;
create index if not exists customer_site_request_contact_idx on public.customer_site_request (contact_id) where contact_id is not null;

-- 6. Reports ---------------------------------------------------------------------------

create table if not exists public.customer_site_report (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  version_id uuid references public.customer_site_version (id) on delete set null,
  -- 'visitor': the footer's link. 'owner': "This is a mistake" on a stopped version.
  from_who text not null check (from_who in ('visitor', 'owner')),
  reason text not null check (char_length(reason) between 1 and 40),
  words text check (char_length(words) <= 1000),
  contact text check (char_length(contact) <= 200),
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists customer_site_report_open_idx on public.customer_site_report (created_at desc) where settled_at is null;
create index if not exists customer_site_report_site_idx on public.customer_site_report (site_id, created_at desc);
create index if not exists customer_site_report_version_idx on public.customer_site_report (version_id) where version_id is not null;

-- 7. The link that needs no sign-in --------------------------------------------------------

create table if not exists public.customer_site_link (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists customer_site_link_site_idx on public.customer_site_link (site_id);
create index if not exists customer_site_link_created_by_idx on public.customer_site_link (created_by);

-- 8. Lines at the host to close ----------------------------------------------------------------

-- No foreign key: a row outlives its site, which is the point.
create table if not exists public.customer_site_closing (
  address text not null,
  site_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (address, site_id)
);
create index if not exists customer_site_closing_created_idx on public.customer_site_closing (created_at);

create or replace function public.customer_site_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.customer_site_closing (address, site_id) values (old.address, old.id)
  on conflict (address, site_id) do update set created_at = now();
  return old;
end;
$$;
revoke all on function public.customer_site_deleted() from public, anon, authenticated;
drop trigger if exists customer_site_deleted on public.customer_site;
create trigger customer_site_deleted
  after delete on public.customer_site
  for each row execute function public.customer_site_deleted();

-- Who reads and writes ----------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['customer_site', 'customer_site_version', 'customer_site_event', 'customer_site_photo',
                           'customer_site_request', 'customer_site_report', 'customer_site_link', 'customer_site_closing'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
  foreach t in array array['customer_site', 'customer_site_version', 'customer_site_event', 'customer_site_photo'] loop
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (exists (select 1 from public.member m where m.workspace_id = %I.workspace_id and m.user_id = (select auth.uid())))',
      t || '_member_select', t, t);
  end loop;
end;
$$;

-- 9. A workspace merge --------------------------------------------------------------------------

create or replace function public.customer_site_merge_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.workspace_id is distinct from old.workspace_id
     and exists (select 1 from public.customer_site d where d.workspace_id = new.workspace_id and d.id <> old.id) then
    raise exception 'Both workspaces have a website' using errcode = 'P0008';
  end if;
  return new;
end;
$$;
revoke all on function public.customer_site_merge_check() from public, anon, authenticated;
drop trigger if exists customer_site_merge_check on public.customer_site;
create trigger customer_site_merge_check
  before update of workspace_id on public.customer_site
  for each row execute function public.customer_site_merge_check();

comment on table public.customer_site is
  'A customer''s own website, made and hosted by us (755), one per workspace: pages as data. The server writes.';
comment on table public.customer_site_version is
  'A version of a customer''s website that went online (755): whole, never changed.';
comment on table public.customer_site_request is
  'One post of a customer website''s form (755): one lead, one text, however often it is handed over.';

notify pgrst, 'reload schema';

commit;

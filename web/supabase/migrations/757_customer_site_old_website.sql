-- ============================================================
-- 757: a customer's new website, made from the one they have
-- ============================================================
-- NUMBER: goes after 755 (the website itself); 756 is another open branch's.
-- Re-list main's migrations before merging, and renumber (this file, this line
-- and src/lib/sites/__tests__/migration-757.pglite.test.ts) if main took 757.
--
-- HOW TO APPLY: as 755: piped into psql in the database container,
-- `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its own
-- begin/commit). Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: 755, then this, then the code that reads it.
--
--   1. customer_site_import       one reading of an old website: where it is,
--                                 how far it is, what was found, what the
--                                 owner ticked and when.
--   2. customer_site_import_page  each page it knows of, and its words.
--   3. customer_site_proof        a website the owner showed is theirs.
--                                 Nothing made from an old website goes
--                                 online without one (src/lib/sites/publish.ts).
--
-- All three are the server's: what is on somebody's page is outside text.

begin;

SET LOCAL lock_timeout = '5s';

alter table public.customer_site drop constraint if exists customer_site_origin_check;
alter table public.customer_site add constraint customer_site_origin_check check (origin in ('new', 'copy'));

alter table public.customer_site_event drop constraint if exists customer_site_event_kind_check;
alter table public.customer_site_event add constraint customer_site_event_kind_check
  check (kind in ('made', 'changed', 'failed', 'online', 'offline', 'taken_down', 'put_back', 'read', 'code'));

create table if not exists public.customer_site_import (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  url text not null check (char_length(url) <= 2048),
  host text not null check (char_length(host) between 3 and 253),
  -- looked: the front page only. aside: "Not now". used: a website was made from it.
  state text not null default 'looked' check (state in ('looked', 'reading', 'found', 'blocked', 'down', 'aside', 'used')),
  look jsonb not null default '{}'::jsonb,
  -- Its robots.txt as it was at the look: what may be read.
  robots text check (robots is null or char_length(robots) <= 200000),
  found jsonb check (found is null or pg_column_size(found) < 1000000),
  -- What the owner kept, whose photos, and when they said so.
  chosen jsonb,
  -- The run that may write; Stop takes it away.
  run_id uuid,
  started_at timestamptz,
  -- An old website that doesn't answer is asked again after this.
  retry_at timestamptz,
  tries integer not null default 0,
  -- A code sent to an address at the domain: its SHA-256, until when, tries left.
  code jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_site_import_site_idx on public.customer_site_import (site_id, created_at desc);
create index if not exists customer_site_import_created_by_idx on public.customer_site_import (created_by) where created_by is not null;
create index if not exists customer_site_import_retry_idx on public.customer_site_import (retry_at) where retry_at is not null;

create table if not exists public.customer_site_import_page (
  import_id uuid not null references public.customer_site_import (id) on delete cascade,
  n integer not null check (n >= 0),
  url text not null check (char_length(url) <= 2048),
  title text not null default '' check (char_length(title) <= 200),
  -- left: known and not read (a blog post, a page past the limit).
  state text not null default 'waiting' check (state in ('waiting', 'read', 'thin', 'failed', 'left')),
  kind text not null default 'page' check (kind in ('page', 'post', 'file')),
  -- What it has, in a few words, for the list while it reads.
  line text not null default '' check (char_length(line) <= 200),
  data jsonb check (data is null or pg_column_size(data) < 400000),
  read_at timestamptz,
  primary key (import_id, n),
  constraint customer_site_import_page_url_key unique (import_id, url)
);

create table if not exists public.customer_site_proof (
  site_id uuid not null references public.customer_site (id) on delete cascade,
  domain text not null check (char_length(domain) between 3 and 253),
  -- builder: they signed in to the tool it is made with. google: it is in their own Search Console. email: a code sent to an address at it.
  kind text not null check (kind in ('builder', 'google', 'email')),
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (site_id, domain)
);
create index if not exists customer_site_proof_user_idx on public.customer_site_proof (user_id) where user_id is not null;

do $$
declare
  t text;
begin
  foreach t in array array['customer_site_import', 'customer_site_import_page', 'customer_site_proof'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end;
$$;

comment on table public.customer_site_import is
  'One reading of a website the business already had (757), to make its new one from. The server only.';
comment on table public.customer_site_proof is
  'A website the owner showed is theirs (757): needed before anything made from it goes online.';

notify pgrst, 'reload schema';

commit;

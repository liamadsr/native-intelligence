-- ============================================================
-- 758: a customer's website at an address they own
-- ============================================================
-- NUMBER: goes after 757. Re-list main's migrations before merging, and
-- renumber (this file, this line and
-- src/lib/sites/__tests__/migration-758.pglite.test.ts) if main took 758.
--
-- HOW TO APPLY: as 755: piped into psql in the database container,
-- `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its own
-- begin/commit). Safe to run twice: every statement is guarded.
--
-- ⛔ PROD ORDER: 755, 757, then this, then the code that reads it.
--
--   1. customer_site_domain        the address of their own a site uses: which
--                                  name, what its DNS said last, where its
--                                  old links lead.
--   2. customer_site_domain_gone   names to let go of at the host and at the
--                                  certificate service, also after the site
--                                  itself was deleted.
--   and one more way to show whose a domain is (customer_site_proof).
--
-- Both are the server's: the Website page reads them through its route.

begin;

SET LOCAL lock_timeout = '5s';

-- They changed the domain's lines after asking for it here, which nobody else can: that shows it is theirs.
alter table public.customer_site_proof drop constraint if exists customer_site_proof_kind_check;
alter table public.customer_site_proof add constraint customer_site_proof_kind_check check (kind in ('builder', 'google', 'email', 'address'));

create table if not exists public.customer_site_domain (
  -- One address of their own per site.
  site_id uuid primary key references public.customer_site (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  -- The name visitors end up on: www.fernhill.example, or shop.fernhill.example.
  host text not null check (host = lower(host) and char_length(host) between 4 and 253),
  -- The same without www, which sends them on. Null for another name under a domain.
  bare text check (bare is null or (bare = lower(bare) and char_length(bare) between 3 and 253)),
  -- waiting: its lines aren't changed yet. on: people get there. broken: they did, and don't now.
  state text not null default 'waiting' check (state in ('waiting', 'on', 'broken')),
  why text check (why is null or why in ('lines', 'expired', 'certificate')),
  -- A line only the owner of the domain can add, asked for when the name could be somebody else's.
  proof_code text check (proof_code is null or char_length(proof_code) <= 80),
  proved_at timestamptz,
  -- What was read in the public records: who it was bought from, who keeps its lines, until when it is paid.
  registrar text check (registrar is null or char_length(registrar) <= 120),
  lines_at text check (lines_at is null or char_length(lines_at) <= 120),
  expires_at timestamptz,
  seen jsonb not null default '{}'::jsonb,
  -- Where its email went before anything changed.
  mail jsonb,
  -- Its id at the certificate service (Cloudflare), when there is one.
  certificate_id text,
  -- The old website's addresses, and the page each one leads to now (null: "This page is gone").
  links jsonb not null default '{}'::jsonb check (pg_column_size(links) < 200000),
  -- What the old website said that it didn't when it was read.
  changed jsonb,
  -- What the host was last told, so a change it missed is told again.
  told_host text,
  checked_at timestamptz,
  next_check_at timestamptz,
  on_at timestamptz,
  broken_at timestamptz,
  -- When they were told that the old website can go.
  said_stop_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A name works for one site. Two may ask for it: the one its owner points wins.
create unique index if not exists customer_site_domain_host_key on public.customer_site_domain (host) where state <> 'waiting';
create index if not exists customer_site_domain_asked_idx on public.customer_site_domain (host);
create index if not exists customer_site_domain_check_idx on public.customer_site_domain (next_check_at) where next_check_at is not null;
create index if not exists customer_site_domain_created_by_idx on public.customer_site_domain (created_by) where created_by is not null;

create table if not exists public.customer_site_domain_gone (
  host text not null,
  site_id uuid not null,
  bare text,
  certificate_id text,
  created_at timestamptz not null default now(),
  primary key (host, site_id)
);

create or replace function public.customer_site_domain_let_go()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.customer_site_domain_gone (host, site_id, bare, certificate_id)
  values (old.host, old.site_id, old.bare, old.certificate_id)
  on conflict (host, site_id) do update set bare = excluded.bare, certificate_id = coalesce(excluded.certificate_id, public.customer_site_domain_gone.certificate_id), created_at = now();
  return old;
end;
$$;
revoke all on function public.customer_site_domain_let_go() from public, anon, authenticated;
drop trigger if exists customer_site_domain_let_go on public.customer_site_domain;
create trigger customer_site_domain_let_go after delete on public.customer_site_domain
  for each row execute function public.customer_site_domain_let_go();

do $$
declare
  t text;
begin
  foreach t in array array['customer_site_domain', 'customer_site_domain_gone'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end;
$$;

comment on table public.customer_site_domain is
  'The address of their own a customer''s website uses (758). The server only.';

notify pgrst, 'reload schema';

commit;

-- 759: addresses bought inside the app, registered in the customer's own name (src/lib/sites/buy).
--
--   customer_domain_order  one press of Buy, or one year's renewal: what was
--                          agreed to, the card's hold, and how it ended.
--   customer_domain        an address we registered for a business.
--
-- Rows outlive the website and the workspace they were for: the registration
-- agreement has to be kept for years, and an address is its owner's whatever
-- happens to their account here. Both hold the owner's address and phone, so
-- only the server reads them.
begin;

create table if not exists public.customer_domain_order (
  id uuid primary key default gen_random_uuid(),
  -- One press, one key: the page makes it, and pressing twice finds the same order.
  key text not null unique check (char_length(key) between 8 and 120),
  kind text not null check (kind in ('buy', 'renew')),
  workspace_id uuid references public.workspace (id) on delete set null,
  site_id uuid references public.customer_site (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  name text not null check (name = lower(name) and char_length(name) between 4 and 253),
  -- holding: the card is asked. registering: the seller is. done, failed: over.
  state text not null default 'holding' check (state in ('holding', 'registering', 'done', 'failed')),
  why text check (char_length(why) <= 40),
  cents integer not null check (cents between 1 and 100000),
  renew_cents integer not null check (renew_cents between 1 and 100000),
  owner jsonb not null default '{}'::jsonb,
  renew boolean not null default true,
  agreement text,
  agreed_at timestamptz,
  payment_id text,
  card text,
  receipt_url text,
  -- The day the address ran until when a renewal started: it is done once that day has moved.
  before timestamptz,
  asked_at timestamptz,
  busy_until timestamptz,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists customer_domain_order_open_key on public.customer_domain_order (name) where state in ('holding', 'registering');
-- A business buys one address at a time, however many windows are open.
create unique index if not exists customer_domain_order_one_buy_key on public.customer_domain_order (workspace_id) where kind = 'buy' and state in ('holding', 'registering');
create index if not exists customer_domain_order_workspace_idx on public.customer_domain_order (workspace_id, created_at desc);
create index if not exists customer_domain_order_open_idx on public.customer_domain_order (updated_at) where state in ('holding', 'registering');
create index if not exists customer_domain_order_site_idx on public.customer_domain_order (site_id);
create index if not exists customer_domain_order_user_idx on public.customer_domain_order (user_id);

create table if not exists public.customer_domain (
  name text primary key check (name = lower(name) and char_length(name) between 4 and 253),
  workspace_id uuid references public.workspace (id) on delete set null,
  site_id uuid references public.customer_site (id) on delete set null,
  -- Whose card pays for the next year.
  user_id uuid references auth.users (id) on delete set null,
  seller text not null,
  owner jsonb not null default '{}'::jsonb,
  registered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- The price of a year they said yes to, and a higher one that waits for theirs.
  renew_cents integer not null check (renew_cents between 1 and 100000),
  asked_cents integer check (asked_cents between 1 and 100000),
  renew boolean not null default true,
  renew_why text check (char_length(renew_why) <= 40),
  card text,
  confirm_by timestamptz,
  confirmed_at timestamptz,
  locked_until timestamptz,
  -- Unlocked for a move, until then.
  leaving_until timestamptz,
  left_at timestamptz,
  connected_at timestamptz,
  told jsonb not null default '{}'::jsonb,
  -- Their last yes to another try: a new one starts, also on a day one failed already.
  retry_at timestamptz,
  busy_until timestamptz,
  next_check_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_domain_workspace_idx on public.customer_domain (workspace_id);
create index if not exists customer_domain_site_idx on public.customer_domain (site_id);
create index if not exists customer_domain_user_idx on public.customer_domain (user_id);
create index if not exists customer_domain_due_idx on public.customer_domain (next_check_at) where left_at is null;

alter table public.customer_domain_order enable row level security;
alter table public.customer_domain enable row level security;
revoke all on public.customer_domain_order, public.customer_domain from public, anon, authenticated;
grant all on public.customer_domain_order, public.customer_domain to service_role;

notify pgrst, 'reload schema';
commit;

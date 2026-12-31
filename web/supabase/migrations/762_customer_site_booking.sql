-- 762: people book a time on a customer's own website (src/lib/sites/booking).
--
-- The Book page is part of a version's data (customer_site_version.content),
-- and what it offers are the owner's booking links (581), so neither needs a
-- table here. This adds:
--
--   1. customer_site.booking_email   the one switch: an email to the owner for
--                                    each booking, move and cancellation.
--   2. customer_site_booking         one row per booking form post, by the
--                                    post's own id, naming the booking it makes
--                                    before it is made: a form sent twice is
--                                    one booking.
--   3. owner_email                   emails owed to a business's owner, one
--                                    per key, claimed before they are sent.
--                                    Not only for websites: `kind` says what.
--
-- 2 and 3 are the server's alone. Nothing here drops or rewrites anything.

begin;

SET LOCAL lock_timeout = '5s';

-- 1. The switch ------------------------------------------------------------------

alter table public.customer_site add column if not exists booking_email boolean not null default true;

-- 2. A booking form's posts -------------------------------------------------------

create table if not exists public.customer_site_booking (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.customer_site (id) on delete cascade,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  post_id text not null check (post_id ~ '^[0-9a-f]{32}$'),
  link_id uuid references public.booking_link (id) on delete set null,
  -- Written before the booking is, so not a foreign key: a booking that was
  -- refused leaves a row that names nothing.
  booking_id uuid not null,
  created_at timestamptz not null default now(),
  constraint customer_site_booking_post_key unique (site_id, post_id)
);
create index if not exists customer_site_booking_booking_idx on public.customer_site_booking (booking_id);
create index if not exists customer_site_booking_workspace_idx on public.customer_site_booking (workspace_id, created_at desc);
create index if not exists customer_site_booking_link_idx on public.customer_site_booking (link_id) where link_id is not null;
create index if not exists customer_site_booking_created_idx on public.customer_site_booking (created_at);

-- 3. Emails owed to an owner --------------------------------------------------------

create table if not exists public.owner_email (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- What it is about, whole: the same key is the same email, sent once.
  once_key text not null check (char_length(once_key) between 1 and 200),
  kind text not null check (char_length(kind) between 1 and 40),
  -- What the words are made from when it is sent.
  detail jsonb not null default '{}'::jsonb check (pg_column_size(detail) <= 8000),
  attempts integer not null default 0 check (attempts between 0 and 100),
  claimed_at timestamptz,
  sent_at timestamptz,
  -- Nothing to send any more: switched off, or the booking is gone.
  dropped_at timestamptz,
  created_at timestamptz not null default now(),
  constraint owner_email_once_key unique (once_key)
);
create index if not exists owner_email_due_idx on public.owner_email (created_at) where sent_at is null and dropped_at is null;
create index if not exists owner_email_workspace_idx on public.owner_email (workspace_id);
create index if not exists owner_email_user_idx on public.owner_email (user_id);

alter table public.customer_site_booking enable row level security;
alter table public.owner_email enable row level security;
revoke all on public.customer_site_booking, public.owner_email from public, anon, authenticated;
grant all on public.customer_site_booking, public.owner_email to service_role;

notify pgrst, 'reload schema';
commit;

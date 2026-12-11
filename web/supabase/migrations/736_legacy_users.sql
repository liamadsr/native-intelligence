-- ============================================================
-- 736: the people who signed up for Dial8 while it ran on the home server,
--      before the cloud, kept as an audience for the admin campaigns
-- ============================================================
-- NUMBER: 736 is the first free number after main's newest (735) when this
-- was written. Re-list main's migrations before merging, and renumber (the
-- file, this line and src/lib/__tests__/migration-736.test.ts) if
-- main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1 --single-transaction`. It ends by telling
-- the data API to reload its schema. Safe to run twice.
--
-- PROD ORDER: none. The code may roll out before this: the unsubscribe link
-- passes over a missing table, and only a campaign whose audience is
-- 'legacy_users' reads it (none exists until one is made with the new
-- audience choice).
--
-- What it does: one table, structure only. The people themselves are loaded
-- from the old server's export with scripts/import-legacy-users.sh, never
-- from this repository (it is public, and the export is people's emails).
-- These people have no account in this app: nothing here makes one. When one
-- signs up again, the campaign page finds their account by email.

create table if not exists public.legacy_users (
  id uuid primary key default gen_random_uuid(),
  -- user_id on the old server: a later export loads over the same rows.
  legacy_id integer not null unique,
  email text not null unique,
  name text,
  signed_up_at timestamptz not null,
  last_login_at timestamptz,
  -- account_type and subscription_status on the old server, as they were.
  plan text,
  subscription_status text,
  -- Set by the unsubscribe link of any campaign email; a later import keeps it.
  unsubscribed boolean not null default false,
  unsubscribed_at timestamptz,
  -- The whole row of the export, empty fields left out: nothing of it is lost.
  original jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  constraint legacy_users_email_check check (email <> '' and email = lower(btrim(email)))
);

comment on table public.legacy_users is
  'People who signed up for Dial8 on the home server it ran on before the cloud. No account here; the admin campaigns'' "Former Dial8 users" audience. Loaded by scripts/import-legacy-users.sh.';

alter table public.legacy_users enable row level security;

revoke all on table public.legacy_users from public, anon, authenticated;
grant all on table public.legacy_users to service_role;

notify pgrst, 'reload schema';

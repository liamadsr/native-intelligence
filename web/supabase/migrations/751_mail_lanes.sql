-- ============================================================
-- 751: Mail's lanes, the one-line ask, and a person's Mail settings
--      (page "Mail: lanes, snooze and one Send" in the master design file)
-- ============================================================
-- NUMBER: main has 743 and 747; open pull requests hold 739, 744 to 746 and
-- 748 to 750. Re-list both before merging, and renumber (the file, this line
-- and src/lib/email/__tests__/migration-751.pglite.test.ts) if one is taken.
-- It needs nothing from 744 or 745.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- PROD ORDER: apply this BEFORE switching NEXT_PUBLIC_MAIL_LANES on. The code
-- works without it: mail is still sorted by who sent it, but nothing the
-- person changes about a lane is kept.
--
-- What it does:
--   1. mail_lane: a lane the person added (its name, and in plain words what
--      goes in it), and who they always want in a lane: addresses and
--      domains. The lanes the app has by itself need no row until then.
--   2. mail_setting: one row per person: the four switches in Mail settings.
--   3. email_thread_index: the lane an email was put in, who put it there,
--      and one short line saying what the sender wants.
--
-- PRIVACY: `ask` is new. It is one line written from the newest message
-- ("Wants $1,850 by January 15"), at most 120 characters, replaced by the next
-- message's. No subject and no text of an email is stored, as before.
--
-- Additive: no existing column is changed.

begin;

SET LOCAL lock_timeout = '5s';

create table if not exists public.mail_lane (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('own', 'customers', 'team', 'other')),
  name text check (char_length(name) between 1 and 40),
  rule text check (char_length(rule) between 1 and 300),
  people text[] not null default '{}' check (cardinality(people) <= 500),
  domains text[] not null default '{}' check (cardinality(domains) <= 500),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mail_lane_own_named check (kind <> 'own' or name is not null)
);

-- One row for each of the app's own lanes.
create unique index if not exists mail_lane_builtin_key
  on public.mail_lane (user_id, kind) where kind <> 'own';
create index if not exists mail_lane_user_idx on public.mail_lane (user_id, position);

alter table public.mail_lane enable row level security;
revoke all on table public.mail_lane from public, anon, authenticated;
grant select, insert, update, delete on table public.mail_lane to service_role;

create table if not exists public.mail_setting (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tidy boolean not null default true,
  junk boolean not null default true,
  followup_days smallint default 3 check (followup_days between 1 and 30),
  keep_open boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.mail_setting enable row level security;
revoke all on table public.mail_setting from public, anon, authenticated;
grant select, insert, update, delete on table public.mail_setting to service_role;

alter table public.email_thread_index
  add column if not exists lane text check (char_length(lane) <= 40),
  add column if not exists lane_by text check (lane_by in ('person', 'app')),
  add column if not exists ask text check (char_length(ask) <= 120),
  add column if not exists ask_message_id text;

comment on table public.mail_lane is
  'A lane a person added to Mail, and who they always want in a lane (751). Service role only: the app reads and writes it for its owner.';
comment on table public.mail_setting is
  'A person''s Mail settings (751). No row: the defaults. followup_days null: never bring an email back.';
comment on column public.email_thread_index.lane is
  'The lane this email was put in (751): customers, team, other, or a mail_lane id. Null, or a lane since deleted: who sent it decides.';
comment on column public.email_thread_index.lane_by is
  'Who put it there (751): the person, whose choice stays, or the app.';
comment on column public.email_thread_index.ask is
  'What the sender wants, in one short line written from the newest message (751). Null: nothing. Only about ask_message_id.';
comment on column public.email_thread_index.ask_message_id is
  'The message the app last read for its ask and lane (751).';

notify pgrst, 'reload schema';

commit;

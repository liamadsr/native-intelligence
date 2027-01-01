-- ============================================================
-- 744: mailing lists a person unsubscribed from
--      (page "Unsubscribe" in the master design file)
-- ============================================================
-- NUMBER: 744 is the first free number after main's newest (743) when this
-- was written. Re-list main's migrations before merging, and renumber (the
-- file, this line and src/lib/email/__tests__/migration-744.pglite.test.ts)
-- if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded.
--
-- PROD ORDER: apply this BEFORE rolling out the code that writes it. That
-- code also works without it: unsubscribing goes through, and the email
-- shows its button again the next time it opens.
--
-- What it does:
--   1. email_unsubscribe: one row per person, mailbox and list, with the way
--      (the sender's one-click link, or an email) and the time, so an email
--      from that list says "Unsubscribed" instead of offering the button.
--      `list_key` is the list's own id (its List-Id header), else the
--      sender's address. Never the link, the subject or any text.
--      The service role only: the app reads it as it opens an email for its
--      owner. It goes with the person, and with the mailbox.
--
-- Additive: no existing table is touched.

begin;

SET LOCAL lock_timeout = '5s';

create table if not exists public.email_unsubscribe (
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null references public.connected_account (id) on delete cascade,
  list_key text not null check (char_length(list_key) between 1 and 320),
  way text not null check (way in ('one_click', 'mailto')),
  unsubscribed_at timestamptz not null default now(),
  primary key (user_id, account_id, list_key)
);

create index if not exists email_unsubscribe_account_idx on public.email_unsubscribe (account_id);

alter table public.email_unsubscribe enable row level security;
revoke all on table public.email_unsubscribe from public, anon, authenticated;
grant select, insert, update, delete on table public.email_unsubscribe to service_role;

comment on table public.email_unsubscribe is
  'Mailing lists a person unsubscribed from (744): the way and the time, per mailbox and list. No link, subject or text. Service role only.';

notify pgrst, 'reload schema';

commit;

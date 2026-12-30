-- ============================================================
-- 752: emails that come back: snoozed, or sent and not answered
--      (page "Mail: lanes, snooze and one Send" in the master design file)
-- ============================================================
-- NUMBER: see 751. Re-list main and the open pull requests before merging, and
-- renumber (the file, this line and
-- src/lib/email/__tests__/migration-752.pglite.test.ts) if it is taken.
--
-- HOW TO APPLY: as 751 says: piped into psql in the database container,
-- `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its own
-- begin/commit). Safe to run twice: every statement is guarded.
--
-- PROD ORDER: after 751, and BEFORE switching NEXT_PUBLIC_MAIL_LANES on. The
-- code works without it: nothing comes back, and a snooze says it isn't there
-- yet.
--
-- What it does: mail_return, one row for an email a person put off (`snooze`)
-- or sent and wants back if nobody answers (`follow_up`). Whether it is back
-- is worked out when mail is read (src/lib/email/returns.ts): on its day, or
-- sooner if they write. A row is per mailbox and thread, so every workspace
-- and every device shows the same.
--
-- PRIVACY: ids and times only. Nothing of the email.
--
-- Additive: no existing table is changed.

begin;

SET LOCAL lock_timeout = '5s';

create table if not exists public.mail_return (
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null references public.connected_account (id) on delete cascade,
  provider_thread_id text not null check (char_length(provider_thread_id) between 1 and 512),
  kind text not null check (kind in ('snooze', 'follow_up')),
  until timestamptz not null,
  set_at timestamptz not null default now(),
  sooner boolean not null default true,
  message_id text check (char_length(message_id) <= 512),
  drafted_at timestamptz,
  primary key (user_id, account_id, provider_thread_id)
);

-- The clock's own read: follow-ups that are due and not written yet.
create index if not exists mail_return_due_idx
  on public.mail_return (until) where kind = 'follow_up' and drafted_at is null;

alter table public.mail_return enable row level security;
revoke all on table public.mail_return from public, anon, authenticated;
grant select, insert, update, delete on table public.mail_return to service_role;

comment on table public.mail_return is
  'An email a person put off, or wants back if nobody answers (752). Service role only: the app reads and writes it for its owner.';
comment on column public.mail_return.message_id is
  'The newest message when it was set: for a follow-up, the one the person sent. Anything newer from someone else brings a snoozed email back early, and ends a follow-up.';
comment on column public.mail_return.sooner is
  'A snoozed email comes back as soon as they write, rather than only on its day.';
comment on column public.mail_return.drafted_at is
  'When the follow-up was written, or tried: once.';

notify pgrst, 'reload schema';

commit;

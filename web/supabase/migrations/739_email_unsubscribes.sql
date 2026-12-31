-- ============================================================
-- 739: the email addresses that used an unsubscribe link, whoever they are
-- ============================================================
-- NUMBER: free on main (newest 754, with 737 and 740 around it) and in every
-- open pull request when this was last checked, 2026-12-31. It needs nothing
-- newer than 736, so its place before 740 changes nothing. Re-list before
-- merging, and renumber (the file, this line and
-- src/lib/__tests__/migration-739.test.ts) if one took it meanwhile.
--
-- NOT email_unsubscribe (744, singular): that one holds the mailing lists a
-- person here left from their own inbox. This one holds the people who want
-- no more campaign email from us.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1 --single-transaction`. It ends by telling
-- the data API to reload its schema. Safe to run twice.
--
-- PROD ORDER: apply this BEFORE rolling out the code that reads it. The
-- unsubscribe link passes over a missing table, and the early-access and
-- former-user sends fall back to their own unsubscribed flag, but a campaign
-- email to account holders (the auth_users audience, the trial-extension
-- emails) is refused while the table is missing: they have no flag of their
-- own, and nothing else records their opt-out.
--
-- What it does: one table, keyed by the lower-cased address, written by the
-- unsubscribe link for every valid token (as well as the early_access and
-- legacy_users flags it already sets) and read by every admin campaign email
-- send. It starts with the opt-outs those two flags already hold, so a person
-- who unsubscribed from an early-access or former-user email and has an
-- account is left out of account-holder campaigns too. No address is written
-- in this file (the repository is public): the copy reads the database's own
-- rows.

create table if not exists public.email_unsubscribes (
  email text primary key,
  -- When the link was used; for the copied opt-outs below, when this ran
  -- (early_access keeps no time) or legacy_users' own time.
  unsubscribed_at timestamptz not null default now(),
  -- The app's key (optOutKey): trimmed of any whitespace, lower-cased.
  constraint email_unsubscribes_email_check
    check (email <> '' and email = lower(regexp_replace(email, '^\s+|\s+$', '', 'g')))
);

comment on table public.email_unsubscribes is
  'Email addresses (lower-cased) that used an unsubscribe link of an admin campaign email. Every campaign email send leaves them out.';

alter table public.email_unsubscribes enable row level security;

revoke all on table public.email_unsubscribes from public, anon, authenticated;
grant all on table public.email_unsubscribes to service_role;

-- The opt-outs already recorded as flags, as the app keys them. Re-running
-- adds only new ones.
insert into public.email_unsubscribes (email)
select distinct lower(regexp_replace(email, '^\s+|\s+$', '', 'g'))
from public.early_access
where unsubscribed and regexp_replace(email, '^\s+|\s+$', '', 'g') <> ''
on conflict (email) do nothing;

-- legacy_users comes with 736; a database without it has nothing to copy.
do $$
begin
  if to_regclass('public.legacy_users') is not null then
    insert into public.email_unsubscribes (email, unsubscribed_at)
    select k.email, min(coalesce(l.unsubscribed_at, now()))
    from public.legacy_users l
    cross join lateral (select lower(regexp_replace(l.email, '^\s+|\s+$', '', 'g')) as email) k
    where l.unsubscribed and k.email <> ''
    group by k.email
    on conflict (email) do nothing;
  end if;
end
$$;

notify pgrst, 'reload schema';

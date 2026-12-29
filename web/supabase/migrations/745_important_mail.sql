-- ============================================================
-- 745: important mail in Incoming, with the reason
--      (page "Important mail" in the master design file)
-- ============================================================
-- NUMBER: 744 is taken by an open pull request (mailing lists a person
-- unsubscribed from), so this is 745. Re-list main's migrations before
-- merging, and renumber (the file, this line and
-- src/lib/email/__tests__/migration-745.pglite.test.ts) if main took it
-- meanwhile. The two don't depend on each other: either can go first.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded, and the fill (3) runs only
-- the first time, so it never puts back an email the person took out.
--
-- PROD ORDER: apply this BEFORE rolling out the code that reads it. That code
-- also works without it: Incoming then lists mail that needs a reply only.
--
-- What it does:
--   1. email_thread_index: why an email is important, the message that says
--      so, and since when. All empty: not important. Not auto_classified:
--      every sync writes that one again from the sender, so opening or
--      starring the email would lose the answer.
--   2. email_incoming_rule: what the person said about a kind of email from a
--      sender ("Never show security alerts from ...", "Always show ..."). One
--      row per person, sender and kind; `any` is anything from the sender. An
--      address and two words: never a subject or any text. The service role
--      only: the app reads and writes it for its owner.
--   3. Mail that arrived in the last three days, once: the answers already
--      given (agent_event's email.arrived rows that say the person should
--      know), while the email is still in the inbox and that message is still
--      its newest. The reason is `other`: those answers named none.
--
-- Additive: no existing column is changed.

begin;

SET LOCAL lock_timeout = '5s';

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'email_thread_index' and column_name = 'important_reason'
  ) then
    return;
  end if;

  alter table public.email_thread_index
    add column important_reason text
      constraint email_thread_index_important_reason_check
      check (important_reason in ('security', 'plans', 'payment', 'deadline', 'waiting', 'other')),
    add column important_message_id text,
    add column important_at timestamptz;

  -- The key names the mailbox, the thread and the message, so a newer message
  -- (another key) leaves the thread out. Every workspace's copy is filled.
  update public.email_thread_index t
  set important_reason = 'other',
      important_message_id = t.provider_message_id,
      important_at = e.occurs_at
  from (
    select user_id, dedupe_key, min(occurs_at) as occurs_at
    from public.agent_event
    where kind = 'email.arrived'
      and facts ->> 'shouldKnow' = 'true'
      and occurs_at > now() - interval '3 days'
    group by user_id, dedupe_key
  ) e
  where t.user_id = e.user_id
    and e.dedupe_key = 'email:arrived:' || coalesce(t.account_id::text, 'mailbox') || ':' || t.provider_thread_id || ':' || t.provider_message_id
    and t.folder = 'inbox'
    and t.trust is distinct from 'suspicious'
    and (t.local_archived_at is null or t.last_message_at > t.local_archived_at);
end
$$;

comment on column public.email_thread_index.important_reason is
  'Why the email is in Incoming (745): security, plans, payment, deadline, waiting, or other (important, not which). Null: not important. Written when the newest message is understood, or by the person.';
comment on column public.email_thread_index.important_message_id is
  'The message the reason is about (745), as the mailbox names it.';
comment on column public.email_thread_index.important_at is
  'Since when it is important (745): once opened, it leaves Incoming seven days later.';

create index if not exists email_thread_index_important_idx
  on public.email_thread_index (user_id, workspace_id, last_message_at desc)
  where important_reason is not null;

create table if not exists public.email_incoming_rule (
  user_id uuid not null references auth.users (id) on delete cascade,
  sender text not null check (char_length(sender) between 3 and 320 and sender = lower(sender)),
  kind text not null check (kind in ('conversation', 'meeting', 'receipt_or_bill', 'delivery', 'account_or_security', 'newsletter_or_promo', 'other_notice', 'any')),
  show text not null check (show in ('always', 'never')),
  updated_at timestamptz not null default now(),
  primary key (user_id, sender, kind)
);

alter table public.email_incoming_rule enable row level security;
revoke all on table public.email_incoming_rule from public, anon, authenticated;
grant select, insert, update, delete on table public.email_incoming_rule to service_role;

comment on table public.email_incoming_rule is
  'What a person said about a kind of email from a sender (745): always or never in Incoming. An address and two words, no text. Service role only.';

notify pgrst, 'reload schema';

commit;

-- ============================================================
-- 735: the person's in-app message handed to their own Claude Code
--      (docs/plans/models-and-jobs.md, "Built: the main agent on your
--      Claude Code", in-app messages)
-- ============================================================
-- NUMBER: 735 is the first free number after this branch's newest (734) when
-- this was written. Re-list main's migrations before merging, and renumber
-- (the file, this line and src/lib/chat/__tests__/migration-735.test.ts) if
-- main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit, so there is no moment without the check). It ends by
-- telling the data API to reload its schema. Safe to run twice.
--
-- PROD ORDER: after 720 (its list of reasons is this one's, plus one). The
-- code may roll out before this: it asks for the marker function below
-- (src/lib/chat/app-message-ready.ts) and keeps the in-app hand-over off
-- until it exists, so an in-app message runs on our models meanwhile. The
-- hand-over switches on by itself within a minute of this being applied.
-- Nothing else waits for it (Slack, texts, team chat and scheduled turns use
-- reasons the check already takes).
--
-- What it does: home_turn.reason takes 'app_message', the person typing to
-- their agent in the app's chat while the main agent's messages are set to
-- their own Claude Code (src/lib/chat/home-turn.ts HOME_TURN_REASONS). The
-- old check is dropped and the new one added NOT VALID, then validated in its
-- own statement, all in one transaction: a writer never sees the table
-- without a check. (Inside the transaction the drop's ACCESS EXCLUSIVE lock
-- is held to the commit, so the short validation scan runs under it.) Then
-- the marker the app probes, `home_turn_takes_app_message()`, callable by the
-- service role only.

begin;

alter table public.home_turn drop constraint if exists home_turn_reason_check;
alter table public.home_turn
  add constraint home_turn_reason_check check (reason in ('helper_report', 'event', 'digest', 'text', 'slack', 'guest_ask', 'agent_ask', 'agent_answer', 'check_in', 'approval', 'call', 'team_chat', 'dreamer', 'app_message')) not valid;

alter table public.home_turn validate constraint home_turn_reason_check;

create or replace function public.home_turn_takes_app_message() returns boolean language sql immutable as 'select true';
revoke all on function public.home_turn_takes_app_message() from public, anon, authenticated;
grant execute on function public.home_turn_takes_app_message() to service_role;

commit;

notify pgrst, 'reload schema';

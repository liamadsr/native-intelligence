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
-- container, `-v ON_ERROR_STOP=1`. Safe to run twice.
--
-- ⛔ PROD ORDER: after 720 (its list of reasons is this one's, plus one).
-- Apply this BEFORE rolling out the code that hands an in-app message over:
-- without it, that turn's row is refused by the check, so the message is
-- never answered (the app shows its failure line after the wait).
--
-- What it does: home_turn.reason takes 'app_message', the person typing to
-- their agent in the app's chat while the main agent's messages are set to
-- their own Claude Code (src/lib/chat/home-turn.ts HOME_TURN_REASONS). Added
-- NOT VALID, then validated in its own statement, so the scan of the table's
-- rows takes only SHARE UPDATE EXCLUSIVE.

alter table public.home_turn drop constraint if exists home_turn_reason_check;
alter table public.home_turn
  add constraint home_turn_reason_check check (reason in ('helper_report', 'event', 'digest', 'text', 'slack', 'guest_ask', 'agent_ask', 'agent_answer', 'check_in', 'approval', 'call', 'team_chat', 'dreamer', 'app_message')) not valid;

alter table public.home_turn validate constraint home_turn_reason_check;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- 738: an action handed to GitHub Copilot's cloud agent
--      (src/lib/tasks/copilot-push.ts)
-- ============================================================
-- NUMBER: 738 because main's newest was 735 when this was written, an open
-- pull request holds 736 and the Copilot-as-a-local-agent branch holds 737.
-- Re-list main's migrations before merging, and renumber (the file, this line
-- and src/lib/tasks/__tests__/migration-738.test.ts) if one of them moved.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`. It holds its own begin/commit, so a writer
-- never sees the table without a check. Safe to run twice.
--
-- PROD ORDER: before the code that pushes to Copilot is rolled out. Until it
-- is applied, a push to Copilot creates the GitHub issue and then fails to
-- record the link (the old check refuses provider 'copilot'); nothing else
-- changes.
--
-- What it does: action_external_task.provider takes 'copilot' next to the
-- three trackers. A copilot row keeps the repository (`owner/name`, lower
-- case) in external_scope and the issue number in external_id, so the pair is
-- the identity, as Jira's (cloudId, issue id) is. UNIQUE (action_id, provider)
-- from 212 stays the push's race guard: one Copilot issue per action.
-- ------------------------------------------------------------
BEGIN;

ALTER TABLE public.action_external_task DROP CONSTRAINT IF EXISTS action_external_task_provider_check;
ALTER TABLE public.action_external_task ADD CONSTRAINT action_external_task_provider_check
  CHECK (provider IN ('asana', 'jira', 'linear', 'copilot')) NOT VALID;
ALTER TABLE public.action_external_task VALIDATE CONSTRAINT action_external_task_provider_check;

COMMENT ON COLUMN public.action_external_task.external_scope IS
  'Provider-scoped container the external id belongs to. jira: the Atlassian cloudId (issue ids are per-site). copilot: the GitHub repository, owner/name in lower case (issue numbers are per-repository). asana, linear: null.';

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Migration 760: one press of Find clients.
--
-- One press creates (or reuses) a prospect list, searches, scores what it
-- found and looks up who to contact at the ten best. Those are three
-- `prospecting_run` rows (248); this table is the press they belong to.
--
--   A. `prospecting_press`: one row per press. Its idempotency key makes a
--      double press one search. It holds the one limit the three runs share,
--      what the person typed (so the box can be filled again when the search
--      never started), how it ended and what it was charged. It outlives its
--      list: when the search service refuses the first call, the empty list
--      goes and this row says why.
--   B. `prospecting_run.press_id`, so the runs of one press share its limit,
--      and `prospecting_run.skip_searches`: how many of the searches an
--      earlier, stopped press already made, so picking up never pays twice.
--   C. The two prospecting skills' words: a search the person asked for starts
--      without another question; one the agent thought of still waits for a
--      yes. Each text is 338's, with those passages replaced.
--
-- Members read their workspace's presses. Only the server writes them.
--
-- Safe to run twice. Changes no existing row but the two skill texts. Run it
-- before the code that needs it is rolled out.

begin;

SET LOCAL lock_timeout = '5s';

-- ── A. The press ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.prospecting_press (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES public.workspace(id) ON DELETE CASCADE,
  -- Made by the browser, once per press.
  idempotency_key   text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  -- NULL until the list exists, and again once the list is deleted.
  list_id           uuid REFERENCES public.prospect_list(id) ON DELETE SET NULL,
  created_list      boolean NOT NULL DEFAULT false,
  origin            text NOT NULL DEFAULT 'page' CHECK (origin IN ('page','chat')),
  -- Where its closing line goes when it was started in a chat; NULL is the
  -- person's own main conversation.
  conversation_id   uuid REFERENCES public.chat_conversations(id) ON DELETE SET NULL,
  started_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  -- The one limit over every step.
  budget_dollars    numeric(10,4) NOT NULL CHECK (budget_dollars >= 0),
  find_people       boolean NOT NULL DEFAULT true,
  -- What was asked for, as typed: fills the box again.
  request           jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- 'live' until it ends; then how. Mirrors PROSPECTING_PRESS_STATUSES in
  -- src/lib/prospecting/types.ts (a test pins it).
  status            text NOT NULL DEFAULT 'live' CHECK (status IN
                      ('live','done','nothing','nothing_new','stopped','limit','month_limit',
                       'failed','no_credits','not_set_up')),
  stop_requested_at timestamptz,
  error             text,
  -- What it was really charged, and what it found, written when it ends.
  spent_dollars     numeric(10,6) NOT NULL DEFAULT 0,
  summary           jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at        timestamptz NOT NULL DEFAULT now(),
  settled_at        timestamptz
);

-- Per person, not per workspace: merging two workspaces re-stamps
-- workspace_id (402), and a unique index on it could stop that.
CREATE UNIQUE INDEX IF NOT EXISTS prospecting_press_key_idx
  ON public.prospecting_press (started_by, idempotency_key);
CREATE INDEX IF NOT EXISTS prospecting_press_list_idx
  ON public.prospecting_press (list_id, created_at DESC);
CREATE INDEX IF NOT EXISTS prospecting_press_person_idx
  ON public.prospecting_press (workspace_id, started_by, created_at DESC);
CREATE INDEX IF NOT EXISTS prospecting_press_live_idx
  ON public.prospecting_press (created_at) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS prospecting_press_conversation_idx
  ON public.prospecting_press (conversation_id) WHERE conversation_id IS NOT NULL;

ALTER TABLE public.prospecting_press ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prospecting_press_member_select ON public.prospecting_press;
CREATE POLICY prospecting_press_member_select ON public.prospecting_press
  FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));

REVOKE ALL ON public.prospecting_press FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prospecting_press TO authenticated;
GRANT ALL ON public.prospecting_press TO service_role;

COMMENT ON TABLE public.prospecting_press IS
  'One press of Find clients: its search, scoring and people runs, their shared limit, and how it ended.';

-- ── B. The runs of a press ──────────────────────────────────────────────────

ALTER TABLE public.prospecting_run
  ADD COLUMN IF NOT EXISTS press_id uuid REFERENCES public.prospecting_press(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS skip_searches integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS prospecting_run_press_idx
  ON public.prospecting_run (press_id) WHERE press_id IS NOT NULL;

-- ── C. The skills' words ────────────────────────────────────────────────────

UPDATE public.recipe r
SET system_prompt = p.system_prompt,
    updated_at    = now()
FROM (VALUES
  -- prospecting-playbook: 338's text, its go-ahead and money rules replaced.
  ('1b502445-3db0-4f04-bc4b-39505d2fe5ca'::uuid, $slug$prospecting-playbook$slug$, $pb$How prospecting works in Dial8, and how to run it like a sharp SDR lead.

## What's here
- A prospect list is one search for one kind of company: a name (it becomes the CRM group), a purpose (buyers by default; investors, partners, talent, custom), its ideal customer profile (ICP), exclusions and run defaults: 20 new companies a run, 2 search rounds, 3 people per company, skipping companies already in the CRM and anyone ever contacted.
- Entries are companies and the people found at them, each discovered, shortlisted, saved or dismissed. The list is not the CRM: saving keeps an entry on the list, and nothing reaches the CRM until `publish_prospect_list`.
- Fit is a match score from 0 to 100, set when each company is profiled, with a label (strong 80+, good 60–79, partial 40–59, weak under 40) and its rationale. Say both: "Vanta, 88, strong". No score yet means not profiled, never a bad fit. A 0 citing an excluded industry or keyword is their own anti rule. Never say hot, warm or cold: the CRM uses those words.
- Searches run against a real vendor and take minutes. When the person asked for the search themselves ("find me hotels in Brooklyn", "look for more like these"), their message is the go-ahead: call `run_prospect_discovery` with `person_asked` true straight away, without asking again. When the search was your idea, say in one line what it will do and roughly how long, wait for a yes, then pass `confirmed_with_user` true. The other search tools, publish and dismiss always take `confirmed_with_user`. One yes covers one call. A background run passes neither: report what you'd run and leave it for them.
- Money: when a search starts, say what the result's `estimated_cost` and `month_cap` say, once, in one short line ("It takes 4 to 8 minutes and about $0.75 of this month's $20."). Use only the figures a tool gave you, and say nothing else about prices or budgets unless they ask.

## How to find things
Every prospecting tool needs `search_tools` first; `show` is always there.
1. `list_prospect_lists` is the front door: every other tool needs a `list_id`, and each list has its counts by stage and how many saved entries wait to be published. Archived lists only with `include_archived`.
2. `list_prospect_entries` reads one list best match first (50 by default, up to 200). Pass `stage` (without it dismissed entries come back too), `min_fit_score` for the strong ones, and `kind` for companies or people. `matched` is the size of what you asked for; `whole_list_entry_counts` is always the whole list.
3. "Why so few?" is `get_prospecting_run_candidates`: every candidate grouped by why it was kept or suppressed (already in the CRM, on another list, contacted).
4. A run in flight: `wait_for_prospecting_run`.
5. To show a list: `show` with `kind: prospecting` and the list as `target`. Published people are CRM contacts: `show` with `entity_type: contact`, filter `prospect_list_ids`.
To build a list end to end, follow the steps in the `build-prospect-list` skill.

## Doing it well
Ideal-customer fit:
- Start from their own company. `research_my_company` with no arguments runs nothing when the company is already profiled and returns what it sells, to whom and its buyers. Read it back in one sentence ("You sell X to Y") and have them confirm.
- The ICP is prose, not filters. What matters most is the target description: who has the problem, what size, where, and the signal that says so. Add industries, sizes, geographies, buyer titles, competitors, and anti rules (industries and keywords to exclude). You build it from their answer in `create_prospect_list`. When the workspace has remembered who it targets, start there.

Running it:
1. `create_prospect_list` with the name, purpose and ICP; it runs no search. When they react to a round ("too big", "US only"), `update_prospect_list` rather than a second list.
2. `run_prospect_discovery` is the whole search: it finds companies, scores each one, then looks up who to contact at the ten best that score 40 or more, about four to eight minutes. A card in the chat shows it running and Native Intelligence posts a line when it ends, so say it has started and stop there: don't wait on it. Only when the person wants the result in this reply, `wait_for_prospecting_run`, then again on each `follow_up_run`. One search per list at a time: if a wait returns `still_running`, never start another.
3. More people: `find_prospect_people` on the company entries they pick (up to 50 a call), anchored on each company's own domain; a second call joins a live people run. `find_prospects` scores any unscored companies first, then finds people. `research_prospect_companies` re-profiles a company that missed scoring; it searches every company you pass, scored or not.
4. `budget_exhausted` means it stopped early and kept what it found: say so, ask whether to continue, don't explain.

The list is theirs:
- Save, dismiss, publish and enroll only when asked. `save_prospect_entries` puts entries on the list (a company brings its people) and writes nothing to the CRM; read counts from `by_list`.
- `dismiss_prospect_entries` always with a `reason`, after confirming the batch. `competitor` and `already_customer` suppress that company in every list in the workspace: say so first.
- `publish_prospect_list` writes the saved companies and people into the CRM as real rows, deduped, filed under the list; a second publish adds only what's new. Report from `by_list`. A person skipped as `needs_review` couldn't be verified against the company's domain: name them, and publish one alone with `include_unverified` only after the person confirms that one.
- Then outreach: `enroll_contacts_in_sequence` with the `sequenceable_contact_ids` publish returns, the people who have an email. Most found people don't: offer the `find-email` skill for the ones that matter. Enrollment is staged; nothing sends until they launch the sequence.

## Pitfalls
- A low score or a thin list is information for them, not a reason to dismiss or re-run.
- A person who is only on the list has no contact yet: enroll only what publish returned.
- Dismissing an entry that was published takes it out of the list's CRM group; the CRM row stays.
- `cancel_prospecting_run` stops a live run and keeps what it found: only when they ask.

## When to hand to a helper
If you have `helpers` (main chat only), split work across them where this playbook or the skill you're running says to; without them (a loop, or any run without that tool), do the work here.
If you have `helpers`, research a batch of companies or people in parallel (their site, news, who to approach): a few companies per task, each with the list's ICP and the names and domains it needs, since a helper doesn't see this conversation. A handful of entries: research them here.
If you have `start_helper`, hand it research that should keep going after this reply, such as reading up on a long shortlist; its report comes back to this conversation by itself. Helpers read and draft only: searches, saves, dismissals and publishing stay with you, each with its go-ahead.$pb$),
  -- build-prospect-list: 338's text, starting the search when it was asked for.
  ('c4b81f6d-2a7e-4d39-b0c6-5e9a3f18d247'::uuid, $slug$build-prospect-list$slug$, $pb$Steps to build a prospect list end to end. The rules (when a search needs a go-ahead, the one line about cost, what's the person's to decide) are in the `prospecting-playbook` skill: load it first. Most requests need a step or two: start at the one they asked for.

## 1. Their company
- `research_my_company` with no arguments first: it runs nothing when the company is already profiled.
- `needs_go_ahead`: researching reads their site, about a minute. Ask, then call again with `confirmed_with_user`.
- `needs_domain` (a personal email signup): ask for their website, then call with `domain` and the go-ahead.
- Say it back in one sentence ("You sell X to Y") as you go; don't hold a search they asked for to have it confirmed. "That's not us" is a new `domain`.

## 2. Who they want
When their message says who ("hotels in Brooklyn"), that's enough: go to the list. When it doesn't, one question with options from what you learned (an ask_user picker works well): the kind of company, the place, the signal that shows the problem.

## 3. The list
`list_prospect_lists` first: when a list already targets this, offer to continue it. Otherwise `create_prospect_list`, seeded from the company profile, edited to their answers. A reaction to a round ("too big", "US only") is `update_prospect_list`, not a second list.

## 4. Find clients
- They asked for the search: `run_prospect_discovery` with `person_asked` true, in the same turn, without another question. It was your idea: ask first, then `confirmed_with_user` true. It finds the companies, scores them and looks up who to contact at the ten best, four to eight minutes in all.
- Say it has started, how long it takes and what it costs from the result, in a sentence or two, naming the list so it renders as a link. A card shows it running, and a line follows when it ends.
- Asked about the result later, `list_prospect_entries`: how many came back, how the scores look, the best matches, each with a line of `fit_rationale`. Asked why a score: read `fit_rationale`; don't re-judge it.

## 5. People
- The search already looked at the ten best. For more, ask which companies: the other strong matches, or the ones they pick. `find_prospect_people` (one search per company, about five minutes for thirty), then wait. A result with `joined_live_run` joined a running search: wait on the run id it gives.
- A company with no score: `research_prospect_companies` profiles it, or `find_prospects` scores it and finds people on one yes.

## 6. Save, publish, enroll
Each only when they ask.
- `save_prospect_entries` on what they name. Give the counts from `by_list` and say the CRM doesn't have them yet.
- Publish: `whole_list_entry_counts.pending_publish` from `list_prospect_entries` is what's waiting. Say "N companies and people go into the CRM under [list name]", get the yes, call `publish_prospect_list`. Then name each `needs_review` person and take them one at a time.
- Enroll the `sequenceable_contact_ids` publish returned, following the `launch-a-sequence` skill: nothing sends until they launch.

## Edge cases
- With a list open, the prompt's prospecting selection says which entries "these" means: pass exactly those as `entry_ids`.
- "Why so few?" is `get_prospecting_run_candidates`.
- Researching more than a handful of companies yourself (sites, news, who to approach): if you have `helpers`, a few companies per task with the ICP and their domains; if you have `start_helper` and it will take minutes, hand it off, and its report comes back here by itself. Searches, saves and publishes stay yours, by the rules above.$pb$)
) AS p (id, slug, system_prompt)
WHERE r.id = p.id
  AND r.slug = p.slug
  AND r.is_system
  AND r.system_prompt IS DISTINCT FROM p.system_prompt;

notify pgrst, 'reload schema';

commit;

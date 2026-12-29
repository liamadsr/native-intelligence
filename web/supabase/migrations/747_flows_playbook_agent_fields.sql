-- ============================================================
-- 747: the flows playbook names a loop's agent by the fields that exist.
-- Seed text only: one sentence of one system skill.
-- ============================================================
-- The bot characters are gone: every agent is the orb. create_flow and
-- update_flow (src/lib/ai/tools/flows.ts) no longer take `bot_character`; a
-- loop's agent is an existing one (`ai_team_member_id`) or a new one
-- (`bot_new`, named by `bot_name`). The stored flows-playbook, last rewritten
-- whole by 641, still teaches the old field.
--
-- Without this file the playbook keeps the stale clause: the tool ignores the
-- field and the loop gets its default agent. Nothing else changes, so it can
-- go before or after the app code.
--
-- One row (public.recipe, by id and slug, system row only), one exact
-- replace(). Idempotent: fenced on the old sentence, which the new one does
-- not contain, so a second run changes nothing. No backslash anywhere in this
-- file: one transport decodes escapes, so the applied SQL would differ.
--
-- The column `ai_team_member.bot_character` is NOT touched here. Dropping it
-- can't be undone and waits for the owner's word.
-- ============================================================

begin;

set local lock_timeout = '5s';

update public.recipe r
set system_prompt = replace(r.system_prompt, e.old_text, e.new_text),
    updated_at    = now()
from (values
  ('1ef0c12f-5d78-41ef-ab12-714512fa03cd'::uuid, $slug$flows-playbook$slug$,
   $old$Every loop has an agent, the teammate who tells the person about its runs: `bot_character` picks one by its character id (a teammate already holding it, or else a new agent named after the character), or leave it out for the default.$old$,
   $new$Every loop has an agent, the teammate who tells the person about its runs: `ai_team_member_id` names one that exists, `bot_new` makes a new one (named by `bot_name`), or leave both out for the default.$new$)
) as e(id, slug, old_text, new_text)
where r.id = e.id
  and r.slug = e.slug
  and r.is_system
  and strpos(r.system_prompt, e.old_text) > 0;

commit;

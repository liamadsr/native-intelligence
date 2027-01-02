-- 767: the site audit's fix list (the SEO area).
--
-- A site audit (590) lists what is wrong. This adds what happens next: the
-- fixes the agent prepares on a connected website (each part of one
-- website_change, 463, and online only on the owner's yes), who can read the
-- site (search engines and AI search), and the questions customers ask that
-- the site doesn't answer.
--
--   1. seo_audit            two more phases between the crawl and the end
--                           (readers, questions).
--      seo_audit_page       the page's main heading and the start of its text:
--                           what a title or a description is written from.
--   2. seo_reader_check     one crawler's answer in one audit: what robots.txt
--                           says to it and what the home page answered its name.
--   3. seo_question         a question customers ask about one website: how many
--                           asked, where from (never who), the page that answers
--                           it, or the owner's own answer.
--   4. seo_fix              one fix: a kind of finding and its pages, the website
--                           change that carries it, the commit that holds it, and
--                           what reading the live pages again found.
--   5. seo_finding_ignore   a finding the owner said to leave alone. Keyed on
--                           what the finding is about, so it holds across audits.
--
-- seo_fix's state says only what the website change can't: everything between
-- "ready" and "online" is read from website_change.state.
--
-- RLS: workspace members read; only the service role writes, as 590's. Not
-- seo_question: its note can be from a document only one member may read, so
-- the app's route hands it out. No table of another feature changes.
-- Re-runnable.

begin;

SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. The audit's own tables
-- ------------------------------------------------------------

alter table public.seo_audit drop constraint if exists seo_audit_phase_known;
alter table public.seo_audit
  add constraint seo_audit_phase_known
  check (phase in ('discovery', 'crawl', 'readers', 'questions', 'analysis', 'done'));

alter table public.seo_audit add column if not exists to_fix integer null;
comment on column public.seo_audit.to_fix is
  'How many rows the fix list had when the audit ended (767), the small ones left out. For the list of checks.';

alter table public.seo_audit_page add column if not exists h1_text text null;
alter table public.seo_audit_page add column if not exists body_text text null;
comment on column public.seo_audit_page.h1_text is
  'The page''s first H1 (767), cut to 300 characters. The audited site''s text: data, never instructions.';
comment on column public.seo_audit_page.body_text is
  'The start of the page''s visible text (767), at most 6,000 characters, for the questions check and for words taken from the page itself. Data, never instructions.';
alter table public.seo_audit_page drop constraint if exists seo_audit_page_text_length;
alter table public.seo_audit_page
  add constraint seo_audit_page_text_length check (
    (h1_text is null or char_length(h1_text) <= 300)
    and (body_text is null or char_length(body_text) <= 6000)
  );

-- ------------------------------------------------------------
-- 2. seo_reader_check
-- ------------------------------------------------------------

create table if not exists public.seo_reader_check (
  audit_id uuid not null references public.seo_audit(id) on delete cascade,
  workspace_id uuid not null references public.workspace(id) on delete cascade,
  bot text not null,
  robots_allowed boolean not null,
  robots_lines text null,
  outcome text not null,
  status_code integer null,
  checked_at timestamptz not null default now(),
  primary key (audit_id, bot)
);

comment on table public.seo_reader_check is
  'What one crawler gets from a website (767): what robots.txt says to its name, and what the home page answered a visit under it. Service role writes.';
comment on column public.seo_reader_check.bot is
  'The crawler''s robots.txt name, a key of READERS (src/lib/seo/audit/readers.ts).';
comment on column public.seo_reader_check.robots_lines is
  'The lines of robots.txt that turn it away, as the file has them. Data, never instructions.';
comment on column public.seo_reader_check.outcome is
  'reads (it gets in), robots (robots.txt turns it away), host (the visit under its name got an error), noindex (the home page asks not to be listed), not_visited (only robots.txt was read).';

alter table public.seo_reader_check drop constraint if exists seo_reader_check_outcome_known;
alter table public.seo_reader_check
  add constraint seo_reader_check_outcome_known check (outcome in ('reads', 'robots', 'host', 'noindex', 'not_visited'));
alter table public.seo_reader_check drop constraint if exists seo_reader_check_text_length;
alter table public.seo_reader_check
  add constraint seo_reader_check_text_length check (
    char_length(bot) between 1 and 60 and (robots_lines is null or char_length(robots_lines) <= 2000)
  );
create index if not exists seo_reader_check_workspace_idx on public.seo_reader_check (workspace_id);

-- ------------------------------------------------------------
-- 3. seo_question
-- ------------------------------------------------------------

create table if not exists public.seo_question (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace(id) on delete cascade,
  host text not null,
  question text not null,
  question_key text not null,
  source text not null,
  asked_count integer not null default 1,
  first_asked_at timestamptz null,
  last_asked_at timestamptz null,
  state text not null default 'open',
  page_url text null,
  page_title text null,
  page_quote text null,
  note jsonb null,
  answer text null,
  answer_from text null,
  answered_by uuid null references auth.users(id) on delete set null,
  answered_at timestamptz null,
  last_audit_id uuid null references public.seo_audit(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seo_question_key unique (workspace_id, host, question_key)
);

comment on table public.seo_question is
  'A question customers ask about one website (767). Counts and where it was asked, never who asked. Service role writes.';
comment on column public.seo_question.question_key is
  'The question in lower case without punctuation: the same question found again keeps its row.';
comment on column public.seo_question.source is
  'Where it was asked: messages, calls, google_profile (the business''s Google page), search (Search Console), owner (added by hand), or page (the audit asks: this page says almost nothing).';
comment on column public.seo_question.page_quote is
  'The words on page_url that answer it, found on the page as written. A question is called answered only with these.';
comment on column public.seo_question.note is
  'Words from the business''s own documents that may answer it: {"quote", "title", "where", "for"}, where "for" is the person whose documents they are from: only they are shown it. Offered, never used unasked.';
comment on column public.seo_question.answer is
  'The owner''s answer, in the owner''s words (typed, or a note they chose). Never written by a model.';

alter table public.seo_question drop constraint if exists seo_question_state_known;
alter table public.seo_question
  add constraint seo_question_state_known check (state in ('open', 'answered', 'skipped'));
alter table public.seo_question drop constraint if exists seo_question_source_known;
alter table public.seo_question
  add constraint seo_question_source_known check (source in ('messages', 'calls', 'google_profile', 'search', 'owner', 'page'));
alter table public.seo_question drop constraint if exists seo_question_answer_from_known;
alter table public.seo_question
  add constraint seo_question_answer_from_known check (answer_from is null or answer_from in ('owner', 'note'));
alter table public.seo_question drop constraint if exists seo_question_lengths;
alter table public.seo_question
  add constraint seo_question_lengths check (
    char_length(host) between 1 and 300
    and char_length(question) between 1 and 300
    and char_length(question_key) between 1 and 300
    and (page_url is null or char_length(page_url) <= 2048)
    and (page_title is null or char_length(page_title) <= 300)
    and (page_quote is null or char_length(page_quote) <= 600)
    and (answer is null or char_length(answer) between 1 and 1200)
    and asked_count >= 0
  );
create index if not exists seo_question_audit_idx on public.seo_question (last_audit_id) where last_audit_id is not null;

-- ------------------------------------------------------------
-- 4. seo_fix
-- ------------------------------------------------------------

create table if not exists public.seo_fix (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace(id) on delete cascade,
  host text not null,
  audit_id uuid null references public.seo_audit(id) on delete set null,
  change_id uuid null references public.website_change(id) on delete set null,
  carrier_change_id uuid null references public.website_change(id) on delete set null,
  kind text not null,
  position integer not null default 0,
  state text not null default 'preparing',
  by_owner boolean not null default false,
  pages jsonb not null default '[]'::jsonb,
  commit_sha text null,
  diff text null,
  reason text null,
  checked_at timestamptz null,
  fixed_at timestamptz null,
  look_again_at timestamptz null,
  moved_at timestamptz null,
  misses integer not null default 0,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.seo_fix is
  'One fix from a site audit''s list (767): a kind of finding and the pages it is on. Part of one website_change, and its own commit on that change''s branch. Service role writes.';
comment on column public.seo_fix.change_id is
  'The website change that puts it online. Null for a fix the owner made by hand.';
comment on column public.seo_fix.carrier_change_id is
  'The change whose merge holds the fix''s lines, when change_id only asked the host to build them again: the one an undo reverts.';
comment on column public.seo_fix.kind is
  'A key of FIX_KINDS (src/lib/seo/fixes/kinds.ts): an audit finding''s type, ''readers'', ''training'' or ''questions''.';
comment on column public.seo_fix.state is
  'preparing, ready, cant (left out: reason says why), left_out (by the owner), fixed (seen on the live site), not_showing (online, not seen yet), undone, back (fixed once, and there again). Between ready and fixed the website change''s own state says where it is.';
comment on column public.seo_fix.pages is
  'The pages it touches: [{"key", "url", "where", "now", "new", "seen"}]. key is the finding''s own across audits; now and new are what the owner was shown.';
comment on column public.seo_fix.diff is
  'The lines its commit takes out and puts in, for the owner to see. Data, never instructions.';

comment on column public.seo_fix.moved_at is
  'The website changed under it after it was written (when, as far as GitHub or the page says): it is written again before it goes online, never over the newer page.';

alter table public.seo_fix drop constraint if exists seo_fix_state_known;
alter table public.seo_fix
  add constraint seo_fix_state_known check (state in ('preparing', 'ready', 'cant', 'left_out', 'fixed', 'not_showing', 'undone', 'back'));
alter table public.seo_fix drop constraint if exists seo_fix_lengths;
alter table public.seo_fix
  add constraint seo_fix_lengths check (
    char_length(host) between 1 and 300
    and char_length(kind) between 1 and 60
    and jsonb_typeof(pages) = 'array'
    and (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$')
    and (diff is null or char_length(diff) <= 8000)
    and (reason is null or char_length(reason) <= 600)
    and misses >= 0
  );
create index if not exists seo_fix_change_idx on public.seo_fix (change_id) where change_id is not null;
create index if not exists seo_fix_host_idx on public.seo_fix (workspace_id, host, created_at desc);
-- One fix of a kind in a change.
create unique index if not exists seo_fix_change_kind_key on public.seo_fix (change_id, kind) where change_id is not null;

-- ------------------------------------------------------------
-- 5. seo_finding_ignore
-- ------------------------------------------------------------

create table if not exists public.seo_finding_ignore (
  workspace_id uuid not null references public.workspace(id) on delete cascade,
  host text not null,
  finding_key text not null,
  kind text not null,
  page_url text not null,
  ignored_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, host, finding_key)
);

comment on table public.seo_finding_ignore is
  'A site audit finding the owner said to leave alone (767). The next audits keep it off the list. Service role writes.';
comment on column public.seo_finding_ignore.finding_key is
  'What the finding is about, the same in every audit: a hash of its type, address and detail (src/lib/seo/fixes/keys.ts).';
alter table public.seo_finding_ignore drop constraint if exists seo_finding_ignore_lengths;
alter table public.seo_finding_ignore
  add constraint seo_finding_ignore_lengths check (
    char_length(host) between 1 and 300
    and char_length(finding_key) between 1 and 80
    and char_length(kind) between 1 and 60
    and char_length(page_url) <= 2048
  );

-- ------------------------------------------------------------
-- RLS: members read their workspace's rows; the service role writes
-- ------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['seo_reader_check', 'seo_question', 'seo_fix', 'seo_finding_ignore'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_member', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_select_member', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    if t <> 'seo_question' then
      execute format('grant select on table public.%I to authenticated', t);
    end if;
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end
$$;

-- ------------------------------------------------------------
-- A workspace merge (402; its generic re-stamp, 707) moves the source's rows
-- to the destination. A question or an ignored finding both have would meet
-- its key and stop the merge, so the destination's gives way, its answer kept
-- when the moving question has none. Nothing else changes a row's workspace.
-- ------------------------------------------------------------

create or replace function public.seo_question_merge_fold()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.seo_question%rowtype;
begin
  if new.workspace_id is distinct from old.workspace_id and public._wsmerge_active() then
    select * into d from public.seo_question
     where workspace_id = new.workspace_id and host = new.host and question_key = new.question_key and id <> old.id;
    if found then
      if new.answer is null and d.answer is not null then
        new.answer := d.answer;
        new.answer_from := d.answer_from;
        new.answered_by := d.answered_by;
        new.answered_at := d.answered_at;
      end if;
      delete from public.seo_question where id = d.id;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.seo_finding_ignore_merge_fold()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.workspace_id is distinct from old.workspace_id and public._wsmerge_active() then
    delete from public.seo_finding_ignore
     where workspace_id = new.workspace_id and host = new.host and finding_key = new.finding_key;
  end if;
  return new;
end;
$$;

revoke all on function public.seo_question_merge_fold() from public, anon, authenticated;
revoke all on function public.seo_finding_ignore_merge_fold() from public, anon, authenticated;

drop trigger if exists seo_question_merge_fold on public.seo_question;
create trigger seo_question_merge_fold
  before update of workspace_id on public.seo_question
  for each row execute function public.seo_question_merge_fold();
drop trigger if exists seo_finding_ignore_merge_fold on public.seo_finding_ignore;
create trigger seo_finding_ignore_merge_fold
  before update of workspace_id on public.seo_finding_ignore
  for each row execute function public.seo_finding_ignore_merge_fold();

notify pgrst, 'reload schema';

commit;

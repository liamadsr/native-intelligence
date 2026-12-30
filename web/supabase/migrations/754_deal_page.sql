-- Migration 754: a deal (and any table row) opens as a page.
--
-- Deals and table rows are `data_row`s (520). Their page has the sections an
-- action's page has, which needs three things here:
--
--   A. Comments on a row. `commentable_type` gains 'data_row'. Who reads a
--      row's comments: whoever reads its table (data_row's own row policy).
--      Who writes one: the same people, except someone who sees the table only
--      through a VIEW grant (512's rule: a view grant never comments; 512's
--      restrictives ask about the record itself, and a row is shared through
--      its table, so the table is asked here).
--   B. `view_scope_type_check` gains 'data_row' (restating 529's list): the
--      Actions tab keeps its own saved views per row, as a project's does.
--   C. A notification may point at a row (711's list, plus 'data_row').
--
-- The new enum value is only compared as text, never used as a value of the
-- type, so adding it is safe inside the same transaction.
--
-- Safe to run twice. No table data changes. Run it before the code that needs
-- it is rolled out.

begin;

SET LOCAL lock_timeout = '5s';

-- ── A. Comments on a row ────────────────────────────────────────────────────

alter type public.commentable_type add value if not exists 'data_row';

-- The row exists (057's trigger has no row branch and stays as it is).
create or replace function public.validate_data_row_comment_target()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.commentable_type::text = 'data_row' and not exists (select 1 from public.data_row r where r.id = new.commentable_id) then
    raise exception 'Referenced row does not exist';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_data_row_comment_target() from public, anon, authenticated;

drop trigger if exists comment_validate_data_row_target on public.comment;
create trigger comment_validate_data_row_target
  before insert or update of commentable_type, commentable_id on public.comment
  for each row execute function public.validate_data_row_comment_target();

-- The subqueries run as the caller, so data_row's own row policy (its table's
-- readers, grants included) decides, as 679 does for a company.
drop policy if exists comment_data_row_select on public.comment;
create policy comment_data_row_select on public.comment
  for select to public
  using (
    commentable_type::text = 'data_row'
    and exists (
      select 1 from public.data_row r
       where r.id = comment.commentable_id
         and public.is_workspace_member(r.workspace_id)
    )
  );

-- Reads the table on their own, or may edit it: a view grant alone writes nothing.
drop policy if exists comment_data_row_insert on public.comment;
create policy comment_data_row_insert on public.comment
  for insert to public
  with check (
    commentable_type::text = 'data_row'
    and author_id is not null
    and author_user_id is null
    and exists (
      select 1
        from public.data_row r
        join public.member m on m.workspace_id = r.workspace_id
       where r.id = comment.commentable_id
         and m.id = comment.author_id
         and m.user_id = auth.uid()
         and (public.data_table_visible_ungranted(r.table_id, auth.uid())
              or public.data_table_editable_by(r.table_id, auth.uid()))
    )
  );

-- Resolving only: 681's guard keeps the words, the author and the record.
drop policy if exists comment_data_row_resolve on public.comment;
create policy comment_data_row_resolve on public.comment
  for update to public
  using (
    commentable_type::text = 'data_row'
    and exists (
      select 1 from public.data_row r
       where r.id = comment.commentable_id
         and (public.data_table_visible_ungranted(r.table_id, auth.uid())
              or public.data_table_editable_by(r.table_id, auth.uid()))
    )
  );

-- 681's helper, with the row's workspace: without it nobody is the author of
-- a row's comment, and an edit of one's own words is refused.
create or replace function public.comment_written_by_me(
  p_author_id uuid,
  p_author_user_id uuid,
  p_commentable_type text,
  p_commentable_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws uuid;
begin
  if auth.uid() is null then
    return false;
  end if;
  if p_author_user_id is not null then
    return p_author_user_id = auth.uid();
  end if;
  if p_author_id is null then
    return false;
  end if;
  v_ws := case p_commentable_type
    when 'action' then (select t.workspace_id from public.actions a join public.team t on t.id = a.team_id where a.id = p_commentable_id)
    when 'capture' then (select c.workspace_id from public.captures c where c.id = p_commentable_id)
    when 'document' then (select d.workspace_id from public.document d where d.id = p_commentable_id)
    when 'project' then (select p.workspace_id from public.projects p where p.id = p_commentable_id)
    when 'contact' then (select c.workspace_id from public.contact c where c.id = p_commentable_id)
    when 'company' then (select c.workspace_id from public.company c where c.id = p_commentable_id)
    when 'data_row' then (select r.workspace_id from public.data_row r where r.id = p_commentable_id)
    else null
  end;
  if v_ws is null then
    return false;
  end if;
  return exists (
    select 1 from public.member m
     where m.id = p_author_id
       and m.user_id = auth.uid()
       and m.workspace_id = v_ws
  );
end;
$$;

revoke all on function public.comment_written_by_me(uuid, uuid, text, uuid) from public;
grant execute on function public.comment_written_by_me(uuid, uuid, text, uuid) to authenticated, anon, service_role;

-- ── B. A view of one row's actions ──────────────────────────────────────────
-- Spelled as 257 and 529 spell it: the lockstep tests read the newest CHECK by this form.
ALTER TABLE public.view DROP CONSTRAINT IF EXISTS view_scope_type_check;
ALTER TABLE public.view
  ADD CONSTRAINT view_scope_type_check
  CHECK (scope_type IS NULL OR scope_type IN ('project', 'initiative', 'contact', 'company', 'prospect_list', 'eval_suite', 'data_table', 'data_row'));

-- ── C. A notification about a row ───────────────────────────────────────────
alter table public.notification drop constraint if exists notification_target_type_check;
alter table public.notification add constraint notification_target_type_check check (target_type in (
  'action', 'capture', 'document', 'project', 'contact', 'company',
  'cycle', 'comment', 'decision', 'share', 'flow_run', 'flow', 'agent_run',
  'initiative',
  'work_item', 'email_draft', 'sequence',
  'team_chat_message', 'team_chat_channel',
  'canvas', 'spreadsheet',
  'github_pr',
  'attachment',
  'data_row'
)) not valid;
alter table public.notification validate constraint notification_target_type_check;

notify pgrst, 'reload schema';

commit;

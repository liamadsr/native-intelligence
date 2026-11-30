-- ============================================================
-- 728: a Studio video is shared by link, through the shares captures use
-- ============================================================
-- NUMBER: 728 was assigned by the managing session (11-30): main holds up to
-- 727. Re-list main's migrations before merging, and renumber (the file, this
-- line, src/lib/studio/share-render.ts and
-- src/lib/__tests__/migration-728.test.ts) if main took it meanwhile.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit; with the flag it runs the same, psql only warning that a
-- transaction is already in progress).
--
-- ORDER: any time before or after the code. Until it is applied, the app
-- refuses to make a Studio video's share with a plain sentence (the CHECK
-- below refuses the row) and every other share works as today. After it, the
-- old code never writes a 'studio_video' share.
--
-- Liam, 11-30: "share a recording from Studio without having to export and
-- manually share a file, like a link ... It should use the same sharing
-- settings, not something new." So a Studio video is one more kind in
-- public.share (029, policies 447), nothing beside it
-- (docs/plans/studio-share-link.md).
--
-- What changes:
--   1. share_shareable_type_check (029): 'studio_video' joins 'capture' and
--      'document'. Every existing row passes the wider check.
--   2. public.share_target_visible (447, what a member may write): a
--      'studio_video' branch. The Studio is every member's but a guest's
--      (src/lib/studio/server/auth.ts requireStudio, 624's
--      studio_entity_visible_to): the video is in the workspace, not in the
--      trash, and the caller is a member who is not a guest.
--   3. private.share_link_opens (447, whether a link opens): a 'studio_video'
--      branch: the video is in the share's workspace and not in the trash.
--      The app's copy is src/lib/share-target.ts.
--   4. private.share_follow_studio_trash + trigger on studio_video: a video
--      going to the trash switches off its links (as 447 step 4 does for a
--      capture going private), so a dead link never holds the one-link slot
--      and never comes back if the video is restored.
-- The bodies of 2 and 3 are 447's, plus the new branch: nothing else in them
-- changes. Idempotent: create or replace, drop constraint/trigger if exists.
-- No backslash anywhere in this file.

begin;

SET LOCAL lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. The kinds a share names
-- ------------------------------------------------------------

alter table public.share drop constraint if exists share_shareable_type_check;
alter table public.share
  add constraint share_shareable_type_check
  check (shareable_type in ('capture', 'document', 'studio_video'));

-- ------------------------------------------------------------
-- 2. What a member may write (447's body, plus studio_video)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.share_target_visible(
  p_shareable_type text,
  p_shareable_id uuid,
  p_workspace_id uuid
)
RETURNS boolean AS $$
  SELECT public.is_workspace_member(p_workspace_id)
    AND CASE p_shareable_type
      WHEN 'document' THEN EXISTS (
        SELECT 1 FROM public.document d
        WHERE d.id = p_shareable_id
          AND d.workspace_id = p_workspace_id
          AND (d.visibility = 'workspace' OR d.created_by = public.current_member_id(p_workspace_id))
      )
      WHEN 'capture' THEN EXISTS (
        SELECT 1 FROM public.captures c
        WHERE c.id = p_shareable_id
          AND c.workspace_id = p_workspace_id
          AND (c.visibility = 'workspace' OR c.user_id = auth.uid())
      )
      WHEN 'studio_video' THEN EXISTS (
        SELECT 1 FROM public.studio_video sv
        WHERE sv.id = p_shareable_id
          AND sv.workspace_id = p_workspace_id
          AND sv.archived_at IS NULL
      ) AND EXISTS (
        SELECT 1 FROM public.member m
        WHERE m.workspace_id = p_workspace_id
          AND m.user_id = auth.uid()
          AND m.role IS DISTINCT FROM 'guest'
      )
      ELSE false
    END;
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.share_target_visible(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_target_visible(text, uuid, uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3. Whether a link opens (447's body, plus studio_video)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.share_link_opens(
  p_shareable_type text,
  p_shareable_id uuid,
  p_workspace_id uuid,
  p_created_by uuid
)
RETURNS boolean AS $$
  SELECT CASE p_shareable_type
    WHEN 'document' THEN EXISTS (
      SELECT 1 FROM public.document d
      WHERE d.id = p_shareable_id
        AND d.workspace_id = p_workspace_id
        AND (d.visibility = 'workspace' OR d.created_by = p_created_by)
    )
    WHEN 'capture' THEN EXISTS (
      SELECT 1 FROM public.captures c
      WHERE c.id = p_shareable_id
        AND c.workspace_id = p_workspace_id
        AND (
          c.visibility = 'workspace'
          OR EXISTS (
            SELECT 1 FROM public.member m
            WHERE m.id = p_created_by
              AND m.workspace_id = p_workspace_id
              AND m.user_id = c.user_id
          )
        )
    )
    WHEN 'studio_video' THEN EXISTS (
      SELECT 1 FROM public.studio_video sv
      WHERE sv.id = p_shareable_id
        AND sv.workspace_id = p_workspace_id
        AND sv.archived_at IS NULL
    )
    ELSE false
  END;
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION private.share_link_opens(text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.share_link_opens(text, uuid, uuid, uuid) TO service_role;

-- ------------------------------------------------------------
-- 4. A video going to the trash takes its links with it
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.share_follow_studio_trash()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.share s
  SET is_active = false
  WHERE s.shareable_type = 'studio_video'
    AND s.shareable_id = new.id
    AND s.is_active;
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION private.share_follow_studio_trash() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS share_follow_studio_trash ON public.studio_video;
CREATE TRIGGER share_follow_studio_trash
  AFTER UPDATE OF archived_at ON public.studio_video
  FOR EACH ROW
  WHEN (new.archived_at IS NOT NULL AND old.archived_at IS NULL)
  EXECUTE FUNCTION private.share_follow_studio_trash();

commit;

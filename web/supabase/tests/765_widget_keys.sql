-- DB-level test for migration 765 (the iPhone widget's keys, and what changed
-- for it): no client reads or writes either table, one key per install, a
-- key goes with the membership, a change is written only for a person whose
-- widget can be told and only when something it shows changed, and a
-- person's own press made by the server is credited to them.
-- The TS test (src/lib/widget/__tests__/migration-765.test.ts) pins the
-- file's text; this runs the SQL.
--
-- Run against a database with the migrations applied (never PROD):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/765_widget_keys.sql
-- Prints one line per check and "765 widget_keys: all checks passed".
-- Everything runs in one transaction that is rolled back: throwaway users
-- (each gets a workspace of their own from handle_new_user).

begin;

do $probe$
declare
  u_a constant uuid := '00000000-0000-4000-8000-000000765001'; -- Ana: has the widget
  u_b constant uuid := '00000000-0000-4000-8000-000000765002'; -- Ben: in the same workspace, no widget
  install constant uuid := '00000000-0000-4000-8000-000000765011';
  w1 uuid; t1 uuid; m_a uuid; m_b uuid;
  s_open uuid; s_done uuid;
  todo uuid; todo_b uuid; hint uuid; card uuid; job uuid; draft uuid;
  r record;
  n bigint;
  v_fail int;
  v_report text;
begin
  create temp table t765 (n serial, label text, expected text, got text) on commit drop;

  -- How many changes were written since the last look, as "ana=N ben=N", and forgets them.
  create function pg_temp.seen() returns text language plpgsql as $f$
  declare a bigint; b bigint;
  begin
    select count(*) filter (where user_id = '00000000-0000-4000-8000-000000765001'),
           count(*) filter (where user_id = '00000000-0000-4000-8000-000000765002')
      into a, b from public.widget_change;
    delete from public.widget_change;
    return format('ana=%s ben=%s', a, b);
  end $f$;
  create function pg_temp.expect(p_label text, p_expected text, p_got text) returns void language sql as $f$
    insert into t765 (label, expected, got) values (p_label, p_expected, p_got);
  $f$;

  insert into auth.users (id, email, raw_user_meta_data) values
    (u_a, 'ana-765@example.com', '{"full_name":"Ana Ruiz"}'),
    (u_b, 'ben-765@example.com', '{"full_name":"Ben Okafor"}');
  select workspace_id, id into w1, m_a from public.member where user_id = u_a order by created_at limit 1;
  insert into public.member (workspace_id, user_id, role, display_name) values (w1, u_b, 'member', 'Ben Okafor') returning id into m_b;
  select id into t1 from public.team where workspace_id = w1 order by created_at limit 1;
  select id into s_open from public.workflow_state where team_id = t1 and is_default limit 1;
  select id into s_done from public.workflow_state where team_id = t1 and category = 'completed' order by sort_order limit 1;

  -- ── No token yet: nothing is written ──
  insert into public.widget_key (install_id, user_id, workspace_id, key_hash, bundle_id, environment, expires_at)
  values (install, u_a, w1, repeat('a', 64), 'com.example.app', 'production', now() + interval '90 days');
  insert into public.actions (user_id, workspace_id, team_id, status_id, title) values (u_a, w1, t1, s_open, 'Order boxes') returning id into todo;
  perform pg_temp.expect('no push token: nothing written', 'ana=0 ben=0', pg_temp.seen());

  update public.widget_key set push_token = repeat('b', 64) where install_id = install;

  -- ── To-dos ──
  insert into public.actions (user_id, workspace_id, team_id, status_id, title) values (u_a, w1, t1, s_open, 'Call the florist') returning id into todo;
  perform pg_temp.expect('a to-do made', 'ana=1 ben=0', pg_temp.seen());
  update public.actions set description = 'By phone', priority = 'high' where id = todo;
  perform pg_temp.expect('a change the widget does not show', 'ana=0 ben=0', pg_temp.seen());
  update public.actions set status_id = s_open, title = 'Call the florist' where id = todo;
  perform pg_temp.expect('saved as it was', 'ana=0 ben=0', pg_temp.seen());
  update public.actions set status_id = s_done where id = todo;
  perform pg_temp.expect('completed', 'ana=1 ben=0', pg_temp.seen());
  update public.actions set status_id = s_open, assignee_id = m_b where id = todo;
  perform pg_temp.expect('given away: her list changed', 'ana=1 ben=0', pg_temp.seen());
  update public.actions set due_at = now() where id = todo;
  perform pg_temp.expect('on his list now: not her business', 'ana=0 ben=0', pg_temp.seen());
  update public.actions set assignee_id = m_a where id = todo;
  perform pg_temp.expect('given back', 'ana=1 ben=0', pg_temp.seen());
  insert into public.actions (user_id, workspace_id, team_id, status_id, title, assignee_id) values (u_b, w1, t1, s_open, 'Send the invoice', m_a) returning id into todo_b;
  perform pg_temp.expect('his to-do, given to her', 'ana=1 ben=0', pg_temp.seen());
  insert into public.actions (user_id, workspace_id, team_id, status_id, title, confirmation) values (u_a, w1, t1, s_open, 'Maybe book a hall', 'suggested') returning id into hint;
  perform pg_temp.expect('a suggestion', 'ana=0 ben=0', pg_temp.seen());
  update public.actions set confirmation = 'confirmed' where id = hint;
  perform pg_temp.expect('a suggestion said yes to', 'ana=1 ben=0', pg_temp.seen());
  delete from public.actions where id = todo_b;
  perform pg_temp.expect('deleted', 'ana=1 ben=0', pg_temp.seen());

  -- ── Cards ──
  insert into public.attention_item (workspace_id, member_id, kind, title) values (w1, m_a, 'question', 'Which date?') returning id into card;
  perform pg_temp.expect('a card', 'ana=1 ben=0', pg_temp.seen());
  update public.attention_item set status = 'accepted', resolved_at = now() where id = card;
  perform pg_temp.expect('a card settled', 'ana=1 ben=0', pg_temp.seen());
  update public.attention_item set title = 'Which day?' where id = card;
  perform pg_temp.expect('a settled card edited', 'ana=0 ben=0', pg_temp.seen());
  insert into public.attention_item (workspace_id, member_id, kind, title) values (w1, m_b, 'question', 'For Ben');
  perform pg_temp.expect('a card of somebody without the widget', 'ana=0 ben=0', pg_temp.seen());

  -- ── Work ──
  insert into public.tracked_job (workspace_id, member_id, kind, status, title) values (w1, m_a, 'agent_run', 'running', 'Draft the menu') returning id into job;
  perform pg_temp.expect('work that only runs', 'ana=0 ben=0', pg_temp.seen());
  update public.tracked_job set current_step = 'Writing', last_beat_at = now() where id = job;
  perform pg_temp.expect('a beat', 'ana=0 ben=0', pg_temp.seen());
  update public.tracked_job set status = 'needs_input' where id = job;
  perform pg_temp.expect('work that asks', 'ana=1 ben=0', pg_temp.seen());
  update public.tracked_job set status = 'running' where id = job;
  perform pg_temp.expect('work answered', 'ana=1 ben=0', pg_temp.seen());
  update public.tracked_job set status = 'done' where id = job;
  perform pg_temp.expect('work done', 'ana=0 ben=0', pg_temp.seen());
  insert into public.tracked_job (workspace_id, member_id, kind, status, title, source) values (w1, m_a, 'agent_run', 'queued', 'On it', jsonb_build_object('action_id', todo)) returning id into job;
  perform pg_temp.expect('an agent takes up a to-do', 'ana=1 ben=0', pg_temp.seen());
  update public.tracked_job set status = 'running' where id = job;
  perform pg_temp.expect('and starts', 'ana=0 ben=0', pg_temp.seen());
  update public.tracked_job set status = 'failed' where id = job;
  perform pg_temp.expect('and lets go of it', 'ana=1 ben=0', pg_temp.seen());

  -- ── Drafts ──
  insert into public.email_draft (workspace_id, user_id, status, subject) values (w1, u_a, 'pending_review', 'Menu') returning id into draft;
  perform pg_temp.expect('a draft waits', 'ana=1 ben=0', pg_temp.seen());
  update public.email_draft set body_text = 'Hello', status = 'edited' where id = draft;
  perform pg_temp.expect('a draft edited still waits', 'ana=0 ben=0', pg_temp.seen());
  update public.email_draft set status = 'sent' where id = draft;
  perform pg_temp.expect('a draft sent', 'ana=1 ben=0', pg_temp.seen());

  -- ── Inside a workspace merge nothing is written ──
  perform set_config('dial8.workspace_merge', 'on', true);
  update public.actions set title = 'Call the florist again' where id = todo;
  perform set_config('dial8.workspace_merge', '', true);
  perform pg_temp.expect('inside a merge', 'ana=0 ben=0', pg_temp.seen());

  -- ── One row per install, by hash and by install ──
  begin
    insert into public.widget_key (install_id, user_id, workspace_id, key_hash, bundle_id, environment, expires_at)
    values (install, u_b, w1, repeat('c', 64), 'com.example.app', 'production', now());
    perform pg_temp.expect('a second key for an install', 'refused', 'added');
  exception when unique_violation then
    perform pg_temp.expect('a second key for an install', 'refused', 'refused');
  end;

  -- ── No client touches the tables or the functions ──
  for r in select t.name, p.role, x.priv
             from (values ('widget_key'), ('widget_change')) t(name),
                  (values ('anon'), ('authenticated')) p(role),
                  (values ('select'), ('insert'), ('update'), ('delete')) x(priv)
  loop
    perform pg_temp.expect(format('%s may %s %s', r.role, r.priv, r.name), 'false', has_table_privilege(r.role, 'public.' || r.name, r.priv)::text);
  end loop;
  for r in select p.proname, p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'widget%' loop
    perform pg_temp.expect(r.proname || ' by a client', 'false', (has_function_privilege('anon', r.oid, 'execute') or has_function_privilege('authenticated', r.oid, 'execute'))::text);
  end loop;
  select count(*) into n from pg_class c where c.relname in ('widget_key', 'widget_change') and c.relnamespace = 'public'::regnamespace and c.relrowsecurity;
  perform pg_temp.expect('row level security on both', '2', n::text);

  -- ── Who did it ──
  perform set_config('request.headers', json_build_object('x-activity-actor', 'member', 'x-activity-user', u_a)::text, true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select * into r from public.entity_activity_actor();
  perform pg_temp.expect('the server, for a member', 'member ' || u_a, r.actor_kind || ' ' || r.actor_user_id);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  select * into r from public.entity_activity_actor();
  perform pg_temp.expect('an anonymous request saying so', 'system', r.actor_kind || coalesce(' ' || r.actor_user_id, ''));
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', u_b)::text, true);
  select * into r from public.entity_activity_actor();
  perform pg_temp.expect('a signed-in person naming another', 'member ' || u_b, r.actor_kind || ' ' || r.actor_user_id);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', json_build_object('x-activity-actor', 'agent', 'x-activity-user', u_a)::text, true);
  select * into r from public.entity_activity_actor();
  perform pg_temp.expect('an agent, as before', 'agent ' || u_a, r.actor_kind || ' ' || r.actor_user_id);
  perform set_config('request.headers', '{"x-activity-actor":"member","x-activity-user":"nobody"}', true);
  select * into r from public.entity_activity_actor();
  perform pg_temp.expect('a member without an id', 'system', r.actor_kind || coalesce(' ' || r.actor_user_id, ''));
  perform set_config('request.headers', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- ── A key goes with the membership, and only there ──
  insert into public.widget_key (install_id, user_id, workspace_id, key_hash, bundle_id, environment, expires_at)
  select gen_random_uuid(), u_b, m.workspace_id, md5(m.id::text) || md5(m.id::text), 'com.example.app', 'production', now() + interval '1 day'
    from public.member m where m.user_id = u_b;
  delete from public.member where id = m_b;
  select count(*) into n from public.widget_key where user_id = u_b and workspace_id = w1;
  perform pg_temp.expect('his key for the workspace he left', '0', n::text);
  select count(*) into n from public.widget_key where user_id = u_b;
  perform pg_temp.expect('his key for his own workspace', '1', n::text);
  select count(*) into n from public.widget_key where user_id = u_a;
  perform pg_temp.expect('her key', '1', n::text);

  select count(*) filter (where got is distinct from expected),
         string_agg(format('%s %s: %s%s', case when got is distinct from expected then 'FAIL' else 'ok  ' end, label, got,
                           case when got is distinct from expected then ' (expected ' || expected || ')' else '' end), e'\n' order by t765.n)
    into v_fail, v_report from t765;
  if v_fail > 0 then
    raise exception '765 widget_keys: % failed%', v_fail, e'\n' || v_report;
  end if;
  raise notice '%', v_report || e'\n765 widget_keys: all checks passed';
end
$probe$;

rollback;

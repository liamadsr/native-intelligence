-- ============================================================
-- 768: Visitors: who comes to a business's website
-- ============================================================
-- NUMBER: 768 is the first free number when this was written: main's newest
-- is 766, and 750, 755 to 762, 764 and 767 belong to open pull requests.
-- Re-list main's migrations before merging, and renumber (the file, this line
-- and src/lib/site-visits/__tests__/migration-768.pglite.test.ts) if it is
-- taken. If another migration that changes _wsmerge_generic_restamp lands
-- first, carry its changes over here: this file restates it.
--
-- HOW TO APPLY: on the server's database, as the row "Apply a database
-- migration" in deploy/README.md says: piped into psql in the database
-- container, `-v ON_ERROR_STOP=1`, WITHOUT --single-transaction (it holds its
-- own begin/commit). It ends by telling the data API to reload its schema.
-- Safe to run twice: every statement is guarded. Needs 763 and 766.
--
-- PROD ORDER: apply this BEFORE rolling out the code that reads it. The code
-- before it reads none of this, so applying it early is harmless.
--
-- What it does:
--   1. site_chat learns whether its line counts visits, since when, and how
--      long one visit is kept. Off until an owner starts it.
--   2. site_visit: one visit. site_page_view: a page opened in it. No network
--      address is in either: `visitor` is a hash under a secret that changes
--      each month, and the old secret is deleted.
--   3. site_day: totals for a day, by source and by page. Nothing in it is
--      about one person. Visitors whose visits are never kept (Europe, and
--      browsers that ask not to be tracked) are added to its only_ columns.
--   4. site_visit_secret: this month's secret.
--   5. Functions: writing a batch, one day's totals, the page's figures, the
--      year's months, and names as one member may see them.
--   6. A merged contact's visits follow it, a deleted lead's go with it, and
--      the workspace merge learns about all of it.
-- Service role only: a member reads through the app (src/lib/site-visits).

begin;

SET LOCAL lock_timeout = '5s';

-- 1. Counting, on the website's one line ----------------------------------------------

alter table public.site_chat
  add column if not exists counting boolean not null default false,
  add column if not exists counting_since timestamptz,
  add column if not exists counting_stopped_at timestamptz,
  -- "Not now" on the question whether to count.
  add column if not exists counting_asked_at timestamptz,
  add column if not exists visit_keep_days integer not null default 90,
  -- The last day that had more page views than we keep one by one.
  add column if not exists visits_full_on date;
alter table public.site_chat drop constraint if exists site_chat_visit_keep_days_check;
alter table public.site_chat add constraint site_chat_visit_keep_days_check check (visit_keep_days between 30 and 365);

-- 2. Visits ----------------------------------------------------------------------------

create table if not exists public.site_visit (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  site_id uuid not null references public.site_chat (id) on delete cascade,
  visitor text not null check (visitor ~ '^[0-9a-f]{64}$'),
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- 'google', 'maps', 'direct', 'assistant', 'email', 'instagram'…, or the host that sent them.
  source text not null check (char_length(source) between 1 and 120),
  campaign text check (char_length(campaign) <= 120),
  town text check (char_length(town) <= 80),
  region text check (char_length(region) <= 80),
  country text check (country ~ '^[A-Z]{2}$'),
  device text not null default 'computer' check (device in ('phone', 'computer', 'tablet')),
  -- "An iPhone", "A Windows computer".
  device_name text check (char_length(device_name) <= 40),
  -- Worked out from the pages below each time one is written.
  seconds integer not null default 0,
  pages integer not null default 0,
  first_path text check (char_length(first_path) <= 300),
  last_path text check (char_length(last_path) <= 300),
  last_title text check (char_length(last_title) <= 160),
  top_title text check (char_length(top_title) <= 160),
  top_seconds integer not null default 0,
  -- Their visits before this one that we know of, and where the last of them came from.
  before_count integer not null default 0,
  before_source text check (char_length(before_source) <= 120),
  before_at timestamptz,
  -- How they got in touch: {chat, form, booked, called}, and when they first did.
  touched text[] not null default '{}' check (touched <@ array['chat', 'form', 'booked', 'called']::text[] and cardinality(touched) <= 4),
  touched_at timestamptz,
  thread_id uuid references public.site_chat_thread (id) on delete set null,
  entry_id uuid references public.website_form_entry (id) on delete set null,
  booking_id uuid references public.meeting_booking (id) on delete set null,
  -- Who it turned out to be, once they wrote, booked or sent a form. Theirs to have deleted.
  contact_id uuid references public.contact (id) on delete cascade,
  -- They wrote, booked or sent the form in this very visit. Otherwise the name is the same browser's, from another one.
  contact_own boolean not null default false,
  -- Why it is left out: 'fast', 'no_time'.
  robot text check (robot in ('fast', 'no_time')),
  check (last_seen_at >= started_at)
);
create index if not exists site_visit_site_idx on public.site_visit (site_id, started_at desc);
create index if not exists site_visit_seen_idx on public.site_visit (site_id, last_seen_at desc);
create index if not exists site_visit_visitor_idx on public.site_visit (site_id, visitor, last_seen_at desc);
create index if not exists site_visit_workspace_idx on public.site_visit (workspace_id);
create index if not exists site_visit_contact_idx on public.site_visit (contact_id) where contact_id is not null;
create index if not exists site_visit_thread_idx on public.site_visit (thread_id) where thread_id is not null;
create index if not exists site_visit_entry_idx on public.site_visit (entry_id) where entry_id is not null;
create index if not exists site_visit_booking_idx on public.site_visit (booking_id) where booking_id is not null;

create table if not exists public.site_page_view (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  visit_id uuid not null references public.site_visit (id) on delete cascade,
  -- The page's own id for this opening of it: heard of ten times, it is one row.
  view_key text not null check (view_key ~ '^[A-Za-z0-9_-]{6,24}$'),
  path text not null check (char_length(path) between 1 and 300),
  title text check (char_length(title) <= 160),
  opened_at timestamptz not null default now(),
  -- On their screen, not merely open.
  seconds integer not null default 0 check (seconds between 0 and 86400),
  -- What they did there: [{what, at}].
  did jsonb not null default '[]'::jsonb check (jsonb_typeof(did) = 'array' and jsonb_array_length(did) <= 20),
  unique (visit_id, view_key)
);
create index if not exists site_page_view_workspace_idx on public.site_page_view (workspace_id);

-- 3. Totals -----------------------------------------------------------------------------

create table if not exists public.site_day (
  workspace_id uuid not null references public.workspace (id) on delete cascade,
  site_id uuid not null references public.site_chat (id) on delete cascade,
  -- In the website's own time zone (site_chat.time_zone).
  day date not null,
  -- 'all': the whole day. 'source': one source. 'page': one page.
  kind text not null check (kind in ('all', 'source', 'page')),
  key text not null default '' check (char_length(key) <= 300),
  label text check (char_length(label) <= 160),
  -- From the visits we keep: worked out again each night while they are kept.
  visits integer not null default 0,
  people integer not null default 0,
  touched integer not null default 0,
  -- How many visits were how long (./site_visit_bucket): two days can be added, and a middle still found.
  lengths integer[] not null default '{}',
  -- From the visitors whose visits we never keep: added as they come.
  only_visits integer not null default 0,
  only_touched integer not null default 0,
  left_out integer not null default 0,
  -- Nobody was counted: the line was gone, or counting was stopped.
  missed boolean not null default false,
  primary key (site_id, day, kind, key)
);
create index if not exists site_day_workspace_idx on public.site_day (workspace_id);

-- 4. This month's secret -----------------------------------------------------------------

create table if not exists public.site_visit_secret (
  month date primary key,
  secret text not null check (char_length(secret) between 32 and 200)
);

alter table public.site_visit enable row level security;
alter table public.site_page_view enable row level security;
alter table public.site_day enable row level security;
alter table public.site_visit_secret enable row level security;
revoke all on table public.site_visit, public.site_page_view, public.site_day, public.site_visit_secret from public, anon, authenticated;
grant select, insert, update, delete on table public.site_visit, public.site_page_view, public.site_day, public.site_visit_secret to service_role;

-- 5. Functions ----------------------------------------------------------------------------

-- The month's secret: made by whoever asks first. Every other month's goes, so its ids can't be worked out again.
create or replace function public.site_visit_secret_of(p_month date, p_fresh text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v text;
begin
  insert into public.site_visit_secret (month, secret) values (p_month, p_fresh) on conflict (month) do nothing;
  delete from public.site_visit_secret where month < p_month;
  select secret into v from public.site_visit_secret where month = p_month;
  return v;
end;
$$;

-- A length's place in `lengths`: 1 is under 5 seconds, and each next one is about a quarter longer.
create or replace function public.site_visit_bucket(p_seconds integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_seconds < 5 then 1 else least(40, 2 + floor(ln(p_seconds / 5.0) / ln(1.25))::integer) end;
$$;

create or replace function public.site_visit_add(a integer[], b integer[])
returns integer[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(coalesce(a[i], 0) + coalesce(b[i], 0) order by i), '{}')
    from generate_series(1, greatest(cardinality(a), cardinality(b))) i;
$$;

-- The middle one of those lengths, in seconds; null where there are none.
create or replace function public.site_visit_middle(p_lengths integer[])
returns integer
language sql
immutable
set search_path = ''
as $$
  with b as (
    select i, n, sum(n) over (order by i) upto, sum(n) over () total
      from unnest(p_lengths) with ordinality u(n, i)
  )
  select case when i = 1 then 3 else round(5 * power(1.25, i - 1.5))::integer end
    from b where total > 0 and upto * 2 >= total order by i limit 1;
$$;

-- One more for a day, from a visitor whose visit isn't kept.
create or replace function public.site_day_add(p_rows jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.site_day as d (workspace_id, site_id, day, kind, key, label, only_visits, only_touched, left_out)
  select r.workspace_id, r.site_id, r.day, r.kind, coalesce(r.key, ''), max(r.label), sum(coalesce(r.visits, 0)), sum(coalesce(r.touched, 0)), sum(coalesce(r.left_out, 0))
    from jsonb_to_recordset(p_rows) r(workspace_id uuid, site_id uuid, day date, kind text, key text, label text, visits integer, touched integer, left_out integer)
    join public.site_chat s on s.id = r.site_id and s.workspace_id = r.workspace_id
   group by 1, 2, 3, 4, 5
  on conflict (site_id, day, kind, key) do update set
    label = coalesce(excluded.label, d.label),
    only_visits = d.only_visits + excluded.only_visits,
    only_touched = d.only_touched + excluded.only_touched,
    left_out = d.left_out + excluded.left_out,
    missed = false;
$$;

-- A few seconds of visits at once: the new ones, the pages heard of, and what was done on them.
create or replace function public.site_visit_write(p_visits jsonb, p_views jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ids uuid[];
begin
  insert into public.site_visit (id, workspace_id, site_id, visitor, started_at, last_seen_at, source, campaign, town, region, country, device, device_name, first_path, before_count, before_source, before_at, contact_id)
  select r.id, r.workspace_id, r.site_id, r.visitor, r.at, r.at, case when r.again then coalesce(b.source, r.source) else r.source end, r.campaign, r.town, r.region, r.country, r.device, r.device_name, r.first_path,
         (select count(*) from public.site_visit p where p.site_id = r.site_id and p.visitor = r.visitor and p.robot is null), b.source, b.started_at,
         -- The same browser as before. Where that was two different people, it is nobody.
         (select case when count(distinct p.contact_id) = 1 then min(p.contact_id::text)::uuid end from public.site_visit p where p.site_id = r.site_id and p.visitor = r.visitor and p.contact_own and p.contact_id is not null)
    from jsonb_to_recordset(p_visits) r(id uuid, workspace_id uuid, site_id uuid, visitor text, at timestamptz, source text, campaign text, town text, region text, country text, device text, device_name text, first_path text, again boolean)
    join public.site_chat s on s.id = r.site_id and s.workspace_id = r.workspace_id and s.counting
    left join lateral (select p.source, p.started_at from public.site_visit p where p.site_id = r.site_id and p.visitor = r.visitor and p.robot is null order by p.started_at desc limit 1) b on true
  on conflict (id) do nothing;

  insert into public.site_page_view as v (workspace_id, visit_id, view_key, path, title, opened_at, seconds, did)
  select s.workspace_id, s.id, r.view_key, r.path, r.title, r.at, least(86400, greatest(0, r.seconds)), coalesce(r.did, '[]'::jsonb)
    from jsonb_to_recordset(p_views) r(visit_id uuid, site_id uuid, view_key text, path text, title text, at timestamptz, seconds integer, did jsonb)
    join public.site_visit s on s.id = r.visit_id and s.site_id = r.site_id
   -- As many pages as the app keeps of one visit (VISITS.views), whoever asks for more.
   where exists (select 1 from public.site_page_view h where h.visit_id = s.id and h.view_key = r.view_key)
      or (select count(*) from public.site_page_view h where h.visit_id = s.id) < 300
  on conflict (visit_id, view_key) do update set
    title = coalesce(excluded.title, v.title),
    seconds = greatest(v.seconds, excluded.seconds),
    did = case when jsonb_array_length(v.did) + jsonb_array_length(excluded.did) <= 20 then v.did || excluded.did else v.did end;

  select array_agg(distinct r.visit_id) into ids from jsonb_to_recordset(p_views) r(visit_id uuid);
  update public.site_visit s set
    last_seen_at = greatest(s.last_seen_at, x.heard),
    seconds = t.seconds, pages = t.pages,
    -- Left at once, and back before half an hour: somebody was there after all.
    robot = case when s.robot = 'no_time' and (t.seconds > 0 or t.called or t.sent) then null else s.robot end, last_path = l.path, last_title = l.title, top_title = m.title, top_seconds = coalesce(m.seconds, 0),
    touched = s.touched || (case when t.called and not 'called' = any (s.touched) then array['called'] else '{}'::text[] end) || (case when t.sent and not 'form' = any (s.touched) then array['form'] else '{}'::text[] end),
    touched_at = coalesce(s.touched_at, case when t.called or t.sent then x.heard end)
  from (select r.visit_id, max(r.heard) heard from jsonb_to_recordset(p_views) r(visit_id uuid, heard timestamptz) group by 1) x
  cross join lateral (
    select least(2000000000, sum(v.seconds))::integer seconds, count(distinct v.path)::integer pages, coalesce(bool_or(v.did @> '[{"what":"called"}]'), false) called, coalesce(bool_or(v.did @> '[{"what":"form"}]'), false) sent
      from public.site_page_view v where v.visit_id = x.visit_id
  ) t
  cross join lateral (select v.path, v.title from public.site_page_view v where v.visit_id = x.visit_id order by v.opened_at desc, v.id desc limit 1) l
  cross join lateral (
    select (array_agg(v.title order by v.opened_at desc))[1] title, least(2000000000, sum(v.seconds))::integer seconds
      from public.site_page_view v where v.visit_id = x.visit_id group by v.path order by 2 desc, min(v.opened_at) limit 1
  ) m
  where s.id = x.visit_id and s.id = any (ids);
end;
$$;

-- They got in touch during this visit.
create or replace function public.site_visit_touch(p_site uuid, p_visit uuid, p_how text, p_at timestamptz, p_thread uuid, p_entry uuid, p_booking uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.site_visit v set
    touched = case when p_how = any (v.touched) then v.touched else v.touched || p_how end,
    touched_at = coalesce(v.touched_at, greatest(p_at, v.started_at)),
    last_seen_at = greatest(v.last_seen_at, p_at),
    robot = nullif(v.robot, 'no_time'),
    thread_id = coalesce((select t.id from public.site_chat_thread t where t.id = p_thread and t.workspace_id = v.workspace_id), v.thread_id),
    entry_id = coalesce((select e.id from public.website_form_entry e where e.id = p_entry and e.workspace_id = v.workspace_id), v.entry_id),
    booking_id = coalesce((select b.id from public.meeting_booking b where b.id = p_booking and b.workspace_id = v.workspace_id), v.booking_id)
   where v.id = p_visit and v.site_id = p_site;
$$;

-- Who they were: the contact of their own chat, entry or booking, whatever name the visit had before; then the same
-- browser's other visits this month, unless two different people used it: then those are nobody's. Returns how many changed.
create or replace function public.site_visit_name_them(p_workspace uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
  m integer;
begin
  update public.site_visit v set contact_id = w.contact_id, contact_own = true
    from (select x.id, c.id as contact_id from public.site_visit x
            left join public.site_chat_thread t on t.id = x.thread_id
            left join public.website_form_entry e on e.id = x.entry_id
            left join public.meeting_booking b on b.id = x.booking_id
            join public.contact o on o.id = coalesce(t.contact_id, e.contact_id, b.contact_id)
            join public.contact c on c.id = coalesce(o.merged_into_contact_id, o.id) and c.workspace_id = x.workspace_id
           where (x.thread_id is not null or x.entry_id is not null or x.booking_id is not null)
             and (x.contact_id is distinct from c.id or not x.contact_own)
             and (p_workspace is null or x.workspace_id = p_workspace)) w
   where v.id = w.id;
  get diagnostics n = row_count;
  if n > 0 then
    with known as (
      select site_id, visitor, case when count(distinct contact_id) = 1 then min(contact_id::text)::uuid end contact_id
        from public.site_visit
       where contact_own and contact_id is not null and (p_workspace is null or workspace_id = p_workspace) and started_at > now() - interval '32 days'
       group by site_id, visitor
    )
    update public.site_visit v set contact_id = k.contact_id
      from known k
     where not v.contact_own and v.site_id = k.site_id and v.visitor = k.visitor and v.contact_id is distinct from k.contact_id
       and (v.touched = '{}' or v.contact_id is not null);
    get diagnostics m = row_count;
    n := n + m;
  end if;
  return n;
end;
$$;

-- One day's totals from the visits we have, over what was there. Run again, it is the same.
create or replace function public.site_day_settle(p_site uuid, p_day date, p_missed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.site_chat;
  a timestamptz;
  b timestamptz;
begin
  select * into s from public.site_chat where id = p_site;
  if s.id is null then return; end if;
  a := p_day::timestamp at time zone s.time_zone;
  b := (p_day + 1)::timestamp at time zone s.time_zone;
  update public.site_day set visits = 0, people = 0, touched = 0, lengths = '{}' where site_id = p_site and day = p_day;
  with v as (select * from public.site_visit where site_id = p_site and started_at >= a and started_at < b and robot is null),
  sized as (select g.k, g.key, array_agg(coalesce(c.n, 0) order by i) lengths from (select 'all' k, '' key union select 'source', source from v) g
      cross join generate_series(1, 40) i
      left join (select grouping(source) all_, source, public.site_visit_bucket(seconds) bucket, count(*)::integer n from v group by grouping sets ((public.site_visit_bucket(seconds)), (source, public.site_visit_bucket(seconds)))) c
        on c.bucket = i and ((g.k = 'all' and c.all_ = 1) or (g.k = 'source' and c.all_ = 0 and c.source = g.key)) group by 1, 2),
  rows as (
    select 'all' kind, '' key, null::text label, count(*)::integer visits, count(distinct visitor)::integer people, (count(*) filter (where touched <> '{}'))::integer touched from v
    union all
    select 'source', source, null, count(*)::integer, count(distinct visitor)::integer, (count(*) filter (where touched <> '{}'))::integer from v group by source
    union all
    select 'page', p.path, (array_agg(p.title order by p.opened_at desc))[1], count(distinct v.id)::integer, count(distinct v.visitor)::integer, (count(distinct v.id) filter (where v.touched <> '{}'))::integer
      from v join public.site_page_view p on p.visit_id = v.id group by p.path
  )
  insert into public.site_day as d (workspace_id, site_id, day, kind, key, label, visits, people, touched, lengths, missed)
  select s.workspace_id, p_site, p_day, r.kind, r.key, r.label, r.visits, r.people, r.touched, coalesce(z.lengths, '{}'), p_missed and r.kind = 'all' and r.visits = 0
    from rows r left join sized z on z.k = r.kind and z.key = r.key
  on conflict (site_id, day, kind, key) do update set
    label = coalesce(excluded.label, d.label), visits = excluded.visits, people = excluded.people, touched = excluded.touched, lengths = excluded.lengths,
    -- A day nobody was counted on stays one, when the line is back or counting goes on.
    missed = (excluded.missed or (d.missed and excluded.kind = 'all' and excluded.visits = 0)) and d.only_visits = 0;
end;
$$;

-- The page's figures for some days (the last one included), from one source or from all. People are who came at least once.
create or replace function public.site_visit_figures(p_site uuid, p_from date, p_to date, p_source text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.site_chat;
  a timestamptz;
  b timestamptz;
  only_visits integer;
  only_touched integer;
  out_of jsonb;
begin
  select * into s from public.site_chat where id = p_site;
  if s.id is null then return null; end if;
  a := p_from::timestamp at time zone s.time_zone;
  b := (p_to + 1)::timestamp at time zone s.time_zone;
  select coalesce(sum(d.only_visits), 0), least(coalesce(sum(d.only_touched), 0), coalesce(sum(d.only_visits), 0)) into only_visits, only_touched
    from public.site_day d where d.site_id = p_site and d.day between p_from and p_to
     and d.kind = (case when p_source is null then 'all' else 'source' end) and d.key = coalesce(p_source, '');
  with v as materialized (
    select x.*, (x.started_at at time zone s.time_zone)::date as day from public.site_visit x
     where x.site_id = p_site and x.started_at >= a and x.started_at < b and x.robot is null and (p_source is null or x.source = p_source)
  ),
  p as materialized (select g.path, g.title, g.opened_at, g.seconds, v.id, v.visitor, v.touched from v join public.site_page_view g on g.visit_id = v.id)
  select jsonb_build_object(
    'visits', (select count(*) from v) + only_visits,
    'people', (select count(distinct visitor) from v) + only_visits,
    'touched', (select count(distinct visitor) from v where touched <> '{}') + only_touched,
    'typical', (select round(percentile_cont(0.5) within group (order by seconds))::integer from v),
    'how', (select coalesce(jsonb_object_agg(w, n), '{}'::jsonb) from (select w, count(distinct visitor) n from v, unnest(v.touched) w group by w) k),
    'leftOut', (select coalesce(sum(d.left_out), 0) from public.site_day d where d.site_id = p_site and d.day between p_from and p_to and d.kind = 'all')
             + (select count(*) from public.site_visit x where x.site_id = p_site and x.started_at >= a and x.started_at < b and x.robot is not null),
    'days', (select jsonb_agg(jsonb_build_object('day', g.day::date, 'visits', coalesce(c.n, 0) + coalesce(d.only_visits, 0), 'missed', coalesce(d.missed, false) and coalesce(c.n, 0) = 0) order by g.day)
       from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(day)
       left join (select day, count(*) n from v group by day) c on c.day = g.day::date
       left join public.site_day d on d.site_id = p_site and d.day = g.day::date and d.kind = (case when p_source is null then 'all' else 'source' end) and d.key = coalesce(p_source, '')),
    'sources', case when p_source is null then (select coalesce(jsonb_agg(to_jsonb(k) order by k.people desc, k.key), '[]'::jsonb) from (
       select key, sum(people)::integer people, sum(touched)::integer touched from (
         select source as key, count(distinct visitor) people, count(distinct visitor) filter (where touched <> '{}') touched from v group by source
         union all
         select d.key, d.only_visits, d.only_touched from public.site_day d where d.site_id = p_site and d.day between p_from and p_to and d.kind = 'source' and d.only_visits + d.only_touched > 0
       ) u group by key order by 2 desc, 1 limit 50) k) end,
    'pages', (select coalesce(jsonb_agg(to_jsonb(k) order by k.people desc, k.path), '[]'::jsonb) from (
       select path, (array_agg(title order by at desc nulls last) filter (where title is not null))[1] title, sum(people)::integer people, sum(touched)::integer touched, max(typical) typical from (
         select path, (array_agg(title order by opened_at desc))[1] title, max(opened_at) at, count(distinct visitor) people, count(distinct visitor) filter (where touched <> '{}') touched,
                (select round(percentile_cont(0.5) within group (order by y.sec))::integer from (select sum(q.seconds) sec from p q where q.path = p.path group by q.id) y) typical
           from p group by path
         union all
         select d.key, d.label, null, d.only_visits, 0, null from public.site_day d where p_source is null and d.site_id = p_site and d.day between p_from and p_to and d.kind = 'page' and d.only_visits > 0
       ) u group by path order by 3 desc, 1 limit 12) k),
    'first', (select coalesce(jsonb_agg(to_jsonb(k) order by k.people desc, k.path), '[]'::jsonb) from (
       select v.first_path path, (select (array_agg(q.title order by q.opened_at desc))[1] from p q where q.path = v.first_path) title, count(distinct visitor)::integer people, (count(distinct visitor) filter (where touched <> '{}'))::integer touched
         from v where v.first_path is not null group by v.first_path order by 3 desc, 1 limit 8) k),
    'places', (select coalesce(jsonb_agg(to_jsonb(k) order by k.people desc), '[]'::jsonb) from (select town, region, country, count(distinct visitor)::integer people from v group by 1, 2, 3 order by 4 desc limit 500) k),
    'devices', (select coalesce(jsonb_object_agg(device, n), '{}'::jsonb) from (select device, count(distinct visitor) n from v group by device) k)
  ) into out_of;
  return out_of;
end;
$$;

-- Month by month, from the totals: today's visits are added as they are now.
create or replace function public.site_visit_months(p_site uuid, p_from date, p_today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.site_chat;
  a timestamptz;
  lengths integer[];
  out_of jsonb;
begin
  select * into s from public.site_chat where id = p_site;
  if s.id is null then return null; end if;
  a := p_today::timestamp at time zone s.time_zone;
  with t as (
    select d.day, d.visits + d.only_visits visits, d.touched + d.only_touched touched, d.lengths l from public.site_day d
     where d.site_id = p_site and d.kind = 'all' and d.day >= p_from and d.day < p_today
    union all
    select p_today, (select count(*) from public.site_visit v where v.site_id = p_site and v.started_at >= a and v.robot is null)::integer + coalesce((select d.only_visits from public.site_day d where d.site_id = p_site and d.kind = 'all' and d.day = p_today), 0),
           (select count(*) from public.site_visit v where v.site_id = p_site and v.started_at >= a and v.robot is null and v.touched <> '{}')::integer + coalesce((select d.only_touched from public.site_day d where d.site_id = p_site and d.kind = 'all' and d.day = p_today), 0),
           (select array_agg(coalesce(c.n, 0) order by i) from generate_series(1, 40) i left join (select public.site_visit_bucket(v.seconds) b, count(*)::integer n from public.site_visit v where v.site_id = p_site and v.started_at >= a and v.robot is null group by 1) c on c.b = i)
  ),
  sums as (select i, sum(t.l[i])::integer n from t, generate_series(1, 40) i group by i)
  select jsonb_build_object(
    'typical', public.site_visit_middle((select array_agg(coalesce(n, 0) order by i) from sums)),
    'touched', (select coalesce(sum(touched), 0) from t),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'visits', n) order by m) from (select date_trunc('month', day) m, sum(visits)::integer n from t group by 1) k),
    'sources', (select coalesce(jsonb_agg(to_jsonb(k)), '[]'::jsonb) from (
       select distinct on (date_trunc('month', day)) to_char(day, 'YYYY-MM') as month, key from (
         select date_trunc('month', d.day) as day, d.key, sum(d.visits + d.only_visits) n from public.site_day d where d.site_id = p_site and d.kind = 'source' and d.day >= p_from group by 1, 2) x
        order by date_trunc('month', day), n desc, key) k)
  ) into out_of;
  return out_of;
end;
$$;

-- What was promised to go: visits past the days their business keeps them (a lead's stay with the lead), totals past
-- two years, and the secrets of months that are over. Returns how many visits went.
create or replace function public.site_visit_forget()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.site_visit v using public.site_chat s
   where s.id = v.site_id and v.contact_id is null and v.started_at < now() - make_interval(days => s.visit_keep_days);
  get diagnostics n = row_count;
  delete from public.site_day where day < (now() - interval '730 days')::date;
  delete from public.site_visit_secret where month < date_trunc('month', now() at time zone 'utc')::date;
  return n;
end;
$$;

-- Names, as this member may see them: a contact somebody keeps private stays nameless to the rest.
create or replace function public.site_visit_names(p_workspace uuid, p_user uuid, p_contacts uuid[])
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.full_name from public.contact c
   where c.workspace_id = p_workspace and c.id = any (p_contacts) and public.contact_visible_to(c.id, p_user);
$$;

revoke all on function public.site_visit_secret_of(date, text) from public, anon, authenticated;
revoke all on function public.site_visit_bucket(integer) from public, anon, authenticated;
revoke all on function public.site_visit_add(integer[], integer[]) from public, anon, authenticated;
revoke all on function public.site_visit_middle(integer[]) from public, anon, authenticated;
revoke all on function public.site_day_add(jsonb) from public, anon, authenticated;
revoke all on function public.site_visit_write(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.site_visit_touch(uuid, uuid, text, timestamptz, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.site_visit_name_them(uuid) from public, anon, authenticated;
grant execute on function public.site_visit_touch(uuid, uuid, text, timestamptz, uuid, uuid, uuid) to service_role;
grant execute on function public.site_visit_name_them(uuid) to service_role;
revoke all on function public.site_day_settle(uuid, date, boolean) from public, anon, authenticated;
revoke all on function public.site_visit_figures(uuid, date, date, text) from public, anon, authenticated;
revoke all on function public.site_visit_months(uuid, date, date) from public, anon, authenticated;
revoke all on function public.site_visit_forget() from public, anon, authenticated;
grant execute on function public.site_visit_forget() to service_role;
revoke all on function public.site_visit_names(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.site_visit_secret_of(date, text) to service_role;
grant execute on function public.site_visit_bucket(integer) to service_role;
grant execute on function public.site_visit_add(integer[], integer[]) to service_role;
grant execute on function public.site_visit_middle(integer[]) to service_role;
grant execute on function public.site_day_add(jsonb) to service_role;
grant execute on function public.site_visit_write(jsonb, jsonb) to service_role;
grant execute on function public.site_day_settle(uuid, date, boolean) to service_role;
grant execute on function public.site_visit_figures(uuid, date, date, text) to service_role;
grant execute on function public.site_visit_months(uuid, date, date) to service_role;
grant execute on function public.site_visit_names(uuid, uuid, uuid[]) to service_role;

-- 6. Merges, and what is deleted ------------------------------------------------------------

create or replace function public.site_visit_follow_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.site_visit set contact_id = new.merged_into_contact_id where contact_id = new.id;
  return null;
end;
$$;
revoke all on function public.site_visit_follow_contact() from public, anon, authenticated;
drop trigger if exists site_visit_follow_contact on public.contact;
create trigger site_visit_follow_contact
  after update of merged_into_contact_id on public.contact
  for each row
  when (new.merged_into_contact_id is not null and new.merged_into_contact_id is distinct from old.merged_into_contact_id)
  execute function public.site_visit_follow_contact();

-- The workspace merge (766's function, the visitors added).
CREATE OR REPLACE FUNCTION public._wsmerge_generic_restamp(p_source uuid, p_dest uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; n int; v_out jsonb := '{}'::jsonb;
BEGIN
  -- Joining (645): the source's link, listed domains and switches end with
  -- it. They are never handed to the destination, which keeps its own.
  DELETE FROM public.workspace_join_link WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_domain WHERE workspace_id = p_source;
  DELETE FROM public.workspace_join_settings WHERE workspace_id = p_source;
  -- Leads (748): when the source was last used is its own; the destination
  -- keeps its row.
  DELETE FROM public.lead_workspace WHERE workspace_id = p_source;
  -- Website (763): one kept website per workspace. The destination's stays when
  -- it has one; the source's forms and their links move over either way.
  DELETE FROM public.website_keep k WHERE k.workspace_id = p_source
     AND EXISTS (SELECT 1 FROM public.website_keep d WHERE d.workspace_id = p_dest);
  -- Website chat (766): one per workspace. The destination's stays when it has
  -- one, and the source's conversations move under it: nobody's chat is lost.
  UPDATE public.site_chat_thread t SET site_id = d.id
    FROM public.site_chat s, public.site_chat d
   WHERE s.workspace_id = p_source AND d.workspace_id = p_dest AND t.site_id = s.id;
  -- Visitors (768): the visits move with them, and two days of totals become one.
  UPDATE public.site_visit v SET site_id = d.id
    FROM public.site_chat s, public.site_chat d
   WHERE s.workspace_id = p_source AND d.workspace_id = p_dest AND v.site_id = s.id;
  INSERT INTO public.site_day AS t (workspace_id, site_id, day, kind, key, label, visits, people, touched, lengths, only_visits, only_touched, left_out, missed)
  SELECT p_dest, d.id, o.day, o.kind, o.key, o.label, o.visits, o.people, o.touched, o.lengths, o.only_visits, o.only_touched, o.left_out, o.missed
    FROM public.site_chat s
    JOIN public.site_chat d ON d.workspace_id = p_dest
    JOIN public.site_day o ON o.site_id = s.id
   WHERE s.workspace_id = p_source
  ON CONFLICT (site_id, day, kind, key) DO UPDATE SET
    visits = t.visits + excluded.visits, people = t.people + excluded.people, touched = t.touched + excluded.touched,
    lengths = public.site_visit_add(t.lengths, excluded.lengths),
    only_visits = t.only_visits + excluded.only_visits, only_touched = t.only_touched + excluded.only_touched,
    left_out = t.left_out + excluded.left_out, missed = t.missed AND excluded.missed;
  DELETE FROM public.site_chat s WHERE s.workspace_id = p_source
     AND EXISTS (SELECT 1 FROM public.site_chat d WHERE d.workspace_id = p_dest);
  -- Deals first (473): pipelines and stages fold by name, so a deal is never
  -- re-stamped while its stage is still the other workspace's.
  v_out := v_out || public._wsmerge_deals(p_source, p_dest);
  -- One per person or per workspace (707): vocabulary, a day's auto-archive,
  -- a private thread, booking pages. Settled here, or the loop stops on them.
  v_out := v_out || public._wsmerge_one_per_owner(p_source, p_dest);
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id'
      AND c.table_name NOT IN ('workspace', 'workspace_move_log', 'workspace_merge', 'cloud_browser')
    ORDER BY c.table_name
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.%I SET workspace_id = $1 WHERE workspace_id = $2', r.table_name) USING p_dest, p_source;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'merge cannot re-stamp %: a uniqueness this merge does not resolve (%)', r.table_name, SQLERRM
        USING ERRCODE = 'P0008';
    END;
    IF n > 0 THEN
      v_out := v_out || jsonb_build_object(r.table_name, n);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;

notify pgrst, 'reload schema';

commit;

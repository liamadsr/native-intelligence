/**
 * Migration 768 (visitors), RUN on PGlite twice after 766, and its rules
 * asserted. The engine checks run only where PGlite resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const DIR = join(process.cwd(), 'supabase/migrations')
const CHAT = readFileSync(join(DIR, '766_site_chat.sql'), 'utf8')
const SQL = readFileSync(join(DIR, '768_site_visits.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const WS = 'b1000000-0000-4000-8000-0000000000b1'
const WS2 = 'b2000000-0000-4000-8000-0000000000b2'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'
const SITE2 = 'c2000000-0000-4000-8000-0000000000c2'
const THREAD = 'd1000000-0000-4000-8000-0000000000d1'
const MAYA = 'e1000000-0000-4000-8000-0000000000e1'
const OTHER = 'e2000000-0000-4000-8000-0000000000e2'
const ENTRY = 'e3000000-0000-4000-8000-0000000000e3'
const TABLES = ['site_visit', 'site_page_view', 'site_day', 'site_visit_secret']
const V = (n: number) => `f0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

describe('migration 768 (text checks)', () => {
  it('is the only 768, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 768)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })
  it('has no column for a network address or a browser’s name', () => {
    expect(FLAT).not.toMatch(/\b(?:ip|ip_address|address|inet|user_agent|connection_hash)\b (?:text|inet)/i)
  })
  it('keeps every line of the workspace merge the newest migration before it had', () => {
    const body = (sql: string) => /_wsmerge_generic_restamp\(p_source uuid, p_dest uuid\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/.exec(sql)?.[1] ?? ''
    const before = readdirSync(DIR)
      .filter((f) => f.endsWith('.sql') && Number(f.split('_')[0]) < 768)
      .sort((a, b) => Number(a.split('_')[0]) - Number(b.split('_')[0]))
      .filter((f) => body(readFileSync(join(DIR, f), 'utf8')))
      .at(-1)!
    const mine = body(SQL)
    for (const line of body(readFileSync(join(DIR, before), 'utf8')).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('--'))) expect(mine, before).toContain(line)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 768 on PGlite (applied twice)', () => {
  let db: Db
  const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0]
  const json = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
  const visit = (id: string, visitor: string, at: string, more: Record<string, unknown> = {}) => ({ id, workspace_id: WS, site_id: SITE, visitor: visitor.repeat(64), at, source: 'google', device: 'phone', device_name: 'An iPhone', first_path: '/', again: false, ...more })
  const view = (visit_id: string, key: string, at: string, seconds: number, more: Record<string, unknown> = {}) => ({ visit_id, site_id: SITE, view_key: key, path: '/', title: 'Front page', at, heard: at, seconds, did: [], ...more })
  const write = (visits: unknown[], views: unknown[]) => db.exec(`select public.site_visit_write(${json(visits)}, ${json(views)})`)

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create schema if not exists storage;
      create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table public.workspace (id uuid primary key);
      create table public.contact (id uuid primary key, workspace_id uuid, full_name text, merged_into_contact_id uuid, secret_to uuid);
      create table public.meeting_booking (id uuid primary key, workspace_id uuid, channel text, contact_id uuid);
      create table public.website_form_entry (id uuid primary key, workspace_id uuid, contact_id uuid);
      create table public.lead (id uuid primary key default gen_random_uuid(), source text, later_sources text[] not null default '{}', last_source text);
      create table public.chat_conversations (id uuid primary key default gen_random_uuid(), outside_channel text, is_home boolean, agent_guest_id uuid);
      create table public.notification (id uuid primary key default gen_random_uuid(), type text, target_type text);
      create table public.workspace_join_link (workspace_id uuid);
      create table public.workspace_join_domain (workspace_id uuid);
      create table public.workspace_join_settings (workspace_id uuid);
      create table public.lead_workspace (workspace_id uuid);
      create table public.website_keep (workspace_id uuid primary key);
      create function public._wsmerge_deals(a uuid, b uuid) returns jsonb language sql as 'select ''{}''::jsonb';
      create function public._wsmerge_one_per_owner(a uuid, b uuid) returns jsonb language sql as 'select ''{}''::jsonb';
      create function public.contact_visible_to(c uuid, u uuid) returns boolean language sql stable as 'select exists (select 1 from public.contact x where x.id = c and (x.secret_to is null or x.secret_to = u))';
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${WS}'), ('${WS2}');
    `)
    await runFile(db, CHAT)
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`
      insert into public.site_chat (id, workspace_id, key, created_by, time_zone, counting) values ('${SITE}', '${WS}', '${'k'.repeat(24)}', '${ANA}', 'America/New_York', true), ('${SITE2}', '${WS2}', '${'m'.repeat(24)}', '${BEN}', 'America/New_York', true);
      insert into public.contact (id, workspace_id, full_name, secret_to) values ('${MAYA}', '${WS}', 'Maya Torres', '${ANA}'), ('${OTHER}', '${WS}', 'Priya Shah', null);
      insert into public.site_chat_thread (id, workspace_id, site_id, visitor_hash) values ('${THREAD}', '${WS}', '${SITE}', '${'a'.repeat(64)}');
    `)
  }, 60_000)

  it('is the server’s alone: nobody signed in reads or writes any of it', async () => {
    for (const t of TABLES) {
      expect((await one<{ on: boolean }>(`select relrowsecurity as on from pg_class where oid = 'public.${t}'::regclass`)).on, t).toBe(true)
      for (const role of ['anon', 'authenticated'] as const) expect(await asRole(db, role, ANA, () => attempt(db, `select * from public.${t}`)), `${role} ${t}`).toMatch(/permission denied/)
    }
    const open = await db.query<{ f: string }>(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'site_visit%' or p.proname like 'site_day%') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)
    expect(open.rows).toEqual([])
  })

  it('one visit: its pages once each, the longest time heard, and what was done', async () => {
    const at = '2026-12-07T15:00:00Z'
    await write([visit(V(1), 'a', at)], [view(V(1), 'aaaaaa', at, 0)])
    await write([], [view(V(1), 'aaaaaa', '2026-12-07T15:00:40Z', 40), view(V(1), 'bbbbbb', '2026-12-07T15:00:41Z', 0, { path: '/weddings', title: 'Weddings' })])
    // Heard late, out of order: a time never goes back.
    await write([], [view(V(1), 'aaaaaa', '2026-12-07T15:00:20Z', 20), view(V(1), 'bbbbbb', '2026-12-07T15:10:00Z', 500, { path: '/weddings', title: 'Weddings', did: [{ what: 'called', at: '2026-12-07T15:10:00Z' }] })])
    const v = await one<Record<string, unknown>>(`select seconds, pages, last_path, top_title, top_seconds, touched, touched_at is not null as t from public.site_visit where id = '${V(1)}'`)
    expect(v).toEqual({ seconds: 540, pages: 2, last_path: '/weddings', top_title: 'Weddings', top_seconds: 500, touched: ['called'], t: true })
  })

  it('takes nothing for a website that isn’t counting, or for another workspace’s', async () => {
    await write([visit(V(90), 'z', '2026-12-07T15:00:00Z', { workspace_id: WS2 })], [])
    await db.exec(`update public.site_chat set counting = false where id = '${SITE2}'`)
    await write([visit(V(91), 'z', '2026-12-07T15:00:00Z', { workspace_id: WS2, site_id: SITE2 })], [])
    await write([], [view(V(1), 'cccccc', '2026-12-07T15:00:00Z', 5, { site_id: SITE2 })])
    expect((await one<{ n: number }>(`select count(*)::int n from public.site_visit`)).n).toBe(1)
    expect((await one<{ n: number }>(`select count(*)::int n from public.site_page_view`)).n).toBe(2)
  })

  it('a second visit knows the first, and a tab left open keeps where it came from', async () => {
    await write([visit(V(2), 'a', '2026-12-09T15:00:00Z', { source: 'instagram' })], [view(V(2), 'dddddd', '2026-12-09T15:00:00Z', 100)])
    await write([visit(V(3), 'a', '2026-12-09T18:00:00Z', { source: 'direct', again: true })], [view(V(3), 'eeeeee', '2026-12-09T18:00:00Z', 9)])
    expect(await one(`select before_count, before_source from public.site_visit where id = '${V(2)}'`)).toEqual({ before_count: 1, before_source: 'google' })
    expect(await one(`select before_count, source from public.site_visit where id = '${V(3)}'`)).toEqual({ before_count: 2, source: 'instagram' })
  })

  it('a chat’s contact names that visit and the visitor’s others, and no one else’s', async () => {
    await db.exec(`update public.site_visit set started_at = started_at + (now() - '2026-12-09T20:00:00Z'), last_seen_at = last_seen_at + (now() - '2026-12-09T20:00:00Z')`)
    await write([visit(V(4), 'b', new Date().toISOString())], [view(V(4), 'ffffff', new Date().toISOString(), 3)])
    await db.exec(`select public.site_visit_touch('${SITE}', '${V(3)}', 'chat', now(), '${THREAD}', null, null)`)
    expect((await one<{ n: number }>(`select public.site_visit_name_them('${WS}') n`)).n).toBe(0)
    await db.exec(`update public.site_chat_thread set contact_id = '${MAYA}' where id = '${THREAD}'`)
    await db.exec(`select public.site_visit_name_them('${WS}')`)
    // V1 was touched on its own (a call), so it is nobody's for certain.
    expect((await db.query<{ id: string }>(`select id from public.site_visit where contact_id = '${MAYA}' order by id`)).rows.map((r) => r.id)).toEqual([V(2), V(3)])
    // The same browser next time is Maya, until somebody else writes from it.
    await write([visit(V(5), 'a', new Date().toISOString())], [])
    expect((await one<{ c: string }>(`select contact_id c from public.site_visit where id = '${V(5)}'`)).c).toBe(MAYA)
    // Priya writes from it: her visit is hers, and no longer Maya's, and the ones in between are nobody's.
    await db.exec(`insert into public.website_form_entry (id, workspace_id, contact_id) values ('${ENTRY}', '${WS}', '${OTHER}')`)
    await db.exec(`select public.site_visit_touch('${SITE}', '${V(5)}', 'form', now(), null, '${ENTRY}', null)`)
    await db.exec(`select public.site_visit_name_them('${WS}')`)
    expect((await db.query<{ id: string; contact_id: string | null }>(`select id, contact_id from public.site_visit where visitor = '${'a'.repeat(64)}' order by id`)).rows.map((r) => [r.id, r.contact_id])).toEqual([[V(1), null], [V(2), null], [V(3), MAYA], [V(5), OTHER]])
    expect((await one<{ n: number }>(`select public.site_visit_name_them(null) n`)).n).toBe(0)
    await write([visit(V(6), 'a', new Date().toISOString())], [])
    expect((await one<{ c: string | null }>(`select contact_id c from public.site_visit where id = '${V(6)}'`)).c).toBeNull()
  })

  it('a name is only for whoever may see that contact', async () => {
    const names = async (u: string, ws = WS) => (await db.query<{ name: string }>(`select name from public.site_visit_names('${ws}', '${u}', array['${MAYA}', '${OTHER}']::uuid[]) order by name`)).rows.map((r) => r.name)
    expect(await names(ANA)).toEqual(['Maya Torres', 'Priya Shah'])
    expect(await names(BEN)).toEqual(['Priya Shah'])
    expect(await names(ANA, WS2)).toEqual([])
  })

  it('the day’s totals: the same when run again, and apart from those of visitors we never keep', async () => {
    await db.exec(`delete from public.site_visit`)
    const d = '2026-12-20T17:00:00Z'
    await write([visit(V(11), 'a', d), visit(V(12), 'b', d, { source: 'instagram' }), visit(V(13), 'a', '2026-12-20T20:00:00Z')], [view(V(11), 'aaaaaa', d, 100), view(V(12), 'bbbbbb', d, 20), view(V(13), 'cccccc', '2026-12-20T20:00:00Z', 300, { path: '/weddings', title: 'Weddings' })])
    // 11 PM in New York is the day after in London: still that day's.
    await write([visit(V(14), 'c', '2026-12-21T04:00:00Z')], [view(V(14), 'dddddd', '2026-12-21T04:00:00Z', 60)])
    await db.exec(`select public.site_day_add(${json([{ workspace_id: WS, site_id: SITE, day: '2026-12-20', kind: 'all', visits: 1 }, { workspace_id: WS, site_id: SITE, day: '2026-12-20', kind: 'all', visits: 1, touched: 1, left_out: 3 }, { workspace_id: WS, site_id: SITE, day: '2026-12-20', kind: 'source', key: 'google', visits: 2 }])})`)
    for (let i = 0; i < 2; i++) await db.exec(`select public.site_day_settle('${SITE}', '2026-12-20', false)`)
    expect(await one(`select visits, people, touched, only_visits, only_touched, left_out, public.site_visit_middle(lengths) between 55 and 110 as mid from public.site_day where kind = 'all' and day = '2026-12-20'`)).toEqual({ visits: 4, people: 3, touched: 0, only_visits: 2, only_touched: 1, left_out: 3, mid: true })
    expect((await db.query(`select key, visits, people, only_visits from public.site_day where kind = 'source' order by key`)).rows).toEqual([{ key: 'google', visits: 3, people: 2, only_visits: 2 }, { key: 'instagram', visits: 1, people: 1, only_visits: 0 }])
    await db.exec(`select public.site_day_settle('${SITE}', '2026-12-19', true)`)

    const f = (await one<{ f: Record<string, never> }>(`select public.site_visit_figures('${SITE}', '2026-12-18', '2026-12-20') f`)).f as Record<string, unknown>
    expect(f).toMatchObject({ visits: 6, people: 5, touched: 1, typical: 80, leftOut: 3, devices: { phone: 3 } })
    expect(f.days).toEqual([{ day: '2026-12-18', visits: 0, missed: false }, { day: '2026-12-19', visits: 0, missed: true }, { day: '2026-12-20', visits: 6, missed: false }])
    expect(f.sources).toEqual([{ key: 'google', people: 4, touched: 0 }, { key: 'instagram', people: 1, touched: 0 }])
    expect((f.pages as unknown[])[0]).toEqual({ path: '/', title: 'Front page', people: 3, touched: 0, typical: 60 })
    const g = (await one<{ f: Record<string, unknown> }>(`select public.site_visit_figures('${SITE}', '2026-12-18', '2026-12-20', 'instagram') f`)).f
    expect(g).toMatchObject({ visits: 1, people: 1, sources: null })
    const m = (await one<{ m: Record<string, unknown> }>(`select public.site_visit_months('${SITE}', '2026-02-01', '2026-12-22') m`)).m
    expect(m.months).toEqual([{ month: '2026-12', visits: 6 }])
    expect(m.sources).toEqual([{ month: '2026-12', key: 'google' }])
  })

  it('last month’s secret is gone once this month’s is asked for', async () => {
    const get = async (month: string, s: string) => (await one<{ s: string }>(`select public.site_visit_secret_of('${month}', '${s.repeat(40)}') s`)).s
    expect(await get('2026-12-01', 'x')).toBe('x'.repeat(40))
    expect(await get('2026-12-01', 'y')).toBe('x'.repeat(40))
    await get('2027-01-01', 'z')
    expect((await db.query(`select month::text from public.site_visit_secret`)).rows).toEqual([{ month: '2027-01-01' }])
  })

  it('more pages than one visit has are not kept, and its time never grows past what a number holds', async () => {
    const at = new Date().toISOString()
    await write([visit(V(20), 'd', at)], Array.from({ length: 200 }, (_, i) => view(V(20), `over${String(i).padStart(4, '0')}`, at, 86_400)))
    await write([], Array.from({ length: 200 }, (_, i) => view(V(20), `more${String(i).padStart(4, '0')}`, at, 86_400)))
    await write([], [view(V(20), 'last0001', at, 86_400)])
    await write([], [view(V(20), 'over0000', at, 86_400, { title: 'Heard again' })])
    expect((await one<{ n: number }>(`select count(*)::int n from public.site_page_view where visit_id = '${V(20)}'`)).n).toBeLessThanOrEqual(400)
    expect((await one<{ n: number }>(`select count(*)::int n from public.site_page_view where visit_id = '${V(20)}' and view_key = 'last0001'`)).n).toBe(0)
    expect((await one<{ t: string }>(`select title t from public.site_page_view where visit_id = '${V(20)}' and view_key = 'over0000'`)).t).toBe('Heard again')
  })

  it('somebody who left at once and came back is a person again; too fast for one stays left out', async () => {
    const at = new Date().toISOString()
    await write([visit(V(21), 'e', at), visit(V(22), 'f', at)], [view(V(21), 'backagain', at, 0), view(V(22), 'backagain', at, 0)])
    await db.exec(`update public.site_visit set robot = 'no_time' where id = '${V(21)}'; update public.site_visit set robot = 'fast' where id = '${V(22)}'`)
    await write([], [view(V(21), 'backagain', at, 40), view(V(22), 'backagain', at, 40)])
    expect((await db.query<{ robot: string | null }>(`select robot from public.site_visit where id in ('${V(21)}', '${V(22)}') order by id`)).rows.map((r) => r.robot)).toEqual([null, 'fast'])
  })

  it('a day nobody was counted on stays one after counting goes on', async () => {
    const day = async () => (await one<{ m: boolean }>(`select missed m from public.site_day where site_id = '${SITE}' and day = '2026-11-20' and kind = 'all'`)).m
    await db.exec(`select public.site_day_settle('${SITE}', '2026-11-20', true)`)
    expect(await day()).toBe(true)
    await db.exec(`select public.site_day_settle('${SITE}', '2026-11-20', false)`)
    expect(await day()).toBe(true)
  })

  it('what is old goes by each business’s own days; a lead’s visits and this month’s secret stay', async () => {
    await db.exec(`update public.site_chat set visit_keep_days = 30 where id = '${SITE}'; update public.site_visit set started_at = now() - interval '31 days' where id in ('${V(21)}', '${V(20)}'); update public.site_visit set contact_id = '${MAYA}' where id = '${V(21)}'`)
    await db.exec(`insert into public.site_visit_secret values ('2020-01-01', '${'s'.repeat(40)}') on conflict do nothing; insert into public.site_day (workspace_id, site_id, day, kind) values ('${WS}', '${SITE}', '2020-01-01', 'all')`)
    expect((await one<{ n: number }>(`select public.site_visit_forget() n`)).n).toBe(1)
    expect((await db.query(`select 1 from public.site_visit where id = '${V(21)}'`)).rows).toHaveLength(1)
    await db.exec(`delete from public.site_visit where id in ('${V(21)}', '${V(22)}')`)
    expect((await db.query(`select 1 from public.site_visit_secret where month = '2020-01-01' union all select 1 from public.site_day where day = '2020-01-01'`)).rows).toEqual([])
  })

  it('a merged contact’s visits follow it, and a deleted one’s go with it', async () => {
    await db.exec(`update public.site_visit set contact_id = '${MAYA}' where id = '${V(11)}'; update public.contact set merged_into_contact_id = '${OTHER}' where id = '${MAYA}'`)
    expect((await one<{ c: string }>(`select contact_id c from public.site_visit where id = '${V(11)}'`)).c).toBe(OTHER)
    await db.exec(`delete from public.contact where id = '${OTHER}'`)
    expect((await one<{ n: number }>(`select count(*)::int n from public.site_visit where id = '${V(11)}'`)).n).toBe(0)
  })

  it('a workspace merge keeps every visit, and adds the days together', async () => {
    await db.exec(`insert into public.site_day (workspace_id, site_id, day, kind, visits, lengths) values ('${WS2}', '${SITE2}', '2026-12-20', 'all', 5, '{1,2}')`)
    await db.exec(`select public._wsmerge_generic_restamp('${WS}', '${WS2}')`)
    expect(await one(`select count(*)::int n, count(*) filter (where workspace_id = '${WS2}' and site_id = '${SITE2}')::int here from public.site_visit`)).toEqual({ n: 3, here: 3 })
    expect(await one(`select visits, only_visits, workspace_id w from public.site_day where kind = 'all' and day = '2026-12-20'`)).toEqual({ visits: 9, only_visits: 2, w: WS2 })
  })
})

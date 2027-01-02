/**
 * Migration 766 (website chat), RUN on PGlite twice, and its rules asserted.
 * The engine checks run only where PGlite resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { BOOKING_SOURCES } from '@/lib/customers/types'
import { LEAD_SOURCES } from '@/lib/leads/types'
import { NOTIFICATION_TYPES } from '@/lib/notifications'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '766_site_chat.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const WS = 'b1000000-0000-4000-8000-0000000000b1'
const WS2 = 'b2000000-0000-4000-8000-0000000000b2'
const SITE = 'c1000000-0000-4000-8000-0000000000c1'
const SITE2 = 'c2000000-0000-4000-8000-0000000000c2'
const THREAD = 'd1000000-0000-4000-8000-0000000000d1'
const TABLES = ['site_chat', 'site_chat_page', 'site_chat_thread', 'site_chat_message', 'site_chat_block', 'site_chat_hit']

describe('migration 766 (text checks)', () => {
  it('is the only 766, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 766)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })
  it('takes every way in, every booking source and every notification the code writes', () => {
    for (const v of [...LEAD_SOURCES, ...BOOKING_SOURCES, ...NOTIFICATION_TYPES]) expect(FLAT).toContain(`'${v}'`)
  })
  it('keeps every line of the workspace merge the newest migration before it had', () => {
    const body = (sql: string) => /_wsmerge_generic_restamp\(p_source uuid, p_dest uuid\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/.exec(sql)?.[1] ?? ''
    const before = readdirSync(DIR)
      .filter((f) => f.endsWith('.sql') && Number(f.split('_')[0]) < 766)
      .sort((a, b) => Number(a.split('_')[0]) - Number(b.split('_')[0]))
      .filter((f) => body(readFileSync(join(DIR, f), 'utf8')))
      .at(-1)!
    const mine = body(SQL)
    for (const line of body(readFileSync(join(DIR, before), 'utf8')).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('--'))) expect(mine, before).toContain(line)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 766 on PGlite (applied twice)', () => {
  let db: Db
  const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0]
  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create schema if not exists storage;
      create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table public.workspace (id uuid primary key);
      create table public.contact (id uuid primary key, merged_into_contact_id uuid);
      create table public.meeting_booking (id uuid primary key, channel text);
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
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${WS}'), ('${WS2}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
    await db.exec(`
      insert into public.site_chat (id, workspace_id, key, created_by) values ('${SITE}', '${WS}', '${'k'.repeat(24)}', '${ANA}'), ('${SITE2}', '${WS2}', '${'m'.repeat(24)}', '${BEN}');
      insert into public.site_chat_thread (id, workspace_id, site_id, visitor_hash, state, need_since) values ('${THREAD}', '${WS}', '${SITE}', '${'a'.repeat(64)}', 'waiting', now());
    `)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  it('nobody signed in reads, writes or calls any of it', async () => {
    for (const role of ['authenticated', 'anon'] as const) {
      for (const t of TABLES) {
        expect(await asRole(db, role, ANA, () => attempt(db, `select * from public.${t}`)), `${role} ${t}`).toMatch(/permission denied/i)
        expect(await asRole(db, role, ANA, () => attempt(db, `delete from public.${t}`)), `${role} ${t}`).toMatch(/permission denied/i)
      }
      expect(await asRole(db, role, ANA, () => attempt(db, `select public.site_chat_take('x', 60, 1)`))).toMatch(/permission denied/i)
      expect(await asRole(db, role, ANA, () => attempt(db, `select public.site_chat_claim('${WS}', '${THREAD}', '${ANA}')`))).toMatch(/permission denied/i)
    }
  })
  it('counts up to a limit, each bucket by itself', async () => {
    const take = async (b: string) => (await one<{ ok: boolean }>(`select public.site_chat_take('${b}', 86400, 3) as ok`)).ok
    expect([await take('a'), await take('a'), await take('a'), await take('a')]).toEqual([true, true, true, false])
    expect(await take('b')).toBe(true)
  })
  it('the first to answer has it, and another workspace can’t take it', async () => {
    const claim = async (ws: string, who: string) => (await one<{ has: string | null }>(`select public.site_chat_claim('${ws}', '${THREAD}', '${who}') as has`)).has
    expect(await claim(WS2, BEN)).toBeNull()
    expect(await one(`select state, person_id from public.site_chat_thread where id = '${THREAD}'`)).toEqual({ state: 'waiting', person_id: null })
    expect(await claim(WS, ANA)).toBe(ANA)
    expect(await claim(WS, BEN)).toBe(ANA)
    expect(await one(`select state, person_id from public.site_chat_thread where id = '${THREAD}'`)).toEqual({ state: 'person', person_id: ANA })
  })
  it('the same message twice is one row, and its words have a limit', async () => {
    const say = (body: string, id: string) => `insert into public.site_chat_message (workspace_id, thread_id, author, body, client_id) values ('${WS}', '${THREAD}', 'visitor', '${body}', '${id}')`
    await db.exec(say('Hello', 'one'))
    expect(await attempt(db, say('Hello', 'one'))).toMatch(/duplicate/i)
    expect(await attempt(db, say('x'.repeat(4001), 'two'))).toMatch(/check/i)
  })
  it('a lead, a booking, a notice and a front desk chat may come from the website', async () => {
    for (const sql of [
      `insert into public.lead (source, last_source, later_sources) values ('chat', 'chat', array['chat'])`,
      `insert into public.meeting_booking values (gen_random_uuid(), 'web')`,
      `insert into public.notification (type, target_type) values ('site_chat_waiting', 'site_chat_thread'), ('site_chat_reminder', 'site_chat_thread')`,
      `insert into public.chat_conversations (outside_channel, agent_guest_id) values ('web', gen_random_uuid())`,
    ]) expect(await attempt(db, sql)).toBeNull()
    expect(await attempt(db, `insert into public.lead (source, last_source) values ('fax', 'fax')`)).toMatch(/check/i)
    expect(await attempt(db, `insert into public.chat_conversations (outside_channel) values ('web')`)).toMatch(/check/i)
    expect(await one(`select public from storage.buckets where id = 'site-chat-photos'`)).toEqual({ public: false })
  })
  it('a merged contact’s chats follow it', async () => {
    const [a, b] = ['e1000000-0000-4000-8000-0000000000e1', 'e2000000-0000-4000-8000-0000000000e2']
    await db.exec(`insert into public.contact (id) values ('${a}'), ('${b}'); update public.site_chat_thread set contact_id = '${a}'; update public.contact set merged_into_contact_id = '${b}' where id = '${a}'`)
    expect(await one(`select contact_id from public.site_chat_thread where id = '${THREAD}'`)).toEqual({ contact_id: b })
  })
  it('a workspace merge keeps every chat under the one that stays', async () => {
    await db.exec(`select public._wsmerge_generic_restamp('${WS}', '${WS2}')`)
    expect(await one(`select workspace_id, site_id from public.site_chat_thread where id = '${THREAD}'`)).toEqual({ workspace_id: WS2, site_id: SITE2 })
    expect(await one(`select count(*)::int as n from public.site_chat`)).toEqual({ n: 1 })
  })
})

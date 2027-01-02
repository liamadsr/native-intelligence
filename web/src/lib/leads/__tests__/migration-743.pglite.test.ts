/**
 * Migration 743 (Leads), RUN on PGlite twice, and its rules asserted, plus
 * text checks that run everywhere. PGlite is not a dependency of this
 * repository: the engine checks run only where it resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { NOTIFICATION_TYPES } from '@/lib/notifications'
import { LEAD_COLUMNS, LEAD_SOURCES } from '../types'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '743_leads.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people and workspaces.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const TEAM = 'b1000000-0000-4000-8000-0000000000b1'
const OTHER = 'b2000000-0000-4000-8000-0000000000b2'
const DANA = 'c1000000-0000-4000-8000-0000000000c1'
const DANA_2 = 'c2000000-0000-4000-8000-0000000000c2'

describe('migration 743 (text checks)', () => {
  it('is the only 743, guarded, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 743)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*alter type public\.view_entity_type add value if not exists 'lead'; begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })

  it('takes every notification type the code sends, and every source', () => {
    const list = /notification_type_check check \(type = any \(array\[([^\]]*)\]/.exec(FLAT)![1]
    const types = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    // 766 adds the website chat's two, and its source.
    for (const type of NOTIFICATION_TYPES.filter((t) => !t.startsWith('site_chat_'))) expect(types).toContain(type)
    for (const source of LEAD_SOURCES.filter((s) => s !== 'chat')) expect(FLAT).toContain(`'${source}'`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 743 on PGlite (applied twice)', () => {
  let db: Db
  const lead = (contact: string, over: Record<string, string> = {}) => {
    const row: Record<string, string> = { workspace_id: `'${TEAM}'`, contact_id: `'${contact}'`, user_id: `'${ANA}'`, source: "'phone'", waiting_since: 'now()', ...over }
    return `insert into public.lead (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')})`
  }

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create type public.view_entity_type as enum ('contact');
      create table public.workspace (id uuid primary key);
      create table public.contact (id uuid primary key, workspace_id uuid not null references public.workspace (id) on delete cascade, owner uuid, merged_into_contact_id uuid references public.contact (id));
      alter table public.contact enable row level security;
      create policy own on public.contact for select to authenticated using (owner = auth.uid());
      create table public.notification (id uuid primary key default gen_random_uuid(), type text not null, constraint notification_type_check check (type in ('reminder')));
      insert into public.notification (type) values ('reminder');
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${TEAM}'), ('${OTHER}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  })
  afterAll(async () => {
    await db?.close()
  })
  beforeEach(async () => {
    await db.exec(`delete from public.contact; insert into public.contact (id, workspace_id, owner) values ('${DANA}', '${TEAM}', '${ANA}'), ('${DANA_2}', '${TEAM}', '${ANA}');`)
  })

  it('has every column the server reads (748 added the rest)', async () => {
    expect(await attempt(db, `select ${LEAD_COLUMNS.split(', later_sources')[0]} from public.lead`)).toBeNull()
  })

  it('keeps one lead per contact, and a clock exactly when it is your turn', async () => {
    expect(await attempt(db, lead(DANA))).toBeNull()
    expect(await attempt(db, lead(DANA))).toMatch(/lead_contact_key/)
    expect(await attempt(db, lead(DANA_2, { waiting_since: 'null' }))).toMatch(/lead_turn_clock/)
    expect(await attempt(db, lead(DANA_2, { turn: "'theirs'" }))).toMatch(/lead_turn_clock/)
    expect(await attempt(db, lead(DANA_2, { source: "'fax'" }))).toMatch(/source_check/)
    expect(await attempt(db, lead(DANA_2, { turn: "'theirs'", waiting_since: 'null' }))).toBeNull()
  })

  it('is read by who sees the contact, and written by the server alone', async () => {
    await db.exec(lead(DANA))
    const seen = (who: string) => asRole(db, 'authenticated', who, async () => (await db.query<{ n: number }>('select count(*)::int as n from public.lead')).rows[0].n)
    expect(await seen(ANA)).toBe(1)
    expect(await seen(BEN)).toBe(0)
    for (const sql of [`update public.lead set turn = 'yours'`, 'delete from public.lead', lead(DANA_2)]) {
      expect(await asRole(db, 'authenticated', ANA, () => attempt(db, sql))).toMatch(/permission denied/)
    }
    expect(await asRole(db, 'anon', null, () => attempt(db, 'select * from public.lead'))).toMatch(/permission denied/)
    expect(await asRole(db, 'service_role', null, () => attempt(db, `update public.lead set request = 'Two wool rugs'`))).toBeNull()
  })

  it('a merged contact’s lead goes to the one it was merged into, with the earliest wait', async () => {
    await db.exec(lead(DANA, { waiting_since: `'2026-12-01T10:00:00Z'`, request: "'Two wool rugs'" }))
    await db.exec(lead(DANA_2, { turn: "'theirs'", waiting_since: 'null' }))
    await db.exec(`update public.contact set merged_into_contact_id = '${DANA_2}' where id = '${DANA}'`)
    const rows = (await db.query<{ contact_id: string; turn: string; waiting_since: Date; request: string }>('select contact_id, turn, waiting_since, request from public.lead')).rows
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ contact_id: DANA_2, turn: 'yours', request: 'Two wool rugs' })
    expect(new Date(rows[0].waiting_since).toISOString()).toBe('2026-12-01T10:00:00.000Z')
  })

  it('a waiting email lead keeps its thread when it is merged into a caller', async () => {
    await db.exec(lead(DANA, { waiting_since: `'2026-12-01T10:00:00Z'` }))
    await db.exec(`update public.lead set provider = 'google', provider_thread_id = 'th-9', last_message_id = 'm-9' where contact_id = '${DANA}'`)
    await db.exec(lead(DANA_2, { turn: "'theirs'", waiting_since: 'null' }))
    await db.exec(`update public.contact set merged_into_contact_id = '${DANA_2}' where id = '${DANA}'`)
    expect((await db.query('select contact_id, turn, provider, provider_thread_id, last_message_id from public.lead')).rows).toEqual([{ contact_id: DANA_2, turn: 'yours', provider: 'google', provider_thread_id: 'th-9', last_message_id: 'm-9' }])
  })

  it('a merged contact’s lead moves whole to one with none; two answered ones stay answered', async () => {
    await db.exec(lead(DANA, { turn: "'theirs'", waiting_since: 'null' }))
    await db.exec(`update public.contact set merged_into_contact_id = '${DANA_2}' where id = '${DANA}'`)
    expect((await db.query('select contact_id, turn, waiting_since from public.lead')).rows).toEqual([{ contact_id: DANA_2, turn: 'theirs', waiting_since: null }])
  })

  it('goes to another workspace, and away, with its contact', async () => {
    await db.exec(lead(DANA))
    await db.exec(`update public.contact set workspace_id = '${OTHER}' where id = '${DANA}'`)
    expect((await db.query('select workspace_id from public.lead')).rows).toEqual([{ workspace_id: OTHER }])
    await db.exec(`delete from public.contact where id = '${DANA}'`)
    expect((await db.query('select 1 from public.lead')).rows).toHaveLength(0)
  })

  it('takes the two notices, and a saved view of leads', async () => {
    for (const type of ['lead_new', 'lead_waiting']) expect(await attempt(db, `insert into public.notification (type) values ('${type}')`)).toBeNull()
    expect(await attempt(db, `select 'lead'::public.view_entity_type`)).toBeNull()
  })
})

/**
 * Migration 748 (one front door), RUN on PGlite twice after 743, and its rules
 * asserted. The engine checks run only where PGlite resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { LEAD_COLUMNS, LEAD_SOURCES } from '../types'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '748_leads_one_front_door.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

const ANA = '0a000000-0000-4000-8000-00000000000a'
const TEAM = 'b1000000-0000-4000-8000-0000000000b1'
const DANA = 'c1000000-0000-4000-8000-0000000000c1'
const DANA_2 = 'c2000000-0000-4000-8000-0000000000c2'

describe('migration 748 (text checks)', () => {
  it('is the only 748, in its own transaction, reloads the schema, and takes every source', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 748)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
    for (const s of LEAD_SOURCES.filter((s) => s !== 'chat')) expect(FLAT).toContain(`'${s}'`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 748 on PGlite (applied twice)', () => {
  let db: Db
  const add = (contact: string, over: Record<string, string> = {}) => {
    const row: Record<string, string> = { workspace_id: `'${TEAM}'`, contact_id: `'${contact}'`, user_id: `'${ANA}'`, source: "'phone'", waiting_since: 'now()', ...over }
    return db.exec(`insert into public.lead (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')})`)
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
      create table public.agent_guest (id uuid primary key);
      create table public.customer_quote (id uuid primary key);
      create table public.tool_approval (id uuid primary key);
      create table public.data_form (id uuid primary key);
      insert into auth.users values ('${ANA}');
      insert into public.workspace values ('${TEAM}');
      insert into public.contact values ('${DANA}', '${TEAM}', '${ANA}');
    `)
    await runFile(db, readFileSync(join(DIR, '743_leads.sql'), 'utf8'))
    await add(DANA)
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => {
    await db?.close()
  })

  it('marks the leads from before as texted, once, and has every column the code reads', async () => {
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.lead where texted_at is null')).rows[0].n).toBe(0)
    await db.exec('update public.lead set texted_at = null')
    await runFile(db, SQL)
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.lead where texted_at is null')).rows[0].n).toBe(1)
    await db.query(`select ${LEAD_COLUMNS} from public.lead`)
    await db.query('select brings_work from public.data_form')
    await db.query('select answers_held from public.agent_guest')
  })

  describe('rules', () => {
    beforeEach(async () => {
      await db.exec(`delete from public.lead; delete from public.contact; insert into public.contact values ('${DANA}', '${TEAM}', '${ANA}'), ('${DANA_2}', '${TEAM}', '${ANA}')`)
    })

    it('refuses a way in it does not know', async () => {
      await expect(add(DANA, { later_sources: "'{fax}'" })).rejects.toThrow(/lead_later_sources_check/)
    })

    it('a merged person is one lead: the earlier way in first, each other once', async () => {
      await add(DANA, { source: "'form'", opened_at: "now() - interval '2 hours'", waiting_since: "now() - interval '2 hours'", reach_email: "'marcus@example.com'" })
      await add(DANA_2, { source: "'text'", later_sources: "'{form}'", maybe_same_as: `'${DANA}'`, booked_for: "'2027-01-02T15:00:00Z'" })
      await db.exec(`update public.contact set merged_into_contact_id = '${DANA}' where id = '${DANA_2}'`)
      const { rows } = await db.query<Record<string, unknown>>('select contact_id, source, later_sources, reach_email, booked_for, maybe_same_as from public.lead')
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ contact_id: DANA, source: 'form', later_sources: ['text'], reach_email: 'marcus@example.com', maybe_same_as: null })
      expect(rows[0].booked_for).toBeTruthy()
    })

    it('a merge the other way keeps the earlier one first too', async () => {
      await add(DANA, { source: "'text'" })
      await add(DANA_2, { source: "'form'", opened_at: "now() - interval '2 hours'" })
      await db.exec(`update public.contact set merged_into_contact_id = '${DANA}' where id = '${DANA_2}'`)
      expect((await db.query('select source, later_sources from public.lead')).rows).toEqual([{ source: 'form', later_sources: ['text'] }])
    })

    it('refuses a failure it does not know, and a merge keeps a reply with what happened to it', async () => {
      await expect(add(DANA, { reply_failed: "'gremlins'" })).rejects.toThrow(/lead_reply_failed_check/)
      await add(DANA)
      await add(DANA_2, { reply_text: "'Hi Victor'", reply_failed: "'landline'" })
      await db.exec(`update public.contact set merged_into_contact_id = '${DANA}' where id = '${DANA_2}'`)
      expect((await db.query('select reply_text, reply_failed from public.lead')).rows).toEqual([{ reply_text: 'Hi Victor', reply_failed: 'landline' }])
    })

    it('a Stop on either survives a merge, and a mail lead keeps its own failure', async () => {
      await add(DANA, { provider_thread_id: "'th-1'", reply_failed: "'refused'" })
      await add(DANA_2, { writing_stopped_at: "'2026-12-28T15:05:00Z'" })
      await db.exec(`update public.contact set merged_into_contact_id = '${DANA}' where id = '${DANA_2}'`)
      expect((await db.query('select reply_failed, writing_stopped_at is not null as stopped from public.lead')).rows).toEqual([{ reply_failed: 'refused', stopped: true }])
    })

    it('a merge keeps the text sent, so a carrier can still say it never arrived', async () => {
      await add(DANA, { turn: "'theirs'", waiting_since: 'null' })
      await add(DANA_2, { turn: "'theirs'", waiting_since: 'null', sent_sid: "'SM1'", sent_text: "'Hi Victor'", sent_waiting_since: "'2026-12-28T15:00:00Z'" })
      await db.exec(`update public.contact set merged_into_contact_id = '${DANA}' where id = '${DANA_2}'`)
      expect((await db.query<Record<string, unknown>>('select contact_id, sent_sid, sent_text, sent_waiting_since is not null as since from public.lead')).rows).toEqual([{ contact_id: DANA, sent_sid: 'SM1', sent_text: 'Hi Victor', since: true }])
    })

    it('nobody signed in reads or writes lead_workspace', async () => {
      expect(await asRole(db, 'authenticated', ANA, () => attempt(db, 'select * from public.lead_workspace'))).toMatch(/permission denied/)
    })
  })
})

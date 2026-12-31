/**
 * Migration 756 (customers' calls), RUN on PGlite twice, and its rules
 * asserted, plus text checks that run everywhere. PGlite is not a dependency
 * of this repository: the engine checks run only where it resolves
 * (PGLITE_MODULE=…/pglite/dist/index.js), skipped otherwise.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { CALL_COLUMNS } from '../types'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '756_customer_calls.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

// Made-up people and workspaces.
const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const TEAM = 'b1000000-0000-4000-8000-0000000000b1'
const OTHER = 'b2000000-0000-4000-8000-0000000000b2'
const DANA = 'c1000000-0000-4000-8000-0000000000c1'
const DANA_2 = 'c2000000-0000-4000-8000-0000000000c2'

describe('migration 756 (text checks)', () => {
  it('is the only 756, guarded, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 756)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 756 on PGlite (applied twice)', () => {
  let db: Db
  const count = async (sql = 'select 1 from public.customer_call') => (await db.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`)).rows[0].n

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.workspace (id uuid primary key);
      create table public.contact (id uuid primary key, workspace_id uuid not null references public.workspace (id) on delete cascade, owner uuid, source text default 'manual', merged_into_contact_id uuid references public.contact (id),
        constraint contact_source_check check (source in ('manual', 'sms', 'import')));
      create table public.member (workspace_id uuid, user_id uuid);
      create function public.is_workspace_member(w uuid) returns boolean language sql security definer as $$ select exists (select 1 from public.member m where m.workspace_id = w and m.user_id = auth.uid()) $$;
      alter table public.contact enable row level security;
      create policy own on public.contact for select to authenticated using (owner = auth.uid());
      create table public.meeting_booking (id uuid primary key, workspace_id uuid, host_user_id uuid not null, source text not null default 'customer', state text not null default 'requested', starts_at timestamptz not null, created_at timestamptz not null default now());
      -- 581's, as far as the day's limit needs it.
      create function public.book_meeting(p_booking jsonb, p_hosts uuid[], p_claim_expires_at timestamptz) returns jsonb language plpgsql as $$
      begin
        insert into public.meeting_booking (id, workspace_id, host_user_id, starts_at) values ((p_booking->>'id')::uuid, (p_booking->>'workspace_id')::uuid, (p_booking->>'host_user_id')::uuid, (p_booking->>'starts_at')::timestamptz);
        return jsonb_build_object('status', 'booked', 'booking_id', p_booking->>'id');
      end $$;
      create function public.move_meeting_booking(p_booking_id uuid, p_from_start timestamptz, p_starts_at timestamptz, p_ends_at timestamptz, p_customer_confirmed_at timestamptz) returns jsonb language plpgsql as $$
      begin
        update public.meeting_booking set starts_at = p_starts_at where id = p_booking_id and starts_at = p_from_start;
        return jsonb_build_object('status', case when found then 'moved' else 'changed' end);
      end $$;
      insert into auth.users values ('${ANA}'), ('${BEN}');
      insert into public.workspace values ('${TEAM}'), ('${OTHER}');
      insert into public.member values ('${TEAM}', '${ANA}');
    `)
    await runFile(db, SQL)
    await runFile(db, SQL)
  })
  afterAll(async () => {
    await db?.close()
  })
  beforeEach(async () => {
    await db.exec(`delete from public.customer_call; delete from public.meeting_booking; delete from public.contact;
      insert into public.contact (id, workspace_id, owner) values ('${DANA}', '${TEAM}', '${ANA}'), ('${DANA_2}', '${TEAM}', '${ANA}');`)
  })
  const call = (over = '') => `insert into public.customer_call (workspace_id, user_id${over ? ', contact_id' : ''}) values ('${TEAM}', '${ANA}'${over ? `, '${over}'` : ''})`

  it('has every column the server reads', async () => {
    expect(await attempt(db, `select ${CALL_COLUMNS} from public.customer_call`)).toBeNull()
  })

  it('is read by who sees the contact, or the owner while there is none, and written by the server alone', async () => {
    await db.exec(call(DANA))
    await db.exec(call())
    const seen = (who: string) => asRole(db, 'authenticated', who, () => count())
    expect(await seen(ANA)).toBe(2)
    expect(await seen(BEN)).toBe(0)
    // Gone from the business: only what their contacts show.
    await db.exec(`delete from public.member`)
    expect(await seen(ANA)).toBe(1)
    await db.exec(`insert into public.member values ('${TEAM}', '${ANA}')`)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, call(DANA)))).toMatch(/permission denied/)
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `update public.customer_call set summary = 'x'`))).toMatch(/permission denied/)
    expect(await asRole(db, 'anon', null as never, () => attempt(db, 'select 1 from public.customer_call'))).toMatch(/permission denied/)
  })

  it('follows its contact into another, and to another workspace', async () => {
    await db.exec(call(DANA))
    await db.exec(`update public.contact set merged_into_contact_id = '${DANA_2}' where id = '${DANA}'`)
    expect(await count(`select 1 from public.customer_call where contact_id = '${DANA_2}'`)).toBe(1)
    await db.exec(`update public.contact set workspace_id = '${OTHER}' where id = '${DANA_2}'`)
    expect(await count(`select 1 from public.customer_call where workspace_id = '${OTHER}'`)).toBe(1)
  })

  it('takes a contact made by a call', async () => {
    expect(await attempt(db, `update public.contact set source = 'phone'`)).toBeNull()
    expect(await attempt(db, `update public.contact set source = 'fax'`)).toMatch(/contact_source_check/)
  })

  it('books up to the day’s limit, and not past it', async () => {
    const book = async (n: number, day = 2, workspace = TEAM) => {
      const id = `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
      const json = JSON.stringify({ id, workspace_id: workspace, host_user_id: ANA, starts_at: `2027-01-0${day}T15:00:00Z` })
      return (await db.query<{ s: string }>(`select public.book_meeting_in_day('${json}'::jsonb, array['${ANA}']::uuid[], null, '2027-01-0${day}T05:00:00Z', '2027-01-0${day + 1}T05:00:00Z', 2)->>'status' as s`)).rows[0].s
    }
    expect([await book(1), await book(2), await book(3)]).toEqual(['booked', 'booked', 'day_full'])
    expect(await book(4, 3)).toBe('booked')
    // The owner's other business has its own limit.
    expect(await book(7, 2, OTHER)).toBe('booked')
    // A move is held to it too, and doesn't count itself.
    const move = async (n: number, from: string, to: string) =>
      (await db.query<{ s: string }>(`select public.move_meeting_in_day('d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}', '${from}', '${to}', '${to}', null, '2027-01-02T05:00:00Z', '2027-01-03T05:00:00Z', 2)->>'status' as s`)).rows[0].s
    expect(await move(4, '2027-01-03T15:00:00Z', '2027-01-02T18:00:00Z')).toBe('day_full')
    expect(await move(2, '2027-01-02T15:00:00Z', '2027-01-02T16:00:00Z')).toBe('moved')
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select public.move_meeting_in_day('${DANA}', now(), now(), now(), now(), now(), now(), 1)`))).toMatch(/permission denied/)
    // One called off, or never answered for a day, frees its place.
    await db.exec(`update public.meeting_booking set state = 'cancelled' where id::text like '%01'`)
    expect(await book(5)).toBe('booked')
    await db.exec(`update public.meeting_booking set created_at = now() - interval '25 hours' where id::text like '%02'`)
    expect(await book(6)).toBe('booked')
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select public.book_meeting_in_day('{}'::jsonb, '{}', null, now(), now(), 1)`))).toMatch(/permission denied/)
  })
})

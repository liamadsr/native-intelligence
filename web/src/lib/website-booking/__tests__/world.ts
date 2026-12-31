/**
 * A business with a website, for the tests: the real booking engine on PGlite
 * (./pg.ts) with the tables its readers need, one made-up workspace, and a
 * calendar kept in memory. The test file mocks the edges (`vi.mock`) and
 * points them here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { claimEvents, claimsExcept, readHostClaims, type ClaimExceptions } from '@/lib/availability/claims'
import { hashKey } from '../keys'
import { clientOf, openEngine } from './pg'

export const ANA = 'a0000000-0000-4000-8000-000000000001'
export const TEAM = 'b0000000-0000-4000-8000-000000000001'
export const LINK = 'c0000000-0000-4000-8000-000000000001'
export const SITE = 'd0000000-0000-4000-8000-000000000001'
export const KEY = `wk_${'k'.repeat(43)}`
export const SECRET = `ws_${'s'.repeat(43)}`

export const READERS = `
alter table public.workspace add column if not exists name text not null default 'Fernhill Rugs';
alter table public.contact add column full_name text not null default '', add column first_name text, add column last_name text, add column email text, add column secondary_emails text[] not null default '{}', add column phone text, add column relationship_type text, add column source text, add column visibility text, add column created_by_member_id uuid, add column updated_at timestamptz not null default now(), add column created_at timestamptz not null default now(), add column archived_at timestamptz;
create table public.member (id uuid primary key default gen_random_uuid(), workspace_id uuid, user_id uuid, role text);
create table public.business_profile (workspace_id uuid primary key, owner_user_id uuid, business_name text, customer_facts text, time_zone text, booking_days smallint[] not null default '{1,2,3,4,5}', booking_start text not null default '09:00', booking_end text not null default '17:00', slot_minutes integer not null default 60, lead_hours integer not null default 24, horizon_days integer not null default 14, booking_kind text not null default 'pickup', booking_slug text, reminders boolean not null default true);
alter table public.booking_link add column owner_user_id uuid, add column profile_id uuid, add column slug text, add column title text, add column description text, add column duration_minutes integer not null default 60, add column buffer_before_minutes integer not null default 0, add column buffer_after_minutes integer not null default 0, add column notice_minutes integer not null default 1080, add column window_days integer not null default 56, add column step_minutes integer, add column questions jsonb not null default '[]', add column video boolean not null default false, add column call_here boolean not null default false, add column location text, add column ask_first boolean not null default false, add column host_mode text not null default 'one', add column weekly_hours jsonb, add column date_overrides jsonb not null default '[]', add column time_zone text, add column job_kind text, add column form_id uuid, add column form_rule jsonb, add column form_refusal text, add column active boolean not null default true, add column created_at timestamptz not null default now();
create table public.booking_link_host (link_id uuid, user_id uuid, position integer);
create table public.customer_quote (id uuid primary key default gen_random_uuid(), workspace_id uuid, contact_id uuid, source text, external_id text, status text not null default 'new', customer_name text, customer_email text, customer_phone text, address text, service text, items jsonb not null default '[]', total_cents integer, currency text not null default 'usd', requested_dates text[] not null default '{}', notes text, raw jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index on public.customer_quote (workspace_id, external_id) where external_id is not null;
create table public.customer_reminder (id uuid primary key default gen_random_uuid(), workspace_id uuid, owner_user_id uuid, subject_type text, subject_id uuid, contact_id uuid, phone_e164 text, customer_name text, kind text, starts_at timestamptz, ends_at timestamptz, status text, answer text, answered_at timestamptz, moved_to timestamptz, sent_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz);
`

export interface FakeEvent { id: string; start: string; end: string; title: string; key?: string }

/** The owner's calendar. `down` makes every read and write fail, as a provider's outage does. */
export const calendar = {
  events: [] as FakeEvent[],
  down: false,
  n: 0,
  reset() { this.events = []; this.down = false },
  add(start: string, end: string, title = 'Busy') { const e = { id: `ev-${++this.n}`, start, end, title }; this.events.push(e); return e },
  create: async (_user: string, e: { title: string; start: string; end: string }, _account?: string, o?: { idempotencyKey?: string }) => {
    if (calendar.down) throw new Error('calendar down')
    const had = o?.idempotencyKey ? calendar.events.find((x) => x.key === o.idempotencyKey) : undefined
    if (had) return had
    const made = { ...calendar.add(e.start, e.end, e.title), key: o?.idempotencyKey }
    calendar.events[calendar.events.length - 1] = made
    return made
  },
  remove: async (_user: string, id: string) => { if (calendar.down) throw new Error('calendar down'); calendar.events = calendar.events.filter((e) => e.id !== id) },
  move: async (_user: string, id: string, to: { start: string; end: string }) => { if (calendar.down) throw new Error('calendar down'); calendar.events = calendar.events.map((e) => (e.id === id ? { ...e, ...to } : e)) },
}

export interface World { db: Db; client: SupabaseClient; close: () => Promise<void> }

export async function openWorld(): Promise<World | null> {
  const db = await openEngine(READERS)
  if (!db) return null
  await db.exec(`
    insert into auth.users values ('${ANA}');
    insert into public.workspace (id) values ('${TEAM}');
    insert into public.member (workspace_id, user_id, role) values ('${TEAM}', '${ANA}', 'owner');
    insert into public.business_profile (workspace_id, owner_user_id, business_name, time_zone) values ('${TEAM}', '${ANA}', 'Fernhill Rugs', 'America/New_York')`)
  return { db, client: clientOf(db), close: () => db.close() }
}

/** Every day 9 to 5, an hour each, 4 a day, 18 hours ahead, 56 days out: the website's own rules. */
export async function resetWorld(w: World, connection: Record<string, unknown> = {}): Promise<void> {
  calendar.reset()
  const days = JSON.stringify(Array.from({ length: 7 }, () => [{ start: '09:00', end: '17:00' }]))
  await w.db.exec(`
    delete from public.website_connection; delete from public.meeting_booking; delete from public.host_time_claim;
    delete from public.customer_quote; delete from public.customer_reminder; delete from public.contact; delete from public.booking_link;
    insert into public.booking_link (id, workspace_id, owner_user_id, purpose, title, daily_cap, weekly_hours, time_zone, job_kind) values ('${LINK}', '${TEAM}', '${ANA}', 'job', 'Rug pickup', 4, '${days}', 'America/New_York', 'rug pickup')`)
  const { error } = await w.client.from('website_connection').insert({
    id: SITE, workspace_id: TEAM, owner_user_id: ANA, link_id: LINK, host: 'fernhill.example', key_hash: hashKey(KEY), key_last4: KEY.slice(-4), secret_encrypted: SECRET, enabled: true, ...connection,
  })
  if (error) throw new Error(error.message)
}

/** What the owner's calendar and claims make busy, as listCountedEvents reads them. */
export const busyOf = (w: () => World) => async (userId: string, o: { timeMin: string; timeMax: string; exceptClaims?: ClaimExceptions }) => {
  if (calendar.down) throw new Error('calendar down')
  return [...calendar.events, ...claimEvents(claimsExcept(await readHostClaims(w().client, userId, o), o.exceptClaims))]
}

/**
 * The real booking engine for the tests: the tables 554, 581, 756 and 761
 * work on, their functions taken from the migration files themselves, on
 * PGlite or a real Postgres. Only what those migrations need from the rest
 * of the database is written here.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SUPABASE_BASE } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const file = (name: string) => readFileSync(resolve(__dirname, '../../../../supabase/migrations', name), 'utf8')

export const MIGRATION_761 = file('761_website_connection.sql')

/** One function as a migration defines it. */
function functionOf(sql: string, name: string): string {
  const at = sql.indexOf(`create or replace function public.${name}(`)
  if (at < 0) throw new Error(`${name} is not in that migration`)
  const end = sql.indexOf('$$;', at)
  return sql.slice(at, end + 3)
}

const S581 = file('581_booking_links.sql')
const S756 = file('756_customer_calls.sql')

export const ENGINE = `
${SUPABASE_BASE}
create table public.workspace (id uuid primary key, settings jsonb not null default '{}'::jsonb);
create table public.contact (id uuid primary key default gen_random_uuid(), workspace_id uuid references public.workspace (id) on delete cascade, merged_into_contact_id uuid);
create table public.booking_link (id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspace (id) on delete cascade, purpose text not null default 'meeting', daily_cap integer, updated_at timestamptz not null default now());
create table public.time_offer (id uuid primary key);
create table public.time_offer_slot (id uuid primary key);
create table public.meeting_booking (
  id uuid primary key, workspace_id uuid not null references public.workspace (id) on delete cascade, host_user_id uuid not null, host_name text, source text not null, offer_id uuid, link_id uuid, channel text,
  guest_name text, guest_email text, guest_phone text, guest_time_zone text, guest_note text, contact_id uuid, quote_id uuid, guest_id uuid, kind text, address text, answers jsonb not null default '[]'::jsonb, title text,
  starts_at timestamptz not null, ends_at timestamptz not null, state text not null default 'booking', video boolean not null default false, location text, calendar_account_id uuid, calendar_event_id text, approval_id uuid,
  manage_token_hash text, other_host_ids uuid[] not null default '{}', host_time_zone text, customer_confirmed_at timestamptz, confirmed_at timestamptz, cancelled_at timestamptz, decided_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.host_time_claim (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null, host_user_id uuid not null, starts_at timestamptz not null, ends_at timestamptz not null,
  during tstzrange generated always as (tstzrange(starts_at, ends_at, '[)')) stored,
  kind text not null, claim_key uuid not null, offer_id uuid, slot_id uuid, booking_id uuid references public.meeting_booking (id) on delete cascade, expires_at timestamptz, created_at timestamptz not null default now());
alter table public.host_time_claim add constraint host_time_claim_no_overlap exclude using gist (host_user_id with =, during with &&, claim_key with <>);
${['write_meeting_booking', 'book_meeting', 'move_meeting_booking'].map((f) => functionOf(S581, f)).join('\n')}
${['book_meeting_in_day', 'move_meeting_in_day'].map((f) => functionOf(S756, f)).join('\n')}
`

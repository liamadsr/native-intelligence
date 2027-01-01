/**
 * Migration 764 on a real Postgres engine (PGlite, where PGLITE_MODULE points
 * at one; skipped otherwise): applied twice, then the day's places, the money
 * limits, the one free look, the phone-only free account and the lent address.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadPglite, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'

const PGlite = await loadPglite()
const migration = readFileSync(join(process.cwd(), 'supabase/migrations/764_text_signup.sql'), 'utf8')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ANN, BEN, MAIL] = [1, 2, 3].map(id)
const phone = (n: number) => `+1845555${String(n).padStart(4, '0')}`

const BEFORE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text, phone text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, updated_at timestamptz, created_at timestamptz default now());
create table public.connected_account (user_id uuid, account_email text, capability text, is_enabled boolean);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text, identity_data jsonb);
create table public.workspace (id uuid primary key);
create table public.phone_signup_code (id uuid primary key default gen_random_uuid(), phone_e164 text, code_hash text);
create table public.one_time_link (id uuid primary key default gen_random_uuid(), purpose text);
create table public.sms_message (id uuid primary key default gen_random_uuid(), kind text);
create table public.open_signup (enabled boolean);
insert into public.open_signup values (true);
create table public.open_trial (user_id uuid, mailbox_hash text);
create table public.free_account (user_id uuid primary key references auth.users(id) on delete cascade, mailbox_hash text not null unique, started_at timestamptz not null default now());
create function public.is_disposable_email_domain(d text) returns boolean language sql immutable as $$ select d = 'mailinator.com' $$;
create function public.signup_mailbox(e text) returns text language sql immutable as $$ select replace(split_part(split_part(lower(e), '@', 1), '+', 1), '.', '') || '@' || split_part(lower(e), '@', 2) $$;
insert into auth.users (id, phone, phone_confirmed_at) values ('${ANN}', '18455550101', now()), ('${BEN}', '18455550102', now());
insert into auth.users (id, email, email_confirmed_at) values ('${MAIL}', 'jo@example.com', now());
`

describe.skipIf(!PGlite)('migration 764 on Postgres', () => {
  let db: Db
  const one = async <T,>(sql: string) => (await db.query<T>(sql)).rows[0]
  const claim = (p: string) => one<{ id: string | null; reason: string }>(`select id, reason from public.claim_text_signup('${p}', 'home')`)
  const spend = async (u: string | null, kind: string, usd: number) => (await one<{ r: boolean }>(`select public.spend_text_signup(${u ? `'${u}'` : 'null'}, '${kind}', ${usd}) r`)).r
  const look = async (u: string, box: string) => (await one<{ r: string }>(`select public.claim_first_look('${u}', '${box}') r`)).r
  const free = async (u: string) => (await one<{ r: string }>(`select public.start_free_account('${u}') r`)).r
  const day = () => one<{ accounts: number; spent: number }>('select accounts, spent_usd::float8 spent from public.text_signup_day')
  const signUp = async (u: string, p: string) => {
    const c = await claim(p)
    await db.exec(`update public.text_signup set user_id = '${u}' where id = '${c.id}'`)
  }

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(BEFORE)
    await db.exec(migration)
    await db.exec(migration)
  }, 60_000)
  afterAll(() => db?.close())
  beforeEach(() =>
    db.exec(`delete from public.text_signup; delete from public.text_signup_day; delete from public.free_account;
      update public.text_signup_limits set accounts_per_day = 50, day_cap_usd = 30, person_cap_usd = 0.50, ai_cap_usd = 0.25, home_open = true;
      update public.open_signup set enabled = true`),
  )

  it('starts at fifty accounts a day, and not one more', async () => {
    for (let n = 0; n < 50; n++) expect((await claim(phone(n))).reason).toBe('ok')
    expect(await claim(phone(50))).toEqual({ id: null, reason: 'full' })
  })

  it('keeps the home page closed until it is opened, and the text door apart from it', async () => {
    await db.exec('update public.text_signup_limits set home_open = default')
    expect((await claim(phone(1))).reason).toBe('off')
    expect((await one<{ reason: string }>(`select reason from public.claim_text_signup('${phone(1)}', 'text')`)).reason).toBe('ok')
  })

  it('an email opens the account that signs in with it, or a phone account’s connected mailbox; nobody else’s', async () => {
    const whose = async (e: string) => (await one<{ r: string | null }>(`select public.account_for_sign_in_link('${e}') r`)).r
    await signUp(ANN, phone(1))
    await db.exec(`insert into public.connected_account values ('${ANN}', 'ann@example.com', 'email', true), ('${BEN}', 'ben@example.com', 'email', true), ('${ANN}', 'off@example.com', 'email', false), ('${ANN}', 'jo@example.com', 'email', true)`)
    expect(await whose(' Ann@Example.com ')).toBe(ANN)
    expect(await whose('ben@example.com')).toBeNull()
    // Switched off, it is still theirs: the code alone mustn't be enough, and the link must work.
    expect(await whose('off@example.com')).toBe(ANN)
    expect(await whose('jo@example.com')).toBe(MAIL)
  })

  it('counts and writes a code in one step: three a number, ten an address, and nothing past a limit', async () => {
    let n = 0
    const take = async (p: string, ip: string, intent = 'signup') => (await one<{ r: string }>(`select public.take_phone_web_code('${p}', '${intent}', '${String(++n).padStart(64, 'a')}', '${'b'.repeat(64)}', ${intent === 'signup' ? "'v'" : 'null'}, '${ip}') r`)).r
    expect([await take(phone(1), 'i1'), await take(phone(1), 'i2'), await take(phone(1), 'i3'), await take(phone(1), 'i4')]).toEqual(['first', 'ok', 'ok', 'number_full'])
    for (let k = 10; k < 20; k++) expect(await take(phone(k), 'same')).toBe('first')
    expect(await take(phone(30), 'same')).toBe('address_full')
    expect((await one<{ c: number }>('select count(*)::int c from public.phone_web_code')).c).toBe(13)
  })

  it('gives a place back only while no account was made with it', async () => {
    const a = await claim(phone(1))
    await db.exec(`select public.release_text_signup('${a.id}')`)
    expect((await day()).accounts).toBe(0)
    await signUp(ANN, phone(1))
    await db.exec(`select public.release_text_signup((select id from public.text_signup))`)
    expect((await day()).accounts).toBe(1)
  })

  it('refuses a number used in the last month, a closed door and a spent day', async () => {
    await claim(phone(1))
    expect((await claim(phone(1))).reason).toBe('recent')
    await db.exec(`update public.text_signup set created_at = now() - interval '31 days'`)
    expect((await claim(phone(1))).reason).toBe('ok')
    await db.exec('update public.open_signup set enabled = false')
    expect((await claim(phone(2))).reason).toBe('off')
    await db.exec('update public.open_signup set enabled = true; update public.text_signup_day set spent_usd = 30')
    expect((await claim(phone(2))).reason).toBe('full')
  })

  it('holds a person to their money, AI to its share, and the day to its own', async () => {
    await signUp(ANN, phone(1))
    await signUp(BEN, phone(2))
    expect(await spend(ANN, 'ai', 0.2)).toBe(true)
    expect(await spend(ANN, 'ai', 0.06)).toBe(false)
    expect(await spend(ANN, 'text', 0.3)).toBe(true)
    expect(await spend(ANN, 'text', 0.01)).toBe(false)
    expect((await day()).spent).toBeCloseTo(0.5)
    await db.exec('update public.text_signup_limits set day_cap_usd = 0.55')
    expect(await spend(BEN, 'text', 0.06)).toBe(false)
    expect(await spend(null, 'check', 0.05)).toBe(true)
    expect(await spend(null, 'check', 0.01)).toBe(false)
  })

  it('spends nothing for a person who did not sign up by text, and no AI for nobody', async () => {
    expect(await spend(MAIL, 'text', 0.01)).toBe(false)
    expect(await spend(null, 'ai', 0.01)).toBe(false)
    expect(await spend(ANN, 'text', -1)).toBe(false)
  })

  it('gives one look per account and per mailbox', async () => {
    await signUp(ANN, phone(1))
    await signUp(BEN, phone(2))
    expect(await look(ANN, 'alex.fern@gmail.com')).toBe('claimed')
    expect(await look(ANN, 'other@gmail.com')).toBe('done')
    expect(await look(BEN, 'alexfern+two@gmail.com')).toBe('used')
    expect((await one<{ step: string }>(`select step from public.text_signup where user_id = '${BEN}'`)).step).toBe('hello')
  })

  it('gives a phone-only account the free account only through that door', async () => {
    expect(await free(ANN)).toBe('unconfirmed')
    await signUp(ANN, phone(1))
    expect(await free(ANN)).toBe('started')
    expect(await free(MAIL)).toBe('started')
  })

  it('takes away the lent address and no other', async () => {
    await db.exec(`update auth.users set email = '${ANN}@phone.invalid', email_confirmed_at = now() where id = '${ANN}';
      insert into auth.identities (user_id, provider, identity_data) values ('${ANN}', 'email', '{"email":"${ANN}@phone.invalid"}'), ('${ANN}', 'phone', '{}'), ('${MAIL}', 'email', '{"email":"jo@example.com"}')`)
    const clear = async (u: string) => (await one<{ r: boolean }>(`select public.clear_phone_session_email('${u}') r`)).r
    expect(await clear(ANN)).toBe(true)
    expect(await clear(MAIL)).toBe(false)
    expect((await one<{ email: string | null }>(`select email from auth.users where id = '${ANN}'`)).email).toBeNull()
    expect((await one<{ n: number }>('select count(*)::int n from auth.identities')).n).toBe(2)
  })

  it('is closed to everyone but the service role', async () => {
    const open = await db.query<{ proname: string }>(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
      and proname in ('claim_text_signup','release_text_signup','spend_text_signup','claim_first_look','start_free_account','clear_phone_session_email')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)
    expect(open.rows).toEqual([])
    const tables = await db.query<{ t: string }>(`select t from unnest(array['phone_web_code','text_signup','text_signup_limits','text_signup_day']) t
      where has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')`)
    expect(tables.rows).toEqual([])
  })
})

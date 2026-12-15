/**
 * Migration 736: public.legacy_users, the former Dial8 users. TEXT CHECKS of
 * the SQL file (no Postgres engine is a dependency of this repository): the
 * only 736, structure only (no person's data in this public repository: the
 * import script streams the export in), re-runnable, readable by the service
 * role only, the columns the code reads, and the schema reload.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'supabase/migrations')
const FILE = '736_legacy_users.sql'
const BODY = readFileSync(join(DIR, FILE), 'utf8')
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()

describe('migration 736', () => {
  it('is the only 736', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('736_'))).toEqual([FILE])
  })

  it('makes the table and nothing else: no rows, no email in it', () => {
    expect(BODY).toContain('create table if not exists public.legacy_users (')
    expect(BODY).not.toMatch(/\binsert\b|\bcopy\b|\bupdate\b|\bdelete\b/)
    expect(BODY).not.toMatch(/@[a-z0-9-]+\.[a-z]/)
  })

  it('has the columns the code reads and the import writes', () => {
    for (const col of [
      'id uuid primary key',
      'legacy_id integer not null unique',
      'email text not null unique',
      'name text',
      'signed_up_at timestamptz not null',
      'last_login_at timestamptz',
      'plan text',
      'subscription_status text',
      'unsubscribed boolean not null default false',
      'unsubscribed_at timestamptz',
      "original jsonb not null default '{}'::jsonb",
      'imported_at timestamptz not null default now()',
    ]) {
      expect(BODY).toContain(col)
    }
    expect(BODY).toContain("check (email <> '' and email = lower(btrim(email)))")
  })

  it('is for the service role only, behind RLS', () => {
    expect(BODY).toContain('alter table public.legacy_users enable row level security;')
    expect(BODY).toContain('revoke all on table public.legacy_users from public, anon, authenticated;')
    expect(BODY).toContain('grant all on table public.legacy_users to service_role;')
    expect(BODY).not.toContain('create policy')
  })

  it('ends by reloading the data API schema', () => {
    expect(BODY.endsWith("notify pgrst, 'reload schema';")).toBe(true)
  })
})

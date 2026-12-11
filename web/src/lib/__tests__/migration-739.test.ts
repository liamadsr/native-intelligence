/**
 * Migration 739: public.email_unsubscribes, every address that used an
 * unsubscribe link. TEXT CHECKS of the SQL file (no Postgres engine is a
 * dependency of this repository): the only 739, no address written in it
 * (the copy of the existing opt-outs reads the database's own rows),
 * re-runnable, for the service role only, the columns the code reads, and
 * the schema reload.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'supabase/migrations')
const FILE = '739_email_unsubscribes.sql'
const BODY = readFileSync(join(DIR, FILE), 'utf8')
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()

describe('migration 739', () => {
  it('is the only 739', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('739_'))).toEqual([FILE])
  })

  it('makes the table keyed by the lower-cased address, and writes no address of its own', () => {
    expect(BODY).toContain('create table if not exists public.email_unsubscribes (')
    expect(BODY).toContain('email text primary key')
    expect(BODY).toContain('unsubscribed_at timestamptz not null default now()')
    // The app's key (optOutKey: trim, then lower-case), whitespace of any kind.
    expect(BODY).toContain("check (email <> '' and email = lower(regexp_replace(email, '^\\s+|\\s+$', '', 'g')))")
    expect(BODY).not.toMatch(/@[a-z0-9-]+\.[a-z]/)
    expect(BODY).not.toMatch(/\bvalues\b|\bcopy\b|\bupdate\b|\bdelete\b|\btruncate\b|\bdrop\b/)
  })

  it('copies only the opt-outs the two flags already hold, and adds only new ones on a re-run', () => {
    const inserts = BODY.match(/insert into public\.email_unsubscribes[^;]*;/g) ?? []
    expect(inserts).toHaveLength(2)
    expect(inserts[0]).toContain('from public.early_access where unsubscribed')
    expect(inserts[1]).toContain('from public.legacy_users l')
    expect(inserts[1]).toContain('where l.unsubscribed')
    for (const insert of inserts) expect(insert).toContain("lower(regexp_replace(")
    for (const insert of inserts) expect(insert).toContain('on conflict (email) do nothing')
    // A database without 736 has no legacy_users: the copy is skipped, not an error.
    expect(BODY).toContain("if to_regclass('public.legacy_users') is not null then")
  })

  it('is for the service role only, behind RLS', () => {
    expect(BODY).toContain('alter table public.email_unsubscribes enable row level security;')
    expect(BODY).toContain('revoke all on table public.email_unsubscribes from public, anon, authenticated;')
    expect(BODY).toContain('grant all on table public.email_unsubscribes to service_role;')
    expect(BODY).not.toContain('create policy')
  })

  it('ends by reloading the data API schema', () => {
    expect(BODY.endsWith("notify pgrst, 'reload schema';")).toBe(true)
  })
})

/**
 * Migration 735: home_turn.reason takes 'app_message' (the person's in-app
 * message handed to their own Claude Code). TEXT CHECKS of the SQL file (no
 * Postgres engine is a dependency of this repository): the check is 720's
 * plus 'app_message', in HOME_TURN_REASONS' order, added NOT VALID and then
 * validated on its own, and the file is safe to run twice.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOME_TURN_REASONS } from '@/lib/chat/home-turn'

const DIR = join(process.cwd(), 'supabase/migrations')
const read = (name: string) => readFileSync(join(DIR, name), 'utf8')
const flat = (s: string) =>
  s
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
const BODY = flat(read('735_app_message_turn.sql'))
const reasons = (body: string) =>
  /home_turn_reason_check check \(reason in \(([^)]*)\)\)/.exec(body)?.[1].split(',').map((v) => v.trim().replace(/'/g, '')) ?? []

describe('migration 735', () => {
  it('is the only 735', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('735_'))).toEqual(['735_app_message_turn.sql'])
  })

  it("widens the reason check to 720's plus 'app_message', matching HOME_TURN_REASONS", () => {
    const listed = reasons(BODY)
    expect(listed).toEqual([...reasons(flat(read('720_dreamer.sql'))), 'app_message'])
    expect(listed).toEqual([...HOME_TURN_REASONS])
  })

  it('adds it NOT VALID, drops the old one guarded, and validates it after', () => {
    expect(BODY).toContain('alter table public.home_turn drop constraint if exists home_turn_reason_check;')
    const add = BODY.indexOf('add constraint home_turn_reason_check')
    const validate = BODY.indexOf('alter table public.home_turn validate constraint home_turn_reason_check;')
    expect(add).toBeGreaterThan(0)
    expect(BODY.slice(add, validate)).toContain(') not valid;')
    expect(validate).toBeGreaterThan(add)
    expect(BODY.endsWith("notify pgrst, 'reload schema';")).toBe(true)
  })

  it('touches nothing else', () => {
    const statements = BODY.split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements).toHaveLength(4)
  })
})

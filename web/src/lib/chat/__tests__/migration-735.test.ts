/**
 * Migration 735: home_turn.reason takes 'app_message' (the person's in-app
 * message handed to their own Claude Code). TEXT CHECKS of the SQL file (no
 * Postgres engine is a dependency of this repository): the check is 720's
 * plus 'app_message', in HOME_TURN_REASONS' order, added NOT VALID and then
 * validated on its own, all inside its own begin/commit (the schema reload
 * after), and the file is safe to run twice. Then the marker
 * function the app probes before it hands an in-app message over
 * (src/lib/chat/app-message-ready.ts), callable by the service role only.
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

  it('adds the marker the app probes, after the check, for the service role only', () => {
    const fn = BODY.indexOf("create or replace function public.home_turn_takes_app_message() returns boolean language sql immutable as 'select true';")
    expect(fn).toBeGreaterThan(BODY.indexOf('validate constraint home_turn_reason_check'))
    expect(BODY).toContain('revoke all on function public.home_turn_takes_app_message() from public, anon, authenticated;')
    expect(BODY).toContain('grant execute on function public.home_turn_takes_app_message() to service_role;')
  })

  it('names the function the app calls', async () => {
    const { APP_MESSAGE_READY_FN } = await import('@/lib/chat/app-message-ready')
    expect(BODY).toContain(`function public.${APP_MESSAGE_READY_FN}()`)
  })

  it('runs in its own transaction: no moment without the check, the reload after the commit', () => {
    const statements = BODY.split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements[0]).toBe('begin')
    expect(statements.filter((s) => s === 'begin')).toHaveLength(1)
    expect(statements.filter((s) => s === 'commit')).toHaveLength(1)
    const commit = statements.indexOf('commit')
    // The drop, the add, the validation, the function and its grants: all inside.
    for (const part of ['drop constraint if exists home_turn_reason_check', 'add constraint home_turn_reason_check', 'validate constraint home_turn_reason_check', 'function public.home_turn_takes_app_message()', 'revoke all on function', 'grant execute on function']) {
      const at = statements.findIndex((s) => s.includes(part))
      expect(at, part).toBeGreaterThan(0)
      expect(at, part).toBeLessThan(commit)
    }
    expect(statements[commit + 1]).toBe("notify pgrst, 'reload schema'")
    expect(statements).toHaveLength(commit + 2)
  })

  it('is safe to run twice: the drop is guarded and the function replaced', () => {
    expect(BODY).toContain('drop constraint if exists home_turn_reason_check')
    expect(BODY).toContain('create or replace function public.home_turn_takes_app_message()')
  })

  it('touches nothing else', () => {
    const statements = BODY.split(';').map((s) => s.trim()).filter(Boolean)
    expect(statements).toHaveLength(9)
  })
})

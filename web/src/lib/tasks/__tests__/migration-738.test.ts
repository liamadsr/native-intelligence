/**
 * Migration 738: action_external_task.provider takes 'copilot'. TEXT CHECKS of
 * the SQL file (no Postgres engine is a dependency of this repository): the
 * check is 217's three trackers plus 'copilot', added NOT VALID then validated,
 * inside its own begin/commit, with the schema reload after, and the provider
 * is the one the push writes.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COPILOT_PROVIDER } from '@/lib/tasks/copilot-push'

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
const BODY = flat(read('738_copilot_action_links.sql'))
const providers = (body: string) =>
  /action_external_task_provider_check check \(provider in \(([^)]*)\)\)/.exec(body)?.[1].split(',').map((v) => v.trim().replace(/'/g, '')) ?? []

describe('migration 738', () => {
  it('is the only 738', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('738_'))).toEqual(['738_copilot_action_links.sql'])
  })

  it("widens 217's provider check by the push's provider", () => {
    expect(providers(BODY)).toEqual([...providers(flat(read('217_linear_tasks_integration.sql'))), COPILOT_PROVIDER])
  })

  it('adds it NOT VALID inside a transaction, validates it, then reloads the schema', () => {
    expect(BODY.startsWith('begin;')).toBe(true)
    expect(BODY).toContain('alter table public.action_external_task drop constraint if exists action_external_task_provider_check;')
    const add = BODY.indexOf('add constraint action_external_task_provider_check')
    const validate = BODY.indexOf('validate constraint action_external_task_provider_check;')
    expect(BODY.slice(add, validate)).toContain(') not valid;')
    expect(validate).toBeGreaterThan(add)
    expect(BODY.indexOf('commit;')).toBeGreaterThan(validate)
    expect(BODY.endsWith("notify pgrst, 'reload schema';")).toBe(true)
  })
})

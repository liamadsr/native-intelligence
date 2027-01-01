/**
 * Migration 765 (the widget's keys and what changed for it). Run as SQL by
 * supabase/tests/765_widget_keys.sql; this pins the file's text: both tables
 * the service role's alone, every function a definer no client can call, and
 * triggers that only ever add a row.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/765_widget_keys.sql'), 'utf8')
const body = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
const flat = body.replace(/\s+/g, ' ')

describe('migration 765', () => {
  it('is one transaction, safe to run twice, and reloads the API schema', () => {
    expect(sql).not.toContain('\\')
    expect(body).toMatch(/^\s*begin;\s*SET LOCAL lock_timeout = '5s';/)
    expect(body.trimEnd().endsWith("notify pgrst, 'reload schema';\n\ncommit;")).toBe(true)
    expect(body).not.toMatch(/create table (?!if not exists)|create (unique )?index (?!if not exists)|drop table|truncate/)
    const made = [...body.matchAll(/create trigger (\w+)/g)].map((m) => m[1])
    expect(made).toHaveLength(13)
    for (const name of made) expect(body).toMatch(new RegExp(`drop trigger if exists ${name} on`))
  })

  it.each(['widget_key', 'widget_change'])('%s: row level security, the service role only', (table) => {
    expect(flat).toContain(`alter table public.${table} enable row level security;`)
    expect(flat).toContain(`revoke all on table public.${table} from public, anon, authenticated;`)
    expect(flat).toContain(`grant select, insert, update, delete on table public.${table} to service_role;`)
    expect(body).not.toMatch(/create policy|to anon;|to authenticated;/)
  })

  it('keeps a hash, never a key, one per install, and goes with the person, the workspace and the membership', () => {
    expect(flat).toContain("key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$')")
    expect(flat).toContain('widget_key_install_key on public.widget_key (install_id)')
    expect(flat).toContain('references auth.users(id) on delete cascade')
    expect(flat).toContain('references public.workspace(id) on delete cascade')
    expect(flat).toMatch(/after delete on public\.member for each row execute function public\.widget_key_member_gone_trigger/)
  })

  it('every function of its own is a definer with a pinned path that no client can call', () => {
    const functions = [...body.matchAll(/create or replace function public\.(widget_\w+)\(([^)]*)\)([\s\S]*?)as \$\$/g)]
    expect(functions).toHaveLength(6)
    for (const [, name, args, head] of functions) {
      expect(head, name).toContain('security definer')
      expect(head, name).toContain('set search_path = public, pg_temp')
      const types = args.split(',').map((a) => a.trim().split(' ')[1]).filter(Boolean).join(', ')
      expect(body, name).toContain(`revoke all on function public.${name}(${types}) from public, anon, authenticated;`)
    }
  })

  it('a change is a row added: nothing two writers could wait for', () => {
    const triggers = body.slice(body.indexOf('function public.widget_mark('), body.indexOf('function public.widget_key_member_gone_trigger'))
    expect(triggers).not.toMatch(/\bupdate public\.|on conflict|exception when/)
    expect(body.slice(body.indexOf('create table if not exists public.widget_change'), body.indexOf('alter table public.widget_change'))).not.toMatch(/references|unique/)
  })

  it('only a service-role request can say a change is a member’s', () => {
    const actor = /create or replace function public\.entity_activity_actor[\s\S]*?\n\$\$;/.exec(sql)?.[0] ?? ''
    const role = actor.indexOf("if jwt_role is distinct from 'service_role' then")
    expect(role).toBeGreaterThan(actor.indexOf('auth.uid()'))
    expect(role).toBeLessThan(actor.indexOf("= 'member' and u is not null"))
  })
})

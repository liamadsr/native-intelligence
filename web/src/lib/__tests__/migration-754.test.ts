import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// 754: a deal (any table row) opens as a page: comments on it, its own saved
// views of its tasks, and notifications that point at it. The engine test
// beside this one runs the SQL; this pins the lists it restates.
const DIR = join(process.cwd(), 'supabase/migrations')
const read = (f: string) => readFileSync(join(DIR, f), 'utf8').replace(/--[^\n]*/g, '')
const FILE = '754_deal_page.sql'
const sql = read(FILE)
const quoted = (s: string) => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])

describe('migration 754: a deal opens as a page', () => {
  it('is one transaction and can run twice', () => {
    expect(sql.match(/^\s*begin\s*;/gim)).toHaveLength(1)
    expect(sql.trim().endsWith('commit;')).toBe(true)
    expect(sql).toMatch(/add value if not exists 'data_row'/i)
    for (const m of sql.matchAll(/create policy (\w+)/gi)) expect(sql).toMatch(new RegExp(`drop policy if exists ${m[1]} on public\\.comment`, 'i'))
  })

  it('knows a comment’s author on every kind the app comments on', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/comments.ts'), 'utf8')
    const line = source.match(/export type CommentableType = ([^\n]+)/)?.[1] ?? ''
    const body = sql.slice(sql.indexOf('function public.comment_written_by_me'))
    expect([...body.matchAll(/when '([a-z_]+)' then/g)].map((m) => m[1]).sort()).toEqual(quoted(line).sort())
  })

  it('keeps every notification target the newest list before it had, and adds a row', () => {
    const lists = readdirSync(DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
      .flatMap((f) => [...read(f).matchAll(/add constraint notification_target_type_check\s+check\s*\(\s*target_type in \(([^)]*)\)/gi)].map((m) => ({ f, list: quoted(m[1]) })))
    const at = lists.findIndex((l) => l.f === FILE)
    expect(at).toBeGreaterThan(0)
    expect([...lists[at].list].sort()).toEqual([...lists[at - 1].list, 'data_row'].sort())
  })
})

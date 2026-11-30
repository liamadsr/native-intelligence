/**
 * Migration 728 (a Studio video shared by link through public.share; docs/plans/studio-share-link.md §6), pinned:
 * additive, its own begin/commit, the CHECK widened by 'studio_video' only, both of 447's rules given a Studio
 * branch with their other branches unchanged, and a trashed video's links switched off.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(path.join(process.cwd(), 'supabase/migrations/728_studio_share_links.sql'), 'utf8')
const m447 = readFileSync(path.join(process.cwd(), 'supabase/migrations/447_share_row_lockdown.sql'), 'utf8')
const code = sql.replace(/--.*$/gm, '')

/** One function's body (between its `AS $$` and `$$`). */
const body = (src: string, name: string) => {
  const at = src.indexOf(`FUNCTION ${name}(`)
  const start = src.indexOf('$$', at) + 2
  return src.slice(start, src.indexOf('$$', start))
}

describe('migration 728', () => {
  it('holds its own transaction, so it is applied WITHOUT --single-transaction', () => {
    expect(code.trim()).toMatch(/^begin;/)
    expect(code.trim()).toMatch(/commit;$/)
    expect(sql).toMatch(/WITHOUT --single-transaction/)
  })

  it('widens the kinds a share names by studio_video only, and drops nothing else', () => {
    expect(code).toMatch(/check \(shareable_type in \('capture', 'document', 'studio_video'\)\)/)
    expect(code).not.toMatch(/drop (table|column|policy|function)/i)
  })

  it("keeps 447's branches of both rules, word for word, and adds the Studio's", () => {
    for (const name of ['public.share_target_visible', 'private.share_link_opens']) {
      const before = body(m447, name)
      const after = body(sql, name)
      const old = before.slice(0, before.indexOf('ELSE false'))
      expect(after.startsWith(old)).toBe(true)
      expect(after).toMatch(/WHEN 'studio_video' THEN EXISTS/)
      expect(after).toMatch(/sv\.archived_at IS NULL/)
    }
    // A guest can't write one (the Studio is every member's but a guest's).
    expect(body(sql, 'public.share_target_visible')).toMatch(/m\.role IS DISTINCT FROM 'guest'/)
  })

  it('switches off a video’s links when it goes to the trash', () => {
    expect(code).toMatch(/AFTER UPDATE OF archived_at ON public\.studio_video/)
    expect(code).toMatch(/WHEN \(new\.archived_at IS NOT NULL AND old\.archived_at IS NULL\)/)
  })

  it('has no backslash (one apply path decodes them)', () => {
    expect(sql.includes('\\')).toBe(false)
  })
})

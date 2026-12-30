/**
 * The shortcut registry (lib/shortcuts.ts) is coherent: no two shortcuts fire
 * on the same keys, no shortcut takes a key the browser, the OS or the
 * desktop app keeps, and every `/` page has its own G then a letter.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  GO_TO,
  GO_TO_PREFIX,
  NO_GO_TO_PAGES,
  SHORTCUTS,
  findShortcutConflicts,
  goToFor,
  keysText,
  normalizeKeys,
  type ShortcutDef,
} from '../shortcuts'
import { CARD_PAGES } from '../chat-cards/page-menu'
import { PAGE_GROUPS } from '@/app/account/(dashboard)/rail/page-groups'
import { RAIL_PAGES } from '@/app/account/(dashboard)/rail/rail-pages'

describe('the shortcut registry', () => {
  it('has no conflicts', () => {
    expect(findShortcutConflicts()).toEqual([])
  })

  it('has none with Mail’s lanes on either', async () => {
    vi.stubEnv('NEXT_PUBLIC_MAIL_LANES', '1')
    vi.resetModules()
    const on = await import('../shortcuts')
    vi.unstubAllEnvs()
    expect(on.SHORTCUTS.some((s) => s.id === 'mail-lane')).toBe(true)
    expect(on.findShortcutConflicts()).toEqual([])
  })

  it('has no Esc that leaves a page: only ones that close or clear something open in it', () => {
    expect(SHORTCUTS.filter((s) => s.keys.includes('escape') && (s.scope === 'global' || s.scope === 'page-card'))).toEqual([])
  })

  it('catches two shortcuts on the same keys where both can fire', () => {
    const extra: ShortcutDef = { id: 'x', keys: ['shift+mod+k'], label: 'X', section: 'General', scope: 'mail' }
    const clash: ShortcutDef = { id: 'y', keys: ['mod+shift+k'], label: 'Y', section: 'General', scope: 'global' }
    expect(findShortcutConflicts([extra, clash], [])).toEqual([{ keys: 'mod+shift+k', ids: ['x', 'y'], why: 'same keys' }])
  })

  it('lets two pages use the same key, and a page stand in for an app-wide key only when it says so', () => {
    const mail: ShortcutDef = { id: 'm', keys: ['j'], label: 'M', section: 'Mail', scope: 'mail' }
    const panel: ShortcutDef = { id: 'p', keys: ['j'], label: 'P', section: 'General', scope: 'palette' }
    expect(findShortcutConflicts([mail, panel], [])).toEqual([])
    const create: ShortcutDef = { id: 'create', keys: ['c'], label: 'Create', section: 'General', scope: 'global' }
    const compose: ShortcutDef = { id: 'compose', keys: ['c'], label: 'Compose', section: 'Mail', scope: 'mail' }
    expect(findShortcutConflicts([create, compose], [])).toHaveLength(1)
    expect(findShortcutConflicts([create, { ...compose, overrides: 'create' }], [])).toEqual([])
  })

  it('refuses a bare key that starts a sequence, and a reserved key', () => {
    const bareG: ShortcutDef = { id: 'g', keys: ['g'], label: 'G', section: 'General', scope: 'mail' }
    expect(findShortcutConflicts([...SHORTCUTS, bareG]).some((c) => c.ids.includes('g') && c.why === 'one starts the other')).toBe(true)
    const find: ShortcutDef = { id: 'find', keys: ['mod+f'], label: 'Find', section: 'General', scope: 'mail' }
    expect(findShortcutConflicts([find])).toEqual([{ keys: 'mod+f', ids: ['find', 'find'], why: 'kept by the browser, the OS or the desktop app' }])
  })

  it('gives every `/` page a go-to: its own, or (an SEO section) its group’s, or says why it has none', () => {
    const own = new Set(GO_TO.flatMap((g) => (g.target.type === 'page' ? [g.target.slug] : [])))
    const groups = new Set(GO_TO.flatMap((g) => (g.target.type === 'group' ? PAGE_GROUPS[g.target.id].members : [])))
    const missing = CARD_PAGES.map((p) => p.slug).filter((slug) => !own.has(slug) && !groups.has(slug) && !NO_GO_TO_PAGES[slug])
    expect(missing).toEqual([])
    // A page said to have none really has none, and is a real `/` page.
    for (const slug of Object.keys(NO_GO_TO_PAGES)) {
      expect(own.has(slug), slug).toBe(false)
      expect(CARD_PAGES.some((p) => p.slug === slug), slug).toBe(true)
    }
    // Each go-to page is a real `/` page.
    const slugs = new Set(CARD_PAGES.map((p) => p.slug))
    expect([...own].filter((s) => !slugs.has(s))).toEqual([])
  })

  it('gives every rail icon a go-to for its tooltip, but a page said to have none', () => {
    for (const def of RAIL_PAGES) {
      if (def.slug && def.slug in NO_GO_TO_PAGES) continue
      expect(goToFor({ group: def.id }) ?? goToFor({ slug: def.slug }), def.id).not.toBeNull()
    }
    expect(goToFor({ home: true })?.letter).toBe('h')
  })

  it('uses one letter a–z per go-to, G itself only for Reviews (the last letter free), and the owner’s G M, G C, G H', () => {
    const letters = GO_TO.map((g) => g.letter)
    expect(new Set(letters).size).toBe(letters.length)
    expect(letters.every((l) => /^[a-z]$/.test(l))).toBe(true)
    expect(GO_TO.filter((g) => g.letter === GO_TO_PREFIX).map((g) => g.label)).toEqual(['Reviews'])
    expect(goToFor({ slug: 'mail' })?.letter).toBe('m')
    expect(goToFor({ slug: 'calendar' })?.letter).toBe('c')
    expect(goToFor({ slug: 'projects' })?.letter).toBe('p')
  })

  it('writes keys for people', () => {
    expect(keysText('g m', true)).toBe('G then M')
    expect(keysText('mod+k', true)).toBe('⌘K')
    expect(keysText('mod+k', false)).toBe('Ctrl+K')
    expect(keysText('shift+h', true)).toBe('⇧H')
    expect(normalizeKeys('Shift+Mod+K')).toBe('mod+shift+k')
  })

  it('reads C then a letter in the menu C opens, and nowhere else', async () => {
    const { CREATE_SHORTCUTS, findShortcutConflicts: find } = await import('../shortcuts')
    const letters = CREATE_SHORTCUTS.filter((s) => s.createType)
    expect(letters.length).toBeGreaterThan(8)
    for (const s of letters) {
      expect(s.keys[0]).toMatch(/^c [a-z]$/)
      expect(s.continues).toBe('create')
    }
    // Without `continues`, C then A would be a bare C that starts a sequence.
    const create: ShortcutDef = { id: 'create', keys: ['c'], label: 'Create', section: 'General', scope: 'global' }
    const loose: ShortcutDef = { id: 'loose', keys: ['c a'], label: 'Loose', section: 'Create', scope: 'create-menu' }
    expect(find([create, loose], [])).toHaveLength(1)
    expect(find([create, { ...loose, continues: 'create' }], [])).toEqual([])
  })
})

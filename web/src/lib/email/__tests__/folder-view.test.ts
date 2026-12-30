import { describe, expect, it, vi } from 'vitest'
import { folderSays, folderSections, searchedFolder, standsIn, type FolderPlace } from '../folder-view'

const folder = (id: string): FolderPlace => ({ kind: 'folder', id, name: id })
const t = (id: string, over = {}) => ({ provider_thread_id: id, folder: 'sent', lane: 'viewed', ...over })
const heads = (s: ReturnType<typeof folderSections>) => s.map((g) => [g.label, g.count, g.rows.map((r) => r.provider_thread_id).join()])
const wait = (now: boolean) => ({ back: { kind: 'follow_up' as const, until: '2027-01-02T09:00:00Z', now } })

describe('the headings of a folder', () => {
  it('Sent: what waits for an answer first, whatever page is loaded, and not twice', () => {
    const late = t('late', wait(true))
    const soon = t('soon', wait(false))
    expect(heads(folderSections(folder('sent'), [t('a'), soon], [late, soon], 40))).toEqual([['Waiting for an answer', 2, 'soon,late'], ['Sent', 38, 'a']])
    expect(heads(folderSections(folder('sent'), [t('a')], [], 1))).toEqual([['Sent', 1, 'a']])
  })
  it('Archive: what the morning archived is a group of its own, cut at three', () => {
    const done = ['1', '2', '3', '4'].map((id) => t(id, { folder: 'archive', tidied: 'b' }))
    const [first, rest] = folderSections(folder('archive'), [...done, t('mine', { folder: 'archive' })], done, 5)
    expect([first.label, first.cap, first.count]).toEqual(['Archived for you', 3, 4])
    expect([rest.label, rest.count]).toEqual(['Earlier', 1])
  })
  it('an empty folder has no heading, and a number not known is not said', () => {
    expect(folderSections(folder('drafts'), [], [], 0)).toEqual([])
    expect(folderSections({ kind: 'search', id: 'x', name: 'x' }, [t('a')], [], null)[0].count).toBeNull()
  })
})

it('an email that was moved leaves the list it no longer belongs in', () => {
  expect(standsIn(folder('trash'), { folder: 'inbox' })).toBe(false)
  expect(standsIn(folder('starred'), { folder: 'inbox', is_starred: false })).toBe(false)
  expect(standsIn({ kind: 'search', id: 'x', name: 'x', within: 'all' }, { folder: 'archive' })).toBe(true)
  expect(standsIn({ kind: 'tag', id: 'x', name: 'x' }, { folder: 'spam' })).toBe(false)
})

it('a search looks everywhere but Spam and Trash, except from one of those', () => {
  expect([searchedFolder('sent'), searchedFolder('spam')]).toEqual(['all', 'spam'])
  expect(folderSays({ kind: 'search', id: 'x', name: 'x', within: 'spam' })).toContain('Spam')
})

describe('who an email the person wrote is to', () => {
  it('the first other person, by name where Contacts has one; others’ emails are left alone', async () => {
    vi.resetModules()
    vi.doMock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
    vi.doMock('../lane-store', () => ({ contactNames: async () => new Map([['zoe@hart.example', 'Zoe Hart']]) }))
    const { withRecipients } = await import('../recipients')
    const rows = [
      { from_email: 'Me@fernhill.example', participant_emails: ['me@fernhill.example', 'Zoe@hart.example'] },
      { from_email: 'owen@x.example', participant_emails: ['owen@x.example', 'me@fernhill.example'] },
      { from_email: null, participant_emails: null },
    ]
    const out = await withRecipients({} as never, { userId: 'u', workspaceId: 'w' }, rows, async () => new Set(['me@fernhill.example']))
    expect(out.map((r) => (r as { to?: unknown }).to)).toEqual([{ name: 'Zoe Hart', email: 'Zoe@hart.example' }, undefined, undefined])
  })
})

it('an email whose tag was taken off leaves that tag’s list', () => {
  const tag = { kind: 'tag', id: 'l1', name: 'VIP' } as const
  expect(standsIn(tag, { folder: 'inbox', labels: [{ id: 'l1' }] })).toBe(true)
  expect(standsIn(tag, { folder: 'inbox', labels: [] })).toBe(false)
})

// @vitest-environment jsdom
/**
 * Picking a sequence for people from Contacts or a prospect list. What matters
 * most is what it says: who is left out and why, and that nothing is sent yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({
  createSequence: vi.fn(),
  enrollContacts: vi.fn(),
  fetchSequences: vi.fn(),
  openTarget: vi.fn(),
  success: vi.fn(),
  failed: vi.fn(),
}))
vi.mock('@/app/account/(dashboard)/sequences/api', () => ({ createSequence: h.createSequence, enrollContacts: h.enrollContacts, fetchSequences: h.fetchSequences }))
vi.mock('@/lib/chat-cards/open-card', () => ({ openTarget: h.openTarget }))
vi.mock('@/lib/toast', () => ({ toast: { success: h.success, error: h.failed } }))

import { DEFAULT_SEND_WINDOW } from '@/lib/sequences/schedule'
import { AddToSequenceDialog } from '../add-to-sequence-dialog'

const seq = (id: string, name: string, status = 'draft', total = 0) => ({ id, name, status, enrollment_counts: { total, active: 0, replied: 0 } })
const enrolled = (n: number, skipped: string[] = []) => ({
  enrolled: Array.from({ length: n }, (_, i) => ({ id: `e${i}` })),
  skipped: skipped.map((reason, i) => ({ contact_id: `s${i}`, reason })),
})

let container: HTMLDivElement
let root: Root
const onEnrolled = vi.fn()
const onOpenChange = vi.fn()

beforeEach(() => {
  // cmdk measures its list and scrolls to the chosen row; jsdom has neither.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  for (const fn of [...Object.values(h), onEnrolled, onOpenChange]) fn.mockReset()
  h.fetchSequences.mockResolvedValue([])
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function show(over: Partial<Parameters<typeof AddToSequenceDialog>[0]> = {}) {
  await act(async () => root.render(<AddToSequenceDialog contactIds={['c1', 'c2', 'c3']} open onOpenChange={onOpenChange} onEnrolled={onEnrolled} {...over} />))
  await act(async () => {})
}
const dialog = () => document.querySelector('[role="dialog"]')!
const said = () => dialog().textContent!.replace(/\s+/g, ' ')
const rows = () => Array.from(dialog().querySelectorAll<HTMLElement>('[cmdk-item]'))
async function pick(name: string) {
  const row = rows().find((r) => r.textContent!.startsWith(name))
  if (!row) throw new Error(`no row ${name}`)
  await act(async () => row.click())
  await act(async () => {})
}

describe('the rows', () => {
  it('are the sequences people can go into, with how far along each is', async () => {
    h.fetchSequences.mockResolvedValue([seq('s1', 'Spring rugs', 'active', 12), seq('s2', 'Hotels first', 'draft', 1), seq('s3', 'Empty one'), seq('s4', 'On hold', 'paused', 4), seq('s5', 'Old', 'archived', 9)])
    await show()
    expect(rows().map((r) => r.textContent)).toEqual(['Spring rugsActive, 12 people', 'Hotels firstDraft, 1 person', 'Empty oneDraft', 'New sequence'])
  })

  it('has a search field only when there are many', async () => {
    h.fetchSequences.mockResolvedValue(Array.from({ length: 6 }, (_, i) => seq(`s${i}`, `Sequence ${i}`)))
    await show()
    expect(dialog().querySelector('input')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    h.fetchSequences.mockResolvedValue(Array.from({ length: 7 }, (_, i) => seq(`s${i}`, `Sequence ${i}`)))
    await show()
    expect(dialog().querySelector('input')).toBeTruthy()
  })

  it('still offers a new one when they can’t be loaded', async () => {
    h.fetchSequences.mockRejectedValue(new Error('down'))
    await show()
    expect(rows().map((r) => r.textContent)).toEqual(['New sequence'])
  })
})

describe('what it says', () => {
  it('counts the people, and says nothing is sent yet', async () => {
    await show()
    expect(said()).toContain('Add 3 people to a sequence')
    expect(said()).toContain('Nothing is sent until you start the sequence.')
    // From Contacts nobody was saved or left out on the way.
    expect(said()).not.toContain('Contacts')
    expect(said()).not.toContain('left them out')
  })

  it.each<[string[], string[], string]>([
    [['c1', 'c2'], [], 'They’re all saved to your Contacts. Nothing is sent'],
    [['c1'], ['Mara Quill'], 'They’re saved to your Contacts. Mara Quill has no email, so I left them out. Nothing is sent'],
    [['c1', 'c2'], ['Mara Quill', 'Theo Lind'], '2 people have no email, so I left them out.'],
  ])('from a prospect list: %j with %j left out', async (contactIds, leftOut, says) => {
    await show({ contactIds, leftOut })
    expect(said()).toContain(says)
    expect(said()).toContain(contactIds.length === 1 ? 'Add 1 person to a sequence' : 'Add 2 people to a sequence')
  })
})

describe('an existing sequence', () => {
  it('takes them, says who was skipped, and closes', async () => {
    h.fetchSequences.mockResolvedValue([seq('s1', 'Hotels first')])
    h.enrollContacts.mockResolvedValue(enrolled(2, ['no_email']))
    await show()
    await pick('Hotels first')
    expect(h.enrollContacts).toHaveBeenCalledWith('s1', ['c1', 'c2', 'c3'])
    expect(h.success.mock.calls[0][0]).toMatch(/^Hotels first: 2 enrolled, 1 skipped/)
    expect(onEnrolled).toHaveBeenCalledWith({ sequenceId: 's1', sequenceName: 'Hotels first', enrolledCount: 2, skippedCount: 1 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(h.createSequence).not.toHaveBeenCalled()
  })

  it('says they are only staged in one that is already running', async () => {
    h.fetchSequences.mockResolvedValue([seq('s1', 'Spring rugs', 'active', 2)])
    h.enrollContacts.mockResolvedValue(enrolled(3))
    await show()
    await pick('Spring rugs')
    expect(h.success.mock.calls[0][0]).toContain('3 staged')
  })

  it('stays open when it didn’t work', async () => {
    h.fetchSequences.mockResolvedValue([seq('s1', 'Hotels first')])
    h.enrollContacts.mockRejectedValue(new Error('That sequence is archived'))
    await show()
    await pick('Hotels first')
    expect(h.failed).toHaveBeenCalledWith('That sequence is archived')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onEnrolled).not.toHaveBeenCalled()
  })
})

describe('New sequence', () => {
  beforeEach(() => {
    h.createSequence.mockResolvedValue({ id: 'new-1', name: 'New sequence', status: 'draft' })
    h.enrollContacts.mockResolvedValue(enrolled(3))
  })

  it('makes a draft with one mail, puts them in it and opens it', async () => {
    await show()
    await pick('New sequence')
    expect(h.createSequence).toHaveBeenCalledTimes(1)
    const made = h.createSequence.mock.calls[0][0]
    expect(made).toMatchObject({ name: 'New sequence', send_window: DEFAULT_SEND_WINDOW, delay_unit: 'business' })
    expect(made.timezone).toBeTruthy()
    expect(made.steps).toHaveLength(1)
    expect(made.steps[0]).toMatchObject({ subject: null, delay_days: 0 })
    expect(h.enrollContacts).toHaveBeenCalledWith('new-1', ['c1', 'c2', 'c3'])
    expect(onEnrolled).toHaveBeenCalledWith({ sequenceId: 'new-1', sequenceName: 'New sequence', enrolledCount: 3, skippedCount: 0 })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(h.openTarget).toHaveBeenCalledWith({ type: 'sequence', id: 'new-1', title: 'New sequence' }, { from: 'prospecting' })
  })

  it('makes one, not two, for a double press', async () => {
    let made: (v: unknown) => void = () => {}
    h.createSequence.mockReturnValue(new Promise((resolve) => (made = resolve)))
    await show()
    await pick('New sequence')
    await pick('New sequence')
    await act(async () => made({ id: 'new-1', name: 'New sequence' }))
    expect(h.createSequence).toHaveBeenCalledTimes(1)
  })

  it('opens nothing when it couldn’t be made', async () => {
    h.createSequence.mockRejectedValue(new Error('No room'))
    await show()
    await pick('New sequence')
    expect(h.failed).toHaveBeenCalledWith('No room')
    expect(h.enrollContacts).not.toHaveBeenCalled()
    expect(h.openTarget).not.toHaveBeenCalled()
  })

  /** Otherwise every try leaves another empty "New sequence" behind. */
  it('uses the draft it already made when putting them in failed the first time', async () => {
    h.enrollContacts.mockRejectedValueOnce(new Error('down'))
    await show()
    await pick('New sequence')
    expect(h.failed).toHaveBeenCalledTimes(1)
    await pick('New sequence')
    expect(onEnrolled).toHaveBeenCalledTimes(1)
    expect(h.createSequence).toHaveBeenCalledTimes(1)
  })
})

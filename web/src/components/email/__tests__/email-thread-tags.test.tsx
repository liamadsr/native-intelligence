// @vitest-environment jsdom
/**
 * The row under a thread's subject: the automatic labels (marked as such), the
 * person's own tags with "+ Add tags", and the people on the thread. People
 * and addresses are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'
import { automaticLabel, EmailThreadTags, PEOPLE_SHOWN, threadPeople } from '../email-thread-tags'
import type { ThreadIncoming } from '@/lib/email/important'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sam = { name: 'Sam Rivera', email: 'sam@example.com' }
const priya = { name: 'Priya Natarajan', email: 'priya@example.org' }
const dana = { name: null, email: 'Dana@Example.org' }
const own = new Set(['sam@example.com'])

const bank = { email: 'alerts@harborline.example', name: 'Harborline Bank' }
const alert: ThreadIncoming = { reason: 'security', kind: 'account_or_security', sender: bank, rule: null }

describe('automaticLabel', () => {
  it('"To respond" wins, then why it is important, then the category', () => {
    expect(automaticLabel({ needs_reply: true, auto_classified: 'notification' }, alert)?.label).toBe('To respond')
    expect(automaticLabel({ needs_reply: false, auto_classified: 'notification' }, alert)?.label).toBe('Security alert')
    expect(automaticLabel({ needs_reply: false, auto_classified: 'transactional' }, { ...alert, reason: null })?.label).toBe('Receipt')
  })

  it('names a category it has no word for after itself, and shows nothing for none', () => {
    expect(automaticLabel({ auto_classified: 'calendar_change' })?.label).toBe('Calendar change')
    expect(automaticLabel({ needs_reply: null, auto_classified: null })).toBeNull()
    expect(automaticLabel({ auto_classified: '' })).toBeNull()
  })
})

describe('threadPeople', () => {
  it('lists everyone once, senders first, the person as "Me"', () => {
    const people = threadPeople(
      [
        { from: priya, to: [sam], cc: [dana] },
        { from: sam, to: [priya], cc: [] },
        { from: { name: null, email: 'priya@example.org' }, to: [sam], cc: [{ name: 'Dana Whitfield', email: 'dana@example.org' }] },
      ],
      own,
    )
    expect(people.map((p) => [p.email, p.label, p.me])).toEqual([
      ['priya@example.org', 'Priya', false],
      ['sam@example.com', 'Me', true],
      // The name a later message carried replaces the bare address.
      ['dana@example.org', 'Dana', false],
    ])
  })

  it('falls back to the mailbox name for an address with no name', () => {
    expect(threadPeople([{ from: { name: null, email: 'ops@example.net' }, to: [], cc: [] }], own)[0].label).toBe('ops')
  })
})

describe('EmailThreadTags', () => {
  let container: HTMLDivElement
  let root: Root
  const onRemoveLabel = vi.fn()

  beforeEach(() => {
    onRemoveLabel.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const crowd = Array.from({ length: 8 }, (_, i) => ({ name: `Guest ${i + 1}`, email: `guest${i + 1}@example.org` }))
  const render = (labels: Array<{ id: string; name: string; color: string }>, to = [sam]) =>
    act(() =>
      root.render(
        h(EmailThreadTags, {
          metadata: { needs_reply: true, auto_classified: 'personal' },
          labels,
          onRemoveLabel,
          picker: h('div', { 'data-picker': '' }, 'picker'),
          messages: [{ from: priya, to, cc: [] }],
          ownAddresses: own,
        }),
      ),
    )

  it('shows the automatic label, marked as automatic, and "Add tags" when the thread has none', () => {
    render([])
    const auto = [...container.querySelectorAll('[data-auto-label]')]
    expect(auto.map((el) => el.textContent)).toEqual(['To respond'])
    expect(auto.every((el) => el.getAttribute('title') === 'Added automatically')).toBe(true)
    // Plain: no menu on an email that needs a reply.
    expect(auto.some((el) => el.querySelector('button'))).toBe(false)
    expect(container.querySelector('[data-add-tags]')!.textContent).toBe('Add tags')
  })

  it('shows the person’s tags, removes one on its ×, and shrinks "Add tags" to a +', () => {
    render([{ id: 'l1', name: 'Lease', color: '#5c8aee' }])
    expect(container.querySelector('[data-thread-label="l1"]')!.textContent).toBe('Lease')
    expect(container.querySelector('[data-add-tags]')!.textContent).toBe('')
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Remove Lease"]')!.click())
    expect(onRemoveLabel).toHaveBeenCalledWith('l1')
  })

  const renderIncoming = (incoming: ThreadIncoming | null, over: { needs_reply?: boolean; auto_classified?: string } = {}) => {
    const onIncoming = vi.fn()
    act(() =>
      root.render(
        h(EmailThreadTags, {
          metadata: { needs_reply: false, auto_classified: 'notification', ...over }, incoming, onIncoming, labels: [], onRemoveLabel, picker: null,
          messages: [{ from: bank, to: [sam], cc: [] }], ownAddresses: own,
        }),
      ),
    )
    return onIncoming
  }
  const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))

  it('says why it is in Incoming, by keyboard too, and takes it out or never shows its kind', () => {
    const onIncoming = renderIncoming(alert)
    const label = container.querySelector('[data-incoming-label]')!
    expect(label.textContent).toBe('Security alert')
    act(() => (label as HTMLElement).focus())
    key(label, 'Enter')
    const menu = document.querySelector('[data-incoming-menu]')!
    expect(menu.getAttribute('aria-label')).toBe('Why it’s in Incoming')
    expect(menu.textContent).toContain('Not important?')
    const lines = [...menu.querySelectorAll('[role="menuitem"]')]
    expect(lines.map((l) => l.textContent)).toEqual(['Take this one out of Incoming', 'Never show security alerts from Harborline Bank'])
    key(lines[1], 'Enter')
    expect(onIncoming).toHaveBeenCalledWith('never')
  })

  it('on mail that isn’t in Incoming, offers it; plain on one that can’t be there', () => {
    renderIncoming({ ...alert, reason: null, kind: 'delivery' })
    const label = container.querySelector('[data-incoming-label]')!
    expect(label.textContent).toBe('Notification')
    key(label, 'Enter')
    expect([...document.querySelectorAll('[data-incoming-action]')].map((l) => l.getAttribute('data-incoming-action'))).toEqual(['show', 'always'])
    renderIncoming(null)
    expect(container.querySelector('[data-incoming-label]')).toBeNull()
    expect(container.querySelector('[data-auto-label]')!.textContent).toBe('Notification')
    renderIncoming(alert, { needs_reply: true })
    expect(container.querySelector('[data-incoming-label]')).toBeNull()
  })

  it('opens the label picker from "Add tags"', () => {
    render([])
    expect(document.querySelector('[data-picker]')).toBeNull()
    act(() => container.querySelector<HTMLButtonElement>('[data-add-tags]')!.click())
    expect(document.querySelector('[data-picker]')).not.toBeNull()
  })

  it('shows the first people as chips and the rest behind "+N more"', () => {
    render([], [sam, ...crowd])
    const chips = () => [...container.querySelectorAll('[data-thread-person]')].map((el) => el.textContent)
    expect(chips()).toEqual(['PPriya', 'MMe', 'GGuest', 'GGuest', 'GGuest'])
    expect(chips().length).toBe(PEOPLE_SHOWN)
    const more = container.querySelector<HTMLButtonElement>('[data-more-people]')!
    expect(more.textContent).toBe('+5 more')
    act(() => more.click())
    expect(chips().length).toBe(10)
    expect(more.textContent).toBe('Show fewer')
  })
})

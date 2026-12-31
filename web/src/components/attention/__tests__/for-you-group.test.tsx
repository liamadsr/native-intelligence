// @vitest-environment jsdom
/**
 * For you on top of Incoming (../for-you-group.tsx, ../for-you-row.tsx): three
 * rows, then "Show all"; a verb's button does what the card's does without
 * opening anything, filled only when it acts; a press on the row opens the
 * focus view; J / K go through the rows and on into the list, and no key of
 * the list's fires from here. Fixtures are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture: vi.fn() }) }))
vi.mock('@/hooks/use-open-teammate', () => ({ useOpenWorkItem: () => vi.fn() }))
vi.mock('@/hooks/use-open-output', () => ({ useOpenOutput: () => vi.fn() }))
vi.mock('@/app/account/workspace-switcher', () => ({ useWorkspaces: () => ({ workspaces: [], currentId: 'w' }) }))
vi.mock('@/lib/bots/card-pickers', () => ({ useCardPickers: () => () => ({ loaded: true, members: [], aiMembers: [], projects: [] }) }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ForYouGroup } from '../for-you-group'
import { verbActs } from '../column-card-copy'
import type { AgentWorkShared } from '@/components/work/agent-work-provider'
import type { ColumnEntry } from '@/lib/bots/for-you-column'

const at = new Date().toISOString()
const SOURCE = { teammateId: 'writer', name: 'Writer', face: null }
const task = (id: string) =>
  ({ kind: 'card', id, at, source: SOURCE, card: { id, workspace_id: 'w', member_id: 'm', kind: 'work_proposal', title: `Write ${id}`, why: null, payload: { task: 'x', raised_by_ai_member_id: 'writer' }, proposal_id: null, source_flow_run_id: null, status: 'pending', expires_at: null, created_at: at } }) as unknown as ColumnEntry
const start = vi.fn(async () => ({ ok: true, status: 'started' }))
const shared = { work: { rows: [] }, attention: { items: [], start, dismiss: vi.fn(async () => {}) }, counts: new Map() } as unknown as AgentWorkShared

let container: HTMLDivElement
let root: Root
const outer = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})
const render = (ids: string[], props: Record<string, unknown> = {}) =>
  act(async () => root.render(h('div', { onKeyDown: (e: { key: string }) => outer(e.key) }, h(ForYouGroup, { entries: ids.map(task), shared, ...props }))))
const rows = () => [...container.querySelectorAll<HTMLElement>('[data-for-you-row]')]
const more = () => container.querySelector<HTMLButtonElement>('[data-for-you-more]')
const press = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

describe('ForYouGroup', () => {
  it('nothing at all with nothing for you; three rows and their count, then all of them in place', async () => {
    await render([])
    expect(container.querySelector('[data-for-you-group]')).toBeNull()
    await render(['a', 'b', 'c', 'd', 'e'])
    expect(container.querySelector('[data-incoming-heading]')?.textContent).toBe('For you5')
    expect(rows()).toHaveLength(3)
    expect(more()?.textContent).toBe('Show all 5')
    await act(async () => more()!.click())
    expect(rows()).toHaveLength(5)
    expect(more()).toBeNull()
  })

  it('as the filter: every one, with no heading', async () => {
    await render(['a', 'b', 'c', 'd'], { all: true })
    expect(rows()).toHaveLength(4)
    expect(container.querySelector('[data-incoming-heading]')).toBeNull()
  })

  it('the button does the card’s verb and opens nothing; a press on the row opens the focus view', async () => {
    await render(['a'])
    const verb = rows()[0].querySelector<HTMLButtonElement>('[data-compact-verb]')!
    expect([verb.textContent, verb.dataset.compactVerb]).toEqual(['Start', 'acts'])
    await act(async () => verb.click())
    expect(start).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-column-focus]')).toBeNull()
    await act(async () => rows()[0].click())
    expect(document.querySelector('[data-column-focus]')).not.toBeNull()
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('J and K go row to row and on into the list; only the panel’s S and F leave it', async () => {
    const onPast = vi.fn()
    await render(['a', 'b'], { onPast })
    rows()[0].focus()
    await press('j')
    expect(document.activeElement).toBe(rows()[1])
    await press('k')
    expect(document.activeElement).toBe(rows()[0])
    await press('j')
    await press('j')
    expect(onPast).toHaveBeenCalledTimes(1)
    await press('e')
    await press('h')
    expect(outer).not.toHaveBeenCalled()
    await press('s')
    expect(outer).toHaveBeenCalledWith('s')
  })

  it('a row settled with the keys hands them to the one in its place, the last one to the list', async () => {
    const onPast = vi.fn()
    await render(['a', 'b'], { onPast })
    rows()[0].focus()
    await render(['b'], { onPast })
    expect(document.activeElement).toBe(rows()[0])
    expect(rows()[0].dataset.forYouRow).toBe('b')
  })

  it('reading verbs are soft, the rest filled', () => {
    expect(['Open', 'See', 'Review', 'Choose', 'Got it'].map(verbActs)).toEqual([false, false, false, false, false])
    expect(['Start', 'Post', 'Draft', 'Add', 'Apply'].every(verbActs)).toBe(true)
  })
})

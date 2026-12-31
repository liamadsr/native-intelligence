// @vitest-environment jsdom
/**
 * The banner over a list, state by state: what it says, and the one thing to
 * do next with its price. The words themselves are pinned with `press-view`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { ListSearchBanner } from '../list-search-banner'
import { GhostRows, ListBanner } from '../press-banner'
import type { ListSearch } from '../use-list-search'
import { press, progress, ready, run } from './run-fixtures'

type Props = ComponentProps<typeof ListSearchBanner>
const calls = {
  onStop: vi.fn(),
  onSearch: vi.fn(),
  onContinue: vi.fn(),
  onRunAgain: vi.fn(),
  onSequence: vi.fn(),
  onChange: vi.fn(),
  onAnotherKind: vi.fn(),
}
const close = vi.fn()

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const fn of [...Object.values(calls), close]) fn.mockReset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function show(search: Partial<ListSearch>, props: Partial<Props> = {}) {
  const base = {
    press: null, runs: [], next: null, run: null, shown: null, visible: true, live: false,
    never: false, stopping: false, ready: ready(), close,
  }
  act(() =>
    root.render(
      <ListSearchBanner
        search={{ ...base, ...search } as unknown as ListSearch}
        noun={{ one: 'hotel', many: 'hotels' }}
        list={{ companies: 24, scored: 24, people: 12 }}
        at={null}
        lookingFor="Hotels in Red Hook"
        busy={false}
        off={false}
        toContact={5}
        {...calls}
        {...props}
      />,
    ),
  )
}
const showPress = (row: Parameters<typeof press>[0], search: Partial<ListSearch> = {}, props: Partial<Props> = {}) =>
  show({ press: press(row), shown: 'press', live: (row?.status ?? 'live') === 'live', ...search }, props)
const showRun = (row: Parameters<typeof run>[0], search: Partial<ListSearch> = {}, props: Partial<Props> = {}) =>
  show({ run: run(row), shown: 'run', ...search }, props)

const banner = () => container.querySelector<HTMLElement>('[data-list-banner]')
const said = () => banner()?.textContent ?? ''
const buttons = () => Array.from(container.querySelectorAll('button')).map((b) => b.textContent?.trim() || b.getAttribute('aria-label'))
const button = (label: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => (b.textContent?.trim() || b.getAttribute('aria-label')) === label)!
const press_ = (label: string) => act(() => button(label).click())

describe('a list never searched', () => {
  it('says who it would look for and what that costs', () => {
    show({ never: true, visible: false })
    expect(said()).toContain('Not searched yet')
    expect(said()).toContain('Hotels in Red Hook')
    expect(said()).toContain('About $0.75')
    press_('Find clients')
    expect(calls.onSearch).toHaveBeenCalledTimes(1)
  })

  it('asks who to look for when nobody has said', () => {
    show({ never: true }, { lookingFor: '' })
    expect(buttons()).toEqual(['Say who to look for'])
    press_('Say who to look for')
    expect(calls.onChange).toHaveBeenCalledTimes(1)
  })

  it('can’t be pressed when no search can start, or while one starts', () => {
    show({ never: true }, { off: true })
    expect(button('Find clients').disabled).toBe(true)
    show({ never: true }, { busy: true })
    expect(button('Find clients').disabled).toBe(true)
    expect(button('Find clients').getAttribute('aria-busy')).toBe('true')
  })
})

describe('a press under way', () => {
  it('has a name, reads its title out, and shows three steps with the ones done', () => {
    showPress({}, { runs: [run({ status: 'completed' }), run({ kind: 'account_card', progress: progress({ accounts_total: 24, accounts_done: 9 }) })] })
    expect(banner()!.dataset.listBanner).toBe('live')
    expect(banner()!.getAttribute('aria-label')).toBe('Search under way')
    expect(container.querySelector('[role="status"]')!.textContent).toBe('Scoring 24 hotels')
    const steps = Array.from(container.querySelectorAll('li'))
    expect(steps.map((s) => s.textContent)).toEqual(['Find', 'Score', 'People'])
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual([null, 'step', null])
    expect(steps.map((s) => s.querySelector('[aria-label="Done:"]') !== null)).toEqual([true, false, false])
  })

  it('offers Stop and nothing else: it can’t be closed', () => {
    showPress({})
    expect(buttons()).toEqual(['Stop'])
    press_('Stop')
    expect(calls.onStop).toHaveBeenCalledTimes(1)
  })

  it('is stopping from the click on, and for whoever opens the page after it', () => {
    showPress({}, { stopping: true })
    expect(button('Stopping').disabled).toBe(true)
    showPress({ stop_requested_at: '2026-12-30T12:00:00.000Z' })
    expect(button('Stopping').disabled).toBe(true)
    expect(said()).toContain('Everything found is kept.')
  })
})

describe('a press that ended', () => {
  it('says what it found and what it cost, and offers the sequence first', () => {
    showPress({ status: 'done', spent_dollars: 0.61 })
    expect(banner()!.dataset.listBanner).toBe('ended')
    expect(said()).toContain('24 hotels and 12 people to contact')
    expect(said()).toContain('It cost $0.61.')
    expect(container.querySelector('ol')).toBeNull()
    expect(buttons()).toEqual(['Add people to a sequence', 'Keep looking, about $0.75', 'Close'])
    press_('Add people to a sequence')
    press_('Keep looking, about $0.75')
    press_('Close')
    expect(calls.onSequence).toHaveBeenCalledTimes(1)
    expect(calls.onSearch).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('leaves the sequence out when nobody can go in one', () => {
    showPress({ status: 'done' }, {}, { toContact: 0 })
    expect(buttons()).toEqual(['Keep looking, about $0.75', 'Close'])
  })

  it('goes on with what was left, for what that costs', () => {
    showPress({ status: 'stopped' }, { next: { kind: 'score', skip: 0, entryIds: ['a', 'b', 'c'], cost: 0.04 } })
    expect(said()).toContain('You stopped the search')
    press_('Score the other 3, about $0.04')
    expect(calls.onContinue).toHaveBeenCalledTimes(1)
    expect(calls.onSearch).not.toHaveBeenCalled()
  })

  it('searches again when nothing was left over', () => {
    showPress({ status: 'stopped' })
    press_('Keep looking, about $0.75')
    expect(calls.onSearch).toHaveBeenCalledTimes(1)
    expect(calls.onContinue).not.toHaveBeenCalled()
  })

  it('offers another way when there was nothing new', () => {
    showPress({ status: 'nothing_new' })
    expect(buttons()).toEqual(['Change who to look for', 'Try another kind of business', 'Close'])
    press_('Change who to look for')
    press_('Try another kind of business')
    expect(calls.onChange).toHaveBeenCalledTimes(1)
    expect(calls.onAnotherKind).toHaveBeenCalledTimes(1)
  })

  it('has only Close when no press would help', () => {
    showPress({ status: 'month_limit' })
    expect(buttons()).toEqual(['Close'])
  })

  it.each(['done', 'stopped', 'failed'] as const)('starts nothing while searching is off (%s)', (status) => {
    showPress({ status }, {}, { off: true })
    const paid = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.includes('about $'))
    expect(paid.length).toBeGreaterThan(0)
    expect(paid.every((b) => b.disabled)).toBe(true)
    // Closing it never waits for that.
    expect(button('Close').disabled).toBe(false)
  })

  it('names no price on the person’s own plan', () => {
    const own = { ready: ready({ own_plan: true }) }
    showPress({ status: 'done' }, own)
    expect(buttons()).toContain('Keep looking')
    showPress({ status: 'failed' }, { ...own, next: { kind: 'people', skip: 0, entryIds: ['a', 'b'], cost: 0.02 } })
    expect(buttons()).toContain('Find people at the two best')
    show({ never: true, ...own })
    expect(said()).not.toContain('$')
  })
})

describe('a run of its own', () => {
  it('says what it does, where, without steps, and can be stopped', () => {
    showRun({ kind: 'people' }, { live: true }, { at: 'Harbor House' })
    expect(said()).toContain('Finding who to contact at Harbor House')
    expect(container.querySelector('ol')).toBeNull()
    expect(buttons()).toEqual(['Stop'])
    showRun({ kind: 'people', status: 'canceling' }, { live: true })
    expect(button('Stopping').disabled).toBe(true)
  })

  it('offers Try again only where that helps', () => {
    showRun({ status: 'failed' })
    press_('Try again')
    expect(calls.onRunAgain).toHaveBeenCalledTimes(1)
    showRun({ status: 'completed' })
    expect(said()).toContain('12 hotels')
    expect(said()).toContain('It cost $0.42.')
    expect(buttons()).toEqual(['Close'])
    showRun({ status: 'failed' }, {}, { off: true })
    expect(button('Try again').disabled).toBe(true)
  })
})

it('is not there when there is nothing to show', () => {
  showPress({ status: 'done' }, { visible: false })
  expect(container.innerHTML).toBe('')
})

describe('the parts', () => {
  it('a banner says whether it is a result, and closes only when it can', () => {
    act(() => root.render(<ListBanner title="Saved 2 hotels" />))
    expect(banner()!.getAttribute('aria-label')).toBe('Result')
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('li')).toBeNull()
  })

  it('rows on their way are drawn, not read out', () => {
    act(() => root.render(<GhostRows count={3} />))
    const ghosts = container.querySelector('[data-ghost-rows]')!
    expect(ghosts.children).toHaveLength(3)
    expect(ghosts.getAttribute('aria-hidden')).toBe('true')
    expect(ghosts.textContent).toBe('')
  })
})

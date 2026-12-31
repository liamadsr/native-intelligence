// @vitest-environment jsdom
/**
 * The prospecting tools render as a SEARCH CARD in the transcript: the list, one
 * line on how far it is, and Stop.
 *
 *  1. THE LINE IS THE RESULT, in the unit the run produced: businesses for a
 *     search, businesses scored for a scoring run, people for a people run. A
 *     result with a `press_id` is followed live, so the card is right however
 *     long ago the turn ended; one without says what its tool result said.
 *
 *  2. A LIVE SEARCH CAN BE STOPPED FROM CHAT, and only a live one: Stop on a
 *     finished search is a button that can only fail.
 *
 *  3. AN UNREADABLE SHAPE FALLS BACK, IT DOES NOT VANISH. These outputs are
 *     replayed from persisted history written by older builds. A card that
 *     rendered null for a shape it could not parse would DELETE the tool call
 *     from the transcript — strictly worse than the generic chip it replaced.
 *     So the dispatch asks `canRenderProspectingRunCard` first, and the chip is
 *     the answer whenever it says no.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'
import type { UIMessage } from '@ai-sdk/react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const navigate = vi.fn()
const cancelRun = vi.fn()
const fetchPress = vi.fn()
const stopPress = vi.fn()

// The cards a click asks for (P5: the list chip opens the Prospecting card).
window.addEventListener('ni:open-card', (e) => navigate((e as CustomEvent).detail))

vi.mock('../../../workspace-switcher', () => ({
  useWorkspaceEdition: () => 'full',
}))

vi.mock('@/lib/clipboard', () => ({ copyTextToClipboard: vi.fn() }))

// Mocked at the API module, so the tests assert the same calls the page makes.
vi.mock('../../prospecting/api', () => ({
  cancelRun: (...args: unknown[]) => cancelRun(...args),
  fetchPress: (...args: unknown[]) => fetchPress(...args),
  stopPress: (...args: unknown[]) => stopPress(...args),
  errorMessage: (_err: unknown, fallback: string) => fallback,
}))

import { ChatMessage } from '../chat-message'
import { canRenderProspectingRunCard, SCOUT_RUN_CARD_TOOLS } from '../prospecting-run-card'

/** A progress blob with every counter the rail reads, overridable per test. */
function progress(over: Record<string, unknown> = {}) {
  return {
    stage: 'done',
    round: 1,
    max_rounds: 2,
    angle_index: 0,
    found: 0,
    suppressed: 0,
    new: 0,
    invalid: 0,
    accounts_done: 0,
    accounts_total: 0,
    people_found: 0,
    people_target: 0,
    spent_dollars: 0,
    exa_calls: 0,
    updated_at: '2026-09-05T00:00:00Z',
    ...over,
  }
}

/** The FLAT run summary `createProspectingTools` returns. */
function runOutput(over: Record<string, unknown> = {}) {
  return {
    success: true,
    run_id: 'run-1',
    list_id: 'list-1',
    list_name: 'Series B fintech',
    kind: 'discover',
    status: 'completed',
    stage: 'done',
    round: 1,
    budget_dollars: 2,
    spent_dollars: 0.42,
    exa_calls: 14,
    progress: progress(),
    counts: {},
    error: null,
    is_live: false,
    url: 'https://nativeintelligence.dev/account?prospect_list=list-1',
    ...over,
  }
}

function message(toolName: string, output: unknown): UIMessage {
  return {
    id: 'm1',
    role: 'assistant',
    parts: [
      {
        type: `tool-${toolName}`,
        toolCallId: 'call-1',
        state: 'output-available',
        input: {},
        output,
      },
    ],
  } as unknown as UIMessage
}

function errorMessagePart(toolName: string): UIMessage {
  return {
    id: 'm1',
    role: 'assistant',
    parts: [
      {
        type: `tool-${toolName}`,
        toolCallId: 'call-1',
        state: 'output-error',
        input: {},
        errorText: 'Exa timed out',
      },
    ],
  } as unknown as UIMessage
}

describe('canRenderProspectingRunCard', () => {
  it('accepts a flat run summary and a two-leg find_prospects result', () => {
    expect(canRenderProspectingRunCard(runOutput())).toBe(true)
    expect(
      canRenderProspectingRunCard({
        success: true,
        phase: 'people_started',
        list_id: 'list-1',
        cards: { skipped_already_researched: 0, run: runOutput({ kind: 'account_card' }) },
        people: { run: runOutput({ run_id: 'run-2', kind: 'people' }) },
      }),
    ).toBe(true)
  })

  it('accepts a press, which carries no run of its own', () => {
    expect(canRenderProspectingRunCard({ success: true, press_id: 'press-1', list_id: 'list-1' })).toBe(true)
  })

  it('refuses anything without a run to describe', () => {
    // No run_id → no rail to draw and no run to stop. The generic chip is the
    // honest fallback, and saying so here is what keeps the tool call visible.
    expect(canRenderProspectingRunCard({ success: true, list_id: 'list-1' })).toBe(false)
    expect(canRenderProspectingRunCard(null)).toBe(false)
    expect(canRenderProspectingRunCard('run started')).toBe(false)
    expect(canRenderProspectingRunCard({ cards: {}, people: {} })).toBe(false)
  })

  it('covers every tool the dispatch routes to the card', () => {
    // The set and the reader have to agree: a tool in the set whose output the
    // reader cannot parse silently loses its chip AND its card.
    expect([...SCOUT_RUN_CARD_TOOLS].sort()).toEqual([
      'cancel_prospecting_run',
      'find_prospect_people',
      'find_prospects',
      'research_prospect_companies',
      'run_prospect_discovery',
      'wait_for_prospecting_run',
    ])
  })
})

describe('ProspectingRunCard in the transcript', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    navigate.mockClear()
    cancelRun.mockReset()
    cancelRun.mockResolvedValue({ id: 'run-1', status: 'canceling' })
    fetchPress.mockReset()
    stopPress.mockReset()
    stopPress.mockResolvedValue(undefined)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function render(toolName: string, output: unknown) {
    act(() => {
      root.render(
        h(ChatMessage, {
          message: message(toolName, output),
          userAvatarUrl: null,
          userInitials: 'LA',
        }),
      )
    })
  }

  const text = () => container.textContent ?? ''
  const buttons = () => Array.from(container.querySelectorAll('button'))
  const button = (label: string) => buttons().find((b) => b.textContent?.includes(label))

  const card = () => container.querySelector('[data-search-card]')
  const line = () => container.querySelector('[data-search-card] [role="status"]')?.textContent

  it('a finished search says what it found, under the name of its list', () => {
    render(
      'run_prospect_discovery',
      runOutput({
        progress: progress({ found: 24, new: 12, suppressed: 12, spent_dollars: 0.42 }),
        counts: { this_list: 6, crm: 4, dismissed_global: 2 },
      }),
    )

    expect(card()!.getAttribute('data-search-card')).toBe('ended')
    // What was new, not everything it looked at.
    expect(line()).toBe('12 businesses')
    expect(text()).not.toContain('24')
    expect(text()).not.toMatch(/\d+%/)
    expect(button('Series B fintech')).toBeTruthy()
  })

  it('counts in the word the list is named for', () => {
    render('run_prospect_discovery', runOutput({ list_name: 'Hotels in New York City', progress: progress({ new: 1 }) }))
    expect(line()).toBe('1 hotel')
  })

  it('the list chip navigates only on the user’s click', () => {
    render('run_prospect_discovery', runOutput())
    // Rendering a tool result must never move the user.
    expect(navigate).not.toHaveBeenCalled()

    act(() => {
      button('Series B fintech')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate.mock.calls[0][0]).toMatchObject({
      spec: { kind: 'prospecting', target: { type: 'prospect_list', id: 'list-1', label: 'Series B fintech' } },
    })
  })

  it('a wait that timed out says the run is STILL GOING, not that it finished', () => {
    render(
      'wait_for_prospecting_run',
      runOutput({
        status: 'running',
        is_live: true,
        still_running: true,
        progress: progress({ stage: 'discover', found: 9, new: 5 }),
      }),
    )
    expect(card()!.getAttribute('data-search-card')).toBe('live')
    expect(line()).toBe('Looking for businesses')
    // And it must NOT print a finished count over a run that is mid-flight.
    expect(text()).not.toContain('5 businesses')
  })

  it('budget_exhausted reads as an outcome, never as a failure', () => {
    render(
      'run_prospect_discovery',
      runOutput({ status: 'budget_exhausted', progress: progress({ found: 14, new: 9, spent_dollars: 2 }) }),
    )
    expect(line()).toBe('I stopped at $2, the most this search could spend')
    expect(card()!.querySelector('[data-agent-orb="failed"]')).toBeNull()
    expect(button('Stop')).toBeFalsy()
  })

  it('a people run reports PEOPLE, not businesses', () => {
    render(
      'find_prospect_people',
      runOutput({ kind: 'people', progress: progress({ people_found: 3, people_target: 5, accounts_done: 4 }) }),
    )
    expect(line()).toBe('3 people to contact')
    expect(text()).not.toContain('businesses')
  })

  it('a failed run says so in plain words, and its list still opens', () => {
    render(
      'research_prospect_companies',
      runOutput({ kind: 'account_card', status: 'failed', error: 'Exa returned 502' }),
    )
    expect(line()).toBe('The search broke off halfway')
    expect(card()!.querySelector('[data-agent-orb="failed"]')).toBeTruthy()
    // `extractEntityLinks` drops the link for any payload carrying an `error`
    // string. The card reads the run's own `list_id`, so a failed run is not a
    // dead end.
    expect(button('Series B fintech')).toBeTruthy()
  })

  it('find_prospects renders BOTH legs, each in its own unit', () => {
    render('find_prospects', {
      success: true,
      phase: 'people_started',
      list_id: 'list-1',
      list_name: 'Series B fintech',
      cards: {
        skipped_already_researched: 3,
        run: runOutput({ kind: 'account_card', progress: progress({ accounts_done: 5, accounts_total: 5 }) }),
      },
      people: {
        run: runOutput({
          run_id: 'run-2',
          kind: 'people',
          status: 'running',
          is_live: true,
          progress: progress({ stage: 'people', people_target: 15, accounts_total: 5 }),
        }),
      },
      url: 'https://nativeintelligence.dev/account?prospect_list=list-1',
    })

    const cards = Array.from(container.querySelectorAll('[data-search-card]'))
    expect(cards.map((c) => c.getAttribute('data-search-card'))).toEqual(['ended', 'live'])
    expect(cards[0].textContent).toContain('5 businesses scored')
    expect(cards[1].textContent).toContain('Finding who to contact at 5 businesses')
    // Only the leg still running can be stopped.
    expect(buttons().filter((b) => b.textContent === 'Stop')).toHaveLength(1)
  })

  it('an old find_prospects result with no scoring run still shows its people run', () => {
    render('find_prospects', {
      success: true,
      phase: 'people_started',
      list_id: 'list-1',
      list_name: 'Series B fintech',
      cards: { skipped_already_researched: 8, run: null },
      people: { run: runOutput({ run_id: 'run-2', kind: 'people', progress: progress({ people_found: 2 }) }) },
    })
    expect(container.querySelectorAll('[data-search-card]')).toHaveLength(1)
    expect(line()).toBe('2 people to contact')
  })

  it('reads an old result with no counts, numbers as strings and no is_live', () => {
    render('run_prospect_discovery', { run_id: 'run-1', list_id: 'list-1', status: 'budget_exhausted', budget_dollars: '2.000000', spent_dollars: '1.98' })
    expect(card()!.getAttribute('data-search-card')).toBe('ended')
    expect(line()).toBe('I stopped at $2, the most this search could spend')
    expect(button('Prospect list')).toBeTruthy()

    render('run_prospect_discovery', { run_id: 'run-1', list_id: 'list-1', status: 'queued' })
    expect(card()!.getAttribute('data-search-card')).toBe('live')
  })

  it('a live run offers Stop, and Stop cancels THAT run', async () => {
    render(
      'wait_for_prospecting_run',
      runOutput({ status: 'running', is_live: true, progress: progress({ stage: 'discover' }) }),
    )

    const stop = button('Stop')
    expect(stop).toBeTruthy()

    await act(async () => {
      stop!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(cancelRun).toHaveBeenCalledTimes(1)
    expect(cancelRun).toHaveBeenCalledWith('run-1')
    // A second stop of a run already stopping can only fail.
    expect(button('Stopping')!.disabled).toBe(true)
  })

  it('a finished run offers no Stop', () => {
    render('run_prospect_discovery', runOutput({ status: 'completed', is_live: false }))
    expect(button('Stop')).toBeFalsy()
    expect(cancelRun).not.toHaveBeenCalled()
  })

  it('a cancel failure is reported inline and does not throw the transcript away', async () => {
    cancelRun.mockRejectedValue(new Error('nope'))
    render('wait_for_prospecting_run', runOutput({ status: 'running', is_live: true }))

    await act(async () => {
      button('Stop')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(container.querySelector('[role="alert"]')!.textContent).toBe('That didn’t stop. Try again.')
    // And it can be tried again.
    expect(button('Stop')!.disabled).toBe(false)
  })

  describe('with a press_id', () => {
    const PRESS_OUTPUT = { success: true, press_id: 'press-1', list_id: 'list-1', list_name: 'Hotels in New York City' }

    function press(over: Record<string, unknown> = {}) {
      return {
        id: 'press-1',
        list_id: 'list-1',
        status: 'live',
        error: null,
        summary: {},
        spent_dollars: 0.1,
        find_people: true,
        stop_requested_at: null,
        ...over,
      }
    }
    const step = (kind: string, over: Record<string, unknown> = {}) => ({
      id: `run-${kind}`,
      kind,
      status: 'running',
      progress: progress(over),
      counts: {},
      spent_dollars: 0.1,
      exa_calls: 1,
    })
    const answer = (p: unknown, runs: unknown[] = []) => ({ press: p, runs, next: null })
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    async function open(output: unknown = PRESS_OUTPUT) {
      render('run_prospect_discovery', output)
      await wait(0)
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('follows the search from step to step, and stops asking once it ends', async () => {
      fetchPress
        .mockResolvedValueOnce(answer(press(), [step('discover')]))
        .mockResolvedValueOnce(answer(press(), [step('discover', { new: 7 })]))
        .mockResolvedValueOnce(answer(press(), [step('discover', { new: 24 }), step('account_card', { accounts_total: 24 })]))
        .mockResolvedValue(answer(press({ status: 'done', summary: { found: 24, people: 12 } })))
      await open()
      expect(fetchPress).toHaveBeenCalledWith({ id: 'press-1' })
      expect(line()).toBe('Looking for hotels')

      await wait(3000)
      expect(line()).toBe('7 found so far')
      await wait(3000)
      expect(line()).toBe('Scoring 24 hotels')
      expect(card()!.getAttribute('data-search-card')).toBe('live')

      await wait(3000)
      expect(line()).toBe('24 hotels and 12 people to contact')
      expect(card()!.getAttribute('data-search-card')).toBe('ended')
      expect(button('Stop')).toBeFalsy()

      await wait(30_000)
      expect(fetchPress).toHaveBeenCalledTimes(4)
    })

    it('says how it ended however long ago, whatever the tool result said', async () => {
      fetchPress.mockResolvedValue(answer(press({ status: 'failed' })))
      await open({ ...PRESS_OUTPUT, run_id: 'run-1', status: 'running', is_live: true })
      expect(container.querySelectorAll('[data-search-card]')).toHaveLength(1)
      expect(line()).toBe('The search broke off halfway')
      expect(card()!.querySelector('[data-agent-orb="failed"]')).toBeTruthy()
    })

    it('Stop stops the press, not one of its runs', async () => {
      fetchPress.mockResolvedValue(answer(press(), [step('discover')]))
      await open()
      await act(async () => {
        button('Stop')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(stopPress).toHaveBeenCalledTimes(1)
      expect(stopPress).toHaveBeenCalledWith('press-1')
      expect(cancelRun).not.toHaveBeenCalled()
      expect(button('Stopping')!.disabled).toBe(true)
    })

    it('shows a stop asked for somewhere else', async () => {
      fetchPress.mockResolvedValue(answer(press({ stop_requested_at: '2026-12-30T12:00:00Z' }), [step('discover')]))
      await open()
      expect(line()).toBe('Stopping')
      expect(button('Stopping')!.disabled).toBe(true)
    })

    it('says a deleted search is gone, and offers no Stop', async () => {
      fetchPress.mockResolvedValue(answer(null))
      await open()
      expect(line()).toBe('This search isn’t here any more')
      expect(button('Stop')).toBeFalsy()
      await wait(30_000)
      expect(fetchPress).toHaveBeenCalledTimes(1)
    })

    it('does not link to a list the search took with it', async () => {
      fetchPress.mockResolvedValue(answer(press({ status: 'no_credits', list_id: null })))
      await open()
      expect(text()).toContain('Hotels in New York City')
      expect(button('Hotels in New York City')).toBeFalsy()
    })

    it('rides out a failed read', async () => {
      fetchPress.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer(press(), [step('discover', { new: 3 })]))
      await open()
      expect(line()).toBe('Looking')
      await wait(3000)
      expect(line()).toBe('3 found so far')
    })

    it('gives up on a search it can never read after five tries', async () => {
      fetchPress.mockRejectedValue(new Error('gone'))
      await open()
      await wait(60_000)
      expect(fetchPress).toHaveBeenCalledTimes(5)
      expect(card()!.getAttribute('data-search-card')).toBe('ended')
      expect(line()).toBe('This search isn’t here any more')
    })

    it('does not go on saying it is live once it has stopped asking', async () => {
      fetchPress.mockResolvedValueOnce(answer(press(), [step('discover', { new: 3 })])).mockRejectedValue(new Error('gone'))
      await open()
      expect(line()).toBe('3 found so far')
      await wait(60_000)
      expect(fetchPress).toHaveBeenCalledTimes(6)
      expect(card()!.getAttribute('data-search-card')).toBe('ended')
    })

    it('stops asking once the card is gone', async () => {
      fetchPress.mockResolvedValue(answer(press(), [step('discover')]))
      await open()
      act(() => root.render(null))
      await wait(30_000)
      expect(fetchPress).toHaveBeenCalledTimes(1)
    })
  })

  it('an unreadable output falls back to the generic Tool chip', () => {
    // The tool call must stay VISIBLE. A card returning null here would delete
    // it from the transcript.
    render('run_prospect_discovery', { success: true, message: 'started', list_id: 'list-1' })
    expect(text()).toContain('Run discovery')
    expect(text()).toContain('Done')
  })

  it('an errored tool call falls back to the chip with its error text', () => {
    act(() => {
      root.render(
        h(ChatMessage, {
          message: errorMessagePart('run_prospect_discovery'),
          userAvatarUrl: null,
          userInitials: 'LA',
        }),
      )
    })
    expect(text()).toContain('Run discovery')
    expect(text()).toContain('Error')
  })
})

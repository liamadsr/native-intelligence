// @vitest-environment jsdom
/**
 * Why a search can't run. Each notice has to name the reason and the one thing
 * that helps, and only the person who runs the server is sent to Exa: for
 * anyone else those links lead to a page they can't sign in to.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const openSettings = vi.hoisted(() => vi.fn())
const overlay = vi.hoisted(() => ({ on: true }))
vi.mock('../../settings-overlay', () => ({ useOptionalSettingsOverlay: () => (overlay.on ? { openSettings } : null) }))

import { buttonIsOff, CantRun, EXA_CREDITS_URL, EXA_KEYS_URL, type CantRunReason } from '../cant-run'
import { button, click, container, mount, pageText, unmount } from './search-dom'
import { ready } from './search-fixtures'

beforeEach(() => {
  openSettings.mockReset()
  overlay.on = true
})
afterEach(unmount)

const links = () => Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))

describe('out of credits', () => {
  it('says nothing was charged and what was typed is kept', async () => {
    await mount(<CantRun reason="no_credits" ready={ready()} />)
    expect(pageText()).toContain('The search didn’t start, and it cost nothing')
    expect(pageText()).toContain('What you typed is still here.')
  })

  it('sends whoever runs the server to Exa’s credits', async () => {
    await mount(<CantRun reason="no_credits" ready={ready({ runs_server: true })} />)
    expect(links()).toEqual([EXA_CREDITS_URL])
    expect(pageText()).not.toContain('Ask whoever runs this server')
  })
})

describe('someone who doesn’t run the server', () => {
  it.each(['no_credits', 'not_set_up', 'key_refused'] as const)('%s: is told who to ask, with no Exa button', async (reason) => {
    // `ready` can still be on its way: unknown is not "runs the server".
    for (const known of [ready(), null]) {
      await mount(<CantRun reason={reason} ready={known} />)
      expect(pageText()).toContain('Ask whoever runs this server.')
      expect(links()).toEqual([])
      expect(button('How to set it up')).toBeUndefined()
      expect(pageText()).not.toContain('EXA_API_KEY')
    }
  })
})

describe('the month is used up', () => {
  it('has the limit, the day it starts again, and the lists', async () => {
    const onOpenLists = vi.fn()
    await mount(<CantRun reason="month_limit" ready={ready({ cap_dollars: 35, resets_at: '2027-02-01T00:00:00.000Z' })} onOpenLists={onOpenLists} />)
    expect(pageText()).toContain('You’ve used this month’s $35')
    expect(pageText()).toContain('You can search again on February 1.')
    await click(button('Open your lists'))
    expect(onOpenLists).toHaveBeenCalledTimes(1)
  })

  it('has no button to lists that are already there', async () => {
    await mount(<CantRun reason="month_limit" ready={ready()} />)
    expect(button('Open your lists')).toBeUndefined()
  })
})

describe('not set up', () => {
  it('shows whoever runs the server the steps on a press', async () => {
    await mount(<CantRun reason="not_set_up" ready={ready({ runs_server: true })} />)
    expect(pageText()).toContain('Client search isn’t set up yet')
    expect(pageText()).not.toContain('EXA_API_KEY')
    await click(button('How to set it up'))
    expect(container.querySelector('code')!.textContent).toBe('EXA_API_KEY')
    expect(links()).toEqual([EXA_KEYS_URL])
  })

  it('says a key was turned down, not that there is none', async () => {
    await mount(<CantRun reason="key_refused" ready={ready({ runs_server: true })} />)
    expect(pageText()).toContain('turned down this server’s key')
    expect(links()).toEqual([EXA_KEYS_URL])
  })
})

describe('no plan', () => {
  it('opens the plans, or makes a list without a search', async () => {
    const onMakeList = vi.fn()
    await mount(<CantRun reason="needs_plan" ready={ready()} onMakeList={onMakeList} />)
    expect(pageText()).toContain('Finding clients needs a plan')
    await click(button('See plans'))
    expect(openSettings).toHaveBeenCalledWith('billing')
    await click(button('Make a list without searching'))
    expect(onMakeList).toHaveBeenCalledTimes(1)
  })

  it('has no See plans where settings can’t open', async () => {
    overlay.on = false
    await mount(<CantRun reason="needs_plan" ready={ready()} />)
    expect(button('See plans')).toBeUndefined()
  })
})

it('turns the button off only for what can’t be tried again', () => {
  const off = (['no_credits', 'key_refused', 'needs_plan', 'not_set_up', 'month_limit'] as CantRunReason[]).filter(buttonIsOff)
  expect(off).toEqual(['needs_plan', 'not_set_up', 'month_limit'])
  expect(buttonIsOff(null)).toBe(false)
})

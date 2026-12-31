// @vitest-environment jsdom
/**
 * The box, its parts and the price beside the button. The price is worked out
 * from what the press will do (estimatePress), never written into the page:
 * a typed number would go on being shown after the work behind it changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const spend = vi.hoisted(() => ({ price: null as null | ((people: number) => number) }))
vi.mock('@/lib/prospecting/spend', async () => {
  const real = await vi.importActual<typeof import('@/lib/prospecting/spend')>('@/lib/prospecting/spend')
  return { ...real, estimatePress: (work: Parameters<typeof real.estimatePress>[0]) => (spend.price ? spend.price(work.peopleCompanies) : real.estimatePress(work)) }
})

import { newDraft, type SearchDraft } from '@/lib/prospecting/draft'
import { pillsOf } from '@/lib/prospecting/kinds-view'
import { estimatePress, newPressWork } from '@/lib/prospecting/spend'
import { dollars } from '@/lib/prospecting/words'
import { NextSearch, pressCost, SearchBox, skipPhrase } from '../search-box'
import { click, container, key, mount, pageText, type, unmount } from './search-dom'
import { KINDS, ready } from './search-fixtures'

const HOTELS = newDraft(pillsOf(KINDS)[0], 'Port Harlow')
const onPress = vi.fn()
const onText = vi.fn()
const onChoices = vi.fn()

type Props = Partial<Parameters<typeof SearchBox>[0]>
const props = (over: Props) => ({ draft: HOTELS, onText, ready: ready(), reason: null, contacts: 214, pressing: false, onPress, onChoices, ...over })
const big = (over: Props = {}) => mount(<SearchBox placeholder="Hotels near me" {...props(over)} />)
const small = (over: Props = {}) => mount(<NextSearch still={false} {...props(over)} />)
const find = () => container.querySelector<HTMLButtonElement>('[data-find-clients]')!
const box = () => container.querySelector<HTMLTextAreaElement>('textarea')!
const chips = () => Array.from(container.querySelectorAll('button[aria-label]')).map((b) => b.getAttribute('aria-label'))

beforeEach(() => {
  spend.price = null
  for (const fn of [onPress, onText, onChoices]) fn.mockReset()
})
afterEach(unmount)

describe('the price beside the button', () => {
  it('is what the press is estimated to cost, with and without the people step', async () => {
    const withPeople = estimatePress(newPressWork(true))
    const without = estimatePress(newPressWork(false))
    expect(without).toBeLessThan(withPeople)
    expect([pressCost(true), pressCost(false)]).toEqual([withPeople, without])
    await big()
    expect(pageText()).toContain(`About ${dollars(withPeople)} of this month’s $20.`)
    await big({ draft: { ...HOTELS, find_people: false } })
    expect(pageText()).toContain(`About ${dollars(without)} of this month’s $20.`)
  })

  it('moves when the estimate does, in both boxes', async () => {
    spend.price = (people) => (people > 0 ? 7.31 : 2.09)
    await big()
    expect(pageText()).toContain('About $7.31 of')
    await small({ draft: { ...HOTELS, find_people: false } })
    expect(pageText()).toContain('About $2.09 of the $20.00 left')
  })

  it('says what the month has used, once it used something', async () => {
    await big()
    expect(pageText()).not.toContain('You’ve used')
    await big({ ready: ready({ month_spent_dollars: 1.5, cap_dollars: 35 }) })
    expect(pageText()).toContain('of this month’s $35. You’ve used $1.50.')
    await small({ ready: ready({ month_spent_dollars: 1.5 }) })
    expect(pageText()).toContain('of the $18.50 left')
  })

  it('is nothing on their own ChatGPT plan', async () => {
    await big({ ready: ready({ own_plan: true }) })
    expect(pageText()).toContain('No charge. It runs on your ChatGPT plan.')
    expect(pageText()).not.toContain('$')
    await small({ ready: ready({ own_plan: true }) })
    expect(pageText()).toContain('No charge, on your ChatGPT plan')
    expect(pageText()).not.toContain('$')
  })

  it('isn’t shown before it is known, or for a search that can’t run', async () => {
    await big({ ready: null })
    expect(pageText()).not.toContain('$')
    await big({ reason: 'needs_plan' })
    expect(pageText()).toContain('Comes with every paid plan.')
    await big({ reason: 'not_set_up' })
    expect(pageText()).toContain('Nothing runs until it’s set up.')
    await big({ reason: 'month_limit' })
    expect(pageText()).toMatch(/\$0 left of this month’s \$20\. ?Starts again on January 1\./)
    await small({ reason: 'month_limit' })
    expect(pageText()).toContain('Starts again on January 1')
    expect(pageText()).not.toContain('About')
  })
})

describe('pressing it', () => {
  it('goes on the button and on Enter, and Shift+Enter is a new line', async () => {
    await big()
    await click(find())
    await key(box(), 'Enter')
    expect(onPress).toHaveBeenCalledTimes(2)
    await key(box(), 'Enter', { shiftKey: true })
    // The Enter that picks a word in an input method isn't a press either.
    await key(box(), 'Enter', { isComposing: true })
    expect(onPress).toHaveBeenCalledTimes(2)
  })

  it.each<[string, Props]>([
    ['nothing is typed', { draft: { ...HOTELS, text: '  ' } }],
    ['it isn’t known whether it can run', { ready: null }],
    ['there is no plan', { reason: 'needs_plan' }],
    ['it isn’t set up', { reason: 'not_set_up' }],
    ['the month is used up', { reason: 'month_limit' }],
    ['one is on its way', { pressing: true }],
  ])('does nothing while %s, on the button or Enter', async (_when, over) => {
    for (const show of [big, small]) {
      await show(over)
      expect(find().disabled).toBe(true)
      await key(container.querySelector('textarea, input')!, 'Enter')
    }
    expect(onPress).not.toHaveBeenCalled()
  })

  it('can be tried again after Exa turned it down', async () => {
    for (const reason of ['no_credits', 'key_refused'] as const) {
      await big({ reason })
      expect(find().disabled).toBe(false)
    }
  })

  it('hands on what is typed', async () => {
    await big()
    expect(box().value).toBe(KINDS.kinds[0].search)
    await type(box(), 'Bakeries')
    expect(onText).toHaveBeenCalledWith('Bakeries')
  })
})

describe('the parts under it', () => {
  it('names the place, who to reach and who is skipped, and each opens its part', async () => {
    await big()
    expect(chips()).toEqual(['Where: Port Harlow', expect.stringContaining('Who to reach: '), 'Who to skip: Skips your 214 contacts', 'More: All choices'])
    expect(chips()[1]).toBe('Who to reach: Housekeeping managers and general managers')
    await big({ draft: { ...HOTELS, from: { ...HOTELS.from!, who: ['Housekeeping manager', 'General manager'] } } })
    // The word two titles share is said once.
    expect(chips()[1]).toBe('Who to reach: Housekeeping and general managers')
    for (const chip of Array.from(container.querySelectorAll('button[aria-label]'))) await click(chip)
    expect(onChoices.mock.calls.map(([at]) => at)).toEqual(['where', 'who', 'skip', null])
  })

  it.each<[string, Partial<SearchDraft>, number]>([
    ['Skips your contacts', {}, 0],
    ['Skips your 1 contact', {}, 1],
    ['Skips your other lists', { exclude_crm: false, exclude_other_lists: true }, 9],
    ['Skips people you’ve written to', { exclude_crm: false }, 9],
    ['Skips nobody', { exclude_crm: false, exclude_contacted: 'off' }, 9],
  ])('%s', (says, over, contacts) => {
    expect(skipPhrase({ ...HOTELS, ...over }, contacts)).toBe(says)
  })
})

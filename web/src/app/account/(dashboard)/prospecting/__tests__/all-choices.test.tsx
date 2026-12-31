// @vitest-environment jsdom
/**
 * The whole form behind the box. What it changes is what the press sends, and
 * a list can be kept from it without a search, and without paying.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const createList = vi.hoisted(() => vi.fn())
vi.mock('../api', async () => ({ ...(await vi.importActual<typeof import('../api')>('../api')), createList }))

import { newDraft, requestOf, type SearchDraft } from '@/lib/prospecting/draft'
import { pillsOf } from '@/lib/prospecting/kinds-view'
import { dollars } from '@/lib/prospecting/words'
import { ProspectingRequestError } from '../api'
import { AllChoices } from '../all-choices'
import { pressCost } from '../search-box'
import { button, click, mount, type, unmount } from './search-dom'
import { KINDS, ready, readySource } from './search-fixtures'

const HOTELS = newDraft(pillsOf(KINDS)[0], 'Port Harlow')
const onPress = vi.fn()
const onSaved = vi.fn()
let draft: SearchDraft

function Page({ from = HOTELS, ...over }: { from?: SearchDraft } & Partial<Parameters<typeof AllChoices>[0]>) {
  const [mine, setMine] = useState(from)
  draft = mine
  return (
    <AllChoices open at={null} draft={mine} onDraft={setMine} source={readySource()} ready={ready()} reason={null} pressing={false} error={null} onPress={onPress} onSaved={onSaved} onClose={() => {}} {...over} />
  )
}

const sheet = () => document.querySelector<HTMLElement>('[data-all-choices]')!
const footer = () => sheet().querySelector('footer')!
const find = () => sheet().querySelector<HTMLButtonElement>('[data-find-clients]')!
const group = (name: string) => sheet().querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!
const nameField = () => Array.from(sheet().querySelectorAll('label')).find((l) => l.textContent!.startsWith('List name'))!.querySelector('input')!
const save = () => click(button('Save without searching', sheet()))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  createList.mockReset().mockImplementation(async (body: { name: string }) => ({ id: 'list-1', ...body }))
  onPress.mockReset()
  onSaved.mockReset()
})
afterEach(unmount)

describe('the people step', () => {
  it('turns off with the switch, and the price follows', async () => {
    await mount(<Page />)
    const flip = sheet().querySelector('[role="switch"]')!
    expect(flip.closest('label')!.textContent).toContain('Look up who to contact at the ten best')
    expect(flip.getAttribute('aria-checked')).toBe('true')
    expect(footer().textContent).toContain(`About ${dollars(pressCost(true))}`)
    await click(flip)
    expect(draft.find_people).toBe(false)
    expect(footer().textContent).toContain(`About ${dollars(pressCost(false))}`)
    await click(flip)
    expect(draft.find_people).toBe(true)
  })
})

describe('what it changes', () => {
  it('starts on the search in the box, and a change goes with the press', async () => {
    await mount(<Page />)
    const who = sheet().querySelector('textarea')!
    expect(who.value).toContain(KINDS.kinds[0].search)
    expect(nameField().value).toBeTruthy()
    await type(who, 'Bakeries in Port Harlow')
    expect(draft.text).toBe('Bakeries in Port Harlow')
    expect(requestOf(draft)).toMatchObject({ icp: { target: { description: 'Bakeries in Port Harlow' } } })
  })

  it('is for customers, partners or investors, each with its own search', async () => {
    await mount(<Page />)
    const kinds = group('What the list is for')
    await click(button('Partners', kinds))
    expect(draft).toMatchObject({ purpose: 'partners', text: KINDS.partners!.search })
    await click(button('InvestorsExperimental', kinds))
    expect(draft).toMatchObject({ purpose: 'investors', text: KINDS.investors!.search })
    expect(button('InvestorsExperimental', kinds)!.getAttribute('aria-pressed')).toBe('true')
  })

  it('says how many are skipped, and lets them back in', async () => {
    await mount(<Page />)
    const contacts = Array.from(sheet().querySelectorAll('label')).find((l) => l.textContent!.includes('Businesses already in your Contacts'))!
    expect(contacts.textContent).toContain(`(${readySource().counts.crm_companies})`)
    await click(contacts.querySelector('[role="checkbox"]'))
    await click(button('Keep', group('People you’ve written to')))
    expect(requestOf(draft)).toMatchObject({ exclude_crm: false, exclude_contacted: 'off' })
  })

  it('doesn’t offer to skip other lists when there are none', async () => {
    const source = readySource()
    await mount(<Page source={{ ...source, counts: { ...source.counts, other_lists: 0 } }} />)
    expect(sheet().textContent).not.toContain('other list')
    await mount(<Page source={{ ...source, counts: { ...source.counts, other_lists: 1 } }} />)
    expect(sheet().textContent).toContain('Anything in your other list')
  })
})

describe('searching from here', () => {
  it('presses, and shows why the last one didn’t start', async () => {
    await mount(<Page error="The search didn’t start. Try again." />)
    await click(find())
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(footer().querySelector('[role="alert"]')!.textContent).toBe('The search didn’t start. Try again.')
  })

  it.each([
    ['needs_plan', 'Needs a paid plan'],
    ['not_set_up', 'Not set up yet'],
    ['month_limit', 'This month’s money is used'],
  ] as const)('%s: is off and says why, while the list can still be saved', async (reason, says) => {
    await mount(<Page reason={reason} />)
    expect(find().disabled).toBe(true)
    expect(footer().textContent).toContain(says)
    expect(footer().textContent).not.toContain('$')
    await save()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('needs to know who, and costs nothing on their own plan', async () => {
    await mount(<Page from={newDraft()} />)
    expect(find().disabled).toBe(true)
    expect(footer().textContent).toContain('Say who you want first')
    unmount()
    await mount(<Page ready={ready({ own_plan: true })} />)
    expect(footer().textContent).toContain('No charge')
  })
})

describe('Save without searching', () => {
  it('keeps everything the form says, and presses nothing', async () => {
    await mount(<Page from={{ ...HOTELS, exclude_other_lists: true, exclude_contacted: 'active' }} />)
    await type(nameField(), '  Hotels, spring  ')
    await save()
    expect(createList).toHaveBeenCalledTimes(1)
    expect(createList.mock.calls[0][0]).toMatchObject({
      name: 'Hotels, spring',
      purpose: 'buyers',
      source_company_id: 'company-1',
      exclude_crm: true,
      exclude_other_lists: true,
      exclude_contacted: 'active',
      icp: { target: { geographies: ['Port Harlow'], buyer_titles: KINDS.kinds[0].who } },
    })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'list-1' }))
    expect(onPress).not.toHaveBeenCalled()
  })

  it('asks for a name before sending anything', async () => {
    await mount(<Page />)
    await type(nameField(), '')
    await save()
    expect(createList).not.toHaveBeenCalled()
    expect(sheet().textContent).toContain('Give the list a name')
    expect(nameField().getAttribute('aria-invalid')).toBe('true')
  })

  it('keeps the form when the name is taken, or when it didn’t save', async () => {
    createList.mockRejectedValueOnce(new ProspectingRequestError({ message: 'taken', code: 'LIST_NAME_TAKEN', details: null, status: 409 }))
    await mount(<Page />)
    await type(nameField(), 'Hotels')
    await save()
    expect(sheet().textContent).toContain('You already have a list with that name')
    createList.mockRejectedValueOnce(new Error(''))
    await save()
    expect(sheet().textContent).toContain('The list didn’t save. Try again.')
    expect(nameField().value).toBe('Hotels')
    expect(draft.text).toBe(HOTELS.text)
    expect(onSaved).not.toHaveBeenCalled()
  })
})

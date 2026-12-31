// @vitest-environment jsdom
/**
 * The first page with NO LISTS: the search, already filled in from what the
 * company does.
 *
 * What breaks if one of these goes:
 *
 *  1. A company we know fills the box and the pills. Without that the person
 *     has to describe their own business, which the fill-in exists to avoid.
 *  2. A company we have NOT read must never be described as if we had: what
 *     the page says about it comes from its profile, or it isn't said.
 *  3. NO company at all asks for the website and still takes a typed search.
 *     Reading a site has hung in production before, and on exactly those
 *     workspaces the page has to stay usable.
 *  4. Reading a site says what it is doing, stops when it is done, and never
 *     claims an answer it didn't get.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The detail page pulls in UnifiedViewLayout and the company panel; the index
// branch never renders it, and stubbing keeps this suite about the first page.
vi.mock('../list-detail', () => ({ ListDetail: () => null }))
vi.mock('@/components/views/unified-view-layout', () => ({
  UnifiedViewLayout: () => <div data-testid="lists" />,
  useIsWindowDrawn: () => true,
}))

const api = vi.hoisted(() => ({
  fetchLists: vi.fn(),
  fetchSource: vi.fn(),
  fetchReady: vi.fn(),
  researchSource: vi.fn(),
  makeKinds: vi.fn(),
  pressFind: vi.fn(),
  createList: vi.fn(),
  fetchActiveRuns: vi.fn(),
}))
vi.mock('../api', async () => ({ ...(await vi.importActual<typeof import('../api')>('../api')), ...api }))

import { ProspectingRequestError } from '../api'
import { ProspectingView } from '../prospecting-view'
import { CARDED_COMPANY, ENRICHING_COMPANY, NO_WHAT_WE_SELL_COMPANY } from './fixtures'
import { KINDS, RUG_CARE, ready, readySource, sourceWith } from './search-fixtures'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLists.mockResolvedValue([])
  api.fetchActiveRuns.mockResolvedValue([])
  api.fetchReady.mockResolvedValue(ready())
  api.fetchSource.mockResolvedValue(readySource())
  vi.useRealTimers()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const noop = () => {}

async function render(onOpenList: (id: string, name: string) => void = noop) {
  await act(async () => {
    root.render(<ProspectingView listId={null} onOpenList={onOpenList} onCloseDetail={noop} />)
  })
  // The lists, the company and whether a search can start each settle alone.
  await act(async () => {})
  await act(async () => {})
}

const text = () => (container.textContent ?? '').replace(/\s+/g, ' ')
const stage = () => container.querySelector('[data-prospect-ready]')?.getAttribute('data-prospect-ready')
const button = (label: string, scope: ParentNode = container) =>
  Array.from(scope.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label)
const box = () => container.querySelector<HTMLTextAreaElement>('[aria-label="Who to look for"]')!
const field = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
const sheet = () => document.querySelector('[data-all-choices]')

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(el: Element | undefined | null) {
  expect(el).toBeTruthy()
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await act(async () => {})
}

const refuse = (code: string, status = 400) => new ProspectingRequestError({ message: 'no', code, details: null, status })
const started = (extra = {}) => ({ press: { id: 'press-1' }, list_id: 'list-9', list_name: 'Bakeries', ...extra })

describe('a company we know', () => {
  it('says what it does and has the first search in the box, with the rest one press away', async () => {
    await render()
    expect(stage()).toBe('ready')
    expect(text()).toContain('Who should I look for?')
    expect(text()).toContain('Harlow Rug Care cleans and repairs rugs in Port Harlow.')
    expect(box().value).toBe(KINDS.kinds[0].search)
    for (const label of ['Hotels', 'Law firms', 'Interior designers', 'Property managers', 'Partners']) {
      expect(button(label), label).toBeTruthy()
    }
    // The searches are kept with the profile: nothing is bought to show them.
    expect(api.makeKinds).not.toHaveBeenCalled()
  })

  it('puts the search of the one that was pressed in the box, and in All choices', async () => {
    await render()
    await click(button('Law firms'))
    expect(box().value).toBe(KINDS.kinds[1].search)
    expect(button('Law firms')!.getAttribute('aria-pressed')).toBe('true')
    expect(button('Hotels')!.getAttribute('aria-pressed')).toBe('false')
    await click(button('All choices'))
    expect(sheet()!.textContent).toContain('Office managers')
  })

  it('tags Investors as experimental and nothing else', async () => {
    await render()
    const tagged = Array.from(container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').includes('Experimental'))
    expect(tagged.map((b) => b.textContent)).toEqual(['InvestorsExperimental'])
    expect(tagged[0].querySelector('[title]')!.getAttribute('title')).toBeTruthy()
  })

  it('opens the whole form with one press, already filled in', async () => {
    await render()
    expect(sheet()).toBeNull()
    await click(button('All choices'))
    expect(sheet()).toBeTruthy()
    expect(sheet()!.querySelector('textarea')!.value).toContain('Hotels in Port Harlow')
  })
})

describe('searches that aren’t written yet', () => {
  it('writes them once, says so, and leaves the box to type in', async () => {
    let done: (kinds: typeof KINDS) => void = noop
    api.fetchSource.mockResolvedValue(sourceWith(RUG_CARE, { kinds_stale: true }))
    api.makeKinds.mockReturnValue(new Promise((resolve) => (done = resolve)))
    await render()
    expect(api.makeKinds).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Working out who might buy from you')
    // Nothing about what it does is claimed before that is known.
    expect(text()).toContain('Harlow Rug Care.')
    expect(box().value).toBe('')

    await act(async () => done(KINDS))
    expect(text()).not.toContain('Working out')
    expect(box().value).toBe(KINDS.kinds[0].search)
    expect(api.makeKinds).toHaveBeenCalledTimes(1)
  })

  it('never writes over what was typed in the meantime', async () => {
    let done: (kinds: typeof KINDS) => void = noop
    api.fetchSource.mockResolvedValue(sourceWith(RUG_CARE, { kinds_stale: true }))
    api.makeKinds.mockReturnValue(new Promise((resolve) => (done = resolve)))
    await render()
    await type(box(), 'Bakeries')
    await act(async () => done(KINDS))
    expect(box().value).toBe('Bakeries')
  })

  it('stays usable when they can’t be written', async () => {
    api.fetchSource.mockResolvedValue(sourceWith(RUG_CARE, { kinds_stale: true }))
    api.makeKinds.mockRejectedValue(new Error('down'))
    await render()
    expect(text()).not.toContain('Working out')
    await type(box(), 'Bakeries')
    expect(button('Find clients')!.disabled).toBe(false)
  })
})

describe('no company yet', () => {
  beforeEach(() => {
    api.fetchSource.mockResolvedValue(sourceWith(null))
  })

  it('asks for the website, and still takes a search', async () => {
    await render()
    expect(stage()).toBe('no_company')
    expect(text()).toContain('What’s your website?')
    expect(field('Your website')!.value).toBe('')
    expect(button('Read my website')!.disabled).toBe(true)
    expect(button('Hotels')).toBeUndefined()

    api.pressFind.mockResolvedValue(started())
    await type(box(), 'Bakeries')
    await click(button('Find clients'))
    expect(api.pressFind).toHaveBeenCalledTimes(1)
  })

  it('has the address from their email in the field, one press from read', async () => {
    api.fetchSource.mockResolvedValue(sourceWith(null, {}, 'harlowrugcare.example'))
    api.researchSource.mockResolvedValue(sourceWith({ ...RUG_CARE, enrichment_status: 'pending' }))
    await render()
    expect(field('Your website')!.value).toBe('harlowrugcare.example')
    await click(button('Read my website'))
    expect(api.researchSource).toHaveBeenCalledWith('harlowrugcare.example')
  })

  it('reads the typed site, and says what it is doing and how long it takes', async () => {
    api.researchSource.mockResolvedValue(sourceWith(ENRICHING_COMPANY))
    await render()
    await type(field('Your website')!, 'dial8.ai')
    await click(button('Read my website'))
    expect(api.researchSource).toHaveBeenCalledWith('dial8.ai')
    expect(stage()).toBe('reading')
    expect(text()).toContain('Reading dial8.ai')
    expect(text()).toContain('about a minute')
    // Nothing to answer that the reading is about to answer.
    expect(field('What you do')).toBeNull()
  })

  it('doesn’t say it is reading when the site had been read before', async () => {
    api.researchSource.mockResolvedValue(readySource())
    await render()
    await type(field('Your website')!, 'harlowrugcare.example')
    await click(button('Read my website'))
    expect(text()).not.toContain('Reading')
    expect(stage()).toBe('ready')
    expect(box().value).toBe(KINDS.kinds[0].search)
  })

  it.each([
    ['PERSONAL_DOMAIN', 'gmail.com', 'Type your company’s website'],
    ['INVALID_DOMAIN', 'not a domain', 'That doesn’t look like a website'],
  ])('answers %s beside the field, and keeps what was typed', async (code, typed, says) => {
    api.researchSource.mockRejectedValue(refuse(code))
    await render()
    await type(field('Your website')!, typed)
    await click(button('Read my website'))
    expect(field('Your website')!.closest('form')!.querySelector('[role="alert"]')!.textContent).toContain(says)
    expect(field('Your website')!.value).toBe(typed)
  })
})

describe('Change: another company', () => {
  it('asks for the site, and closes once it was taken', async () => {
    api.researchSource.mockResolvedValue(readySource())
    await render()
    expect(field('Your website')).toBeNull()
    await click(button('Change'))
    expect(text()).toContain('Which company are you?')
    await type(field('Your website')!, 'other.example')
    await click(button('Use this website'))
    expect(api.researchSource).toHaveBeenCalledWith('other.example')
    // Left open, a second Enter would send the same site again.
    expect(field('Your website')).toBeNull()
  })

  it('stays open with what was typed when the site was refused', async () => {
    api.researchSource.mockRejectedValue(refuse('PERSONAL_DOMAIN'))
    await render()
    await click(button('Change'))
    await type(field('Your website')!, 'gmail.com')
    await click(button('Use this website'))
    expect(field('Your website')!.value).toBe('gmail.com')
    expect(text()).toContain('That’s a personal email address')
  })

  it('takes their own words instead, and closes on Escape or Cancel', async () => {
    await render()
    await click(button('Change'))
    await click(button('What you do: cleans and repairs rugs'))
    expect(field('What you do')!.value).toBe('cleans and repairs rugs')
    await act(async () => {
      field('What you do')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(field('What you do')).toBeNull()
    await click(button('Change'))
    await click(button('Cancel'))
    expect(field('Your website')).toBeNull()
  })
})

describe('reading a website', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.fetchSource.mockResolvedValue(sourceWith(ENRICHING_COMPANY))
  })
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  it('goes on until the whole read is done, not when the first part lands', async () => {
    // The small profile card lands in seconds; the read that writes what the
    // company does runs on for a minute. Stopping at the card left a stale line.
    await render()
    expect(text()).toContain('Reading dial8.ai')
    api.fetchSource.mockResolvedValue(sourceWith({ ...CARDED_COMPANY, enrichment_status: 'pending' }))
    await wait(5_000)
    expect(text()).toContain('Reading dial8.ai')
    expect(api.makeKinds).not.toHaveBeenCalled()

    api.fetchSource.mockResolvedValue(sourceWith(CARDED_COMPANY, { kinds: KINDS }))
    await wait(5_000)
    expect(text()).not.toContain('Reading dial8.ai')
    expect(box().value).toBe(KINDS.kinds[0].search)
    // And it stops asking.
    const asked = api.fetchSource.mock.calls.length
    await wait(30_000)
    expect(api.fetchSource).toHaveBeenCalledTimes(asked)
  })

  it('stops after three minutes, and doesn’t claim it finished reading', async () => {
    await render()
    await wait(3 * 60_000 + 10_000)
    expect(text()).not.toContain('It takes about a minute')
    const asked = api.fetchSource.mock.calls.length
    await wait(30_000)
    expect(api.fetchSource).toHaveBeenCalledTimes(asked)
    // The read is still running on the server. "I read it and couldn't tell"
    // is an answer nobody gave.
    expect(text()).not.toContain('I read dial8.ai and couldn’t tell')
  })
})

describe('a site that didn’t say what they do', () => {
  it('asks for one sentence and suggests from it', async () => {
    api.fetchSource.mockResolvedValue(sourceWith(NO_WHAT_WE_SELL_COMPANY))
    api.makeKinds.mockResolvedValue({ ...KINDS, does: 'we clean and repair rugs' })
    await render()
    expect(stage()).toBe('unknown')
    expect(text()).toContain('I read dial8.ai and couldn’t tell. One sentence is enough.')

    api.fetchSource.mockResolvedValue(sourceWith(NO_WHAT_WE_SELL_COMPANY, { kinds: { ...KINDS, does: 'we clean and repair rugs' } }))
    await type(field('What you do')!, 'We clean and repair rugs')
    await click(button('Save'))
    expect(api.makeKinds).toHaveBeenCalledWith('We clean and repair rugs')
    expect(stage()).toBe('ready')
    expect(text()).toContain('We clean and repair rugs.')
    expect(field('What you do')).toBeNull()
    expect(box().value).toBe(KINDS.kinds[0].search)
  })

  it('keeps the sentence when it didn’t save', async () => {
    api.fetchSource.mockResolvedValue(sourceWith(NO_WHAT_WE_SELL_COMPANY))
    api.makeKinds.mockRejectedValue(new Error(''))
    await render()
    await type(field('What you do')!, 'We clean and repair rugs')
    await click(button('Save'))
    expect(text()).toContain('That didn’t save. Try again.')
    expect(field('What you do')!.value).toBe('We clean and repair rugs')
  })
})

describe('one press', () => {
  it('sends what is in the box, and opens the list it made', async () => {
    const onOpenList = vi.fn()
    api.pressFind.mockResolvedValue(started())
    await render(onOpenList)
    await type(box(), 'Bakeries with a wholesale side')
    await click(button('Find clients'))
    const body = api.pressFind.mock.calls[0][0]
    expect(body).toMatchObject({ find_people: true, request: { text: 'Bakeries with a wholesale side', purpose: 'buyers', name: null } })
    expect(body.list_id).toBeUndefined()
    expect(onOpenList).toHaveBeenCalledWith('list-9', 'Bakeries')
    // No form in between.
    expect(sheet()).toBeNull()
  })

  it('names a list made from a pasted paragraph in at most 60 characters, and keeps the paragraph', async () => {
    const long = 'Find me anyone at all who already runs outbound with a large team and has raised a Series B in the last year'
    api.createList.mockResolvedValue({ id: 'list-9', name: 'x' })
    await render()
    await type(box(), long)
    await click(button('All choices'))
    await click(button('Save without searching', sheet()!))
    const body = api.createList.mock.calls[0][0]
    expect(body.name.length).toBeLessThanOrEqual(60)
    expect(body.icp.target.description).toContain(long)
  })
})

describe('once there is a list', () => {
  it('gives way to the lists, and keeps the page’s header', async () => {
    api.fetchLists.mockResolvedValue([{ id: 'list-1', name: 'Hotels in Port Harlow', purpose: 'buyers', updated_at: new Date().toISOString() }])
    await render()
    expect(stage()).toBeUndefined()
    expect(container.querySelector('[data-testid="lists"]')).toBeTruthy()
    expect(text()).toContain('Prospecting')
  })
})

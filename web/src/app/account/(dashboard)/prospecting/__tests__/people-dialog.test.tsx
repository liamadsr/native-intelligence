// @vitest-environment jsdom
/**
 * The people consent screen.
 *
 * THREE INVARIANTS, each one a way the dialog could lie about money or yield:
 *
 * 1. **The clamp stays inside the column's band** — migration 248 declares
 *    `people_per_company integer CHECK (between 0 and 10)`, so a typed 40 is
 *    corrected in front of the user rather than 400'd behind them. A people
 *    search for zero people buys nothing, so the least it asks for is one, and
 *    an emptied field falls back to the list's current setting.
 *
 * 2. **The price does not move with the number.** One `category:'people'`
 *    search runs per COMPANY; `people_per_company` caps how many of the
 *    returned people are kept. A dialog whose estimate rose with the slider
 *    would over-quote the cheapest stage by 3× and push users to ask for
 *    fewer people than they want.
 *
 * 3. **Partiality is stated up front** (§7 Stage 4). Exa indexes a fraction of
 *    profiles and `includeDomains` restricts retrieval to pages mentioning the
 *    company, so the realistic yield is 1–3 and sometimes zero. A dialog that
 *    lets a user set 5 and expect 5 turns a working feature into a bug report
 *    on first use.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { PeopleDialog, clampPeoplePerCompany, peopleMinutes } from '../people-dialog'
import { ESTIMATED_PEOPLE_CALL_DOLLARS, MAX_ENTRIES_PER_TARGETED_RUN } from '@/lib/prospecting/spend'
import { dollars } from '@/lib/prospecting/words'
import { LIST } from './fixtures'
import type { Icp } from '@/lib/prospecting/types'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const ICP = LIST.icp as Icp

function text(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function input(): HTMLInputElement {
  const el = document.body.querySelector('input[type="number"]')
  if (!el) throw new Error('people-per-company input not rendered')
  return el as HTMLInputElement
}

function confirm(): HTMLButtonElement {
  const dialog = document.body.querySelector('[role="dialog"]')
  if (!dialog) throw new Error('dialog not open')
  const b = Array.from(dialog.querySelectorAll('button')).find(
    (x) => x.textContent?.trim() === 'Find people',
  )
  if (!b) throw new Error('confirm not rendered')
  return b
}

const onConfirm = vi.fn()

async function render(props: Partial<Parameters<typeof PeopleDialog>[0]> = {}) {
  onConfirm.mockReset()
  await act(async () => {
    root.render(
      <PeopleDialog
        open
        companyCount={12}
        peoplePerCompany={3}
        noun={{ one: 'hotel', many: 'hotels' }}
        icp={ICP}
        onCancel={() => {}}
        onConfirm={onConfirm}
        {...props}
      />,
    )
  })
}

/** Type into the controlled number field the way React sees it. */
async function type(value: string) {
  const el = input()
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('clampPeoplePerCompany', () => {
  it('stays inside the band migration 248 declares', () => {
    expect(clampPeoplePerCompany('40', 3)).toBe(10)
    expect(clampPeoplePerCompany('-2', 3)).toBe(1)
    expect(clampPeoplePerCompany('4.7', 3)).toBe(4)
  })

  it('never asks for nobody, and reads an EMPTY field as unchanged', () => {
    // Zero people at each would be a search that is paid for and keeps no one.
    expect(clampPeoplePerCompany('0', 3)).toBe(1)
    // A list set to zero before this dialog still asks for one.
    expect(clampPeoplePerCompany('', 0)).toBe(1)
    // A half-deleted "3" is not an answer.
    expect(clampPeoplePerCompany('', 3)).toBe(3)
    expect(clampPeoplePerCompany('abc', 3)).toBe(3)
  })
})

describe('PeopleDialog', () => {
  it('shows the buyer titles the search will actually anchor to', async () => {
    await render()
    const rendered = text()
    for (const title of ICP.target.buyer_titles) {
      expect(rendered).toContain(title)
    }
  })

  it('states the partial yield rather than implying a full roster', async () => {
    await render({ companyCount: 12, peoplePerCompany: 5 })
    expect(text()).toContain('Find people at 12 more hotels')
    expect(text()).toContain('Many list nobody, so expect fewer than you ask for.')
  })

  it('says "one more" for one, in the list’s own word', async () => {
    await render({ companyCount: 1 })
    expect(text()).toContain('Find people at one more hotel')
    expect(text()).not.toContain('1 more')
  })

  it('prices the searches, not the people asked for', async () => {
    await render({ companyCount: 12 })
    const price = `About ${dollars(12 * ESTIMATED_PEOPLE_CALL_DOLLARS)}`
    expect(text()).toContain(price)
    await type('10')
    expect(text()).toContain(price)
  })

  it('says it costs nothing on their own plan, instead of a price', async () => {
    await render({ free: true })
    expect(text()).toContain('No charge')
    expect(text()).not.toContain('$')
  })

  it('gives a time that grows with how many it looks at', () => {
    expect(peopleMinutes(3)).toBe('under a minute')
    expect(peopleMinutes(14)).toBe('2 to 3 minutes')
    expect(peopleMinutes(25)).toBe('3 to 4 minutes')
  })

  it('shows a refusal and stays open, and can’t be pressed again while it starts', async () => {
    await render({ error: 'This list is already being searched' })
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe('This list is already being searched')
    await render({ busy: true })
    expect(confirm().disabled).toBe(true)
    await act(async () => {
      document.body.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('confirms with the clamped number', async () => {
    await render()
    await type('40')
    // Leaving the field puts it right in front of them, before the press lands.
    await act(async () => {
      input().dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(input().value).toBe('10')
    await act(async () => {
      confirm().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onConfirm).toHaveBeenCalledWith(10)
  })

  it('says which part of an over-cap population this press buys', async () => {
    // The parent hands down the CAPPED count, so the price and the yield are
    // already bound to what runs; this sentence names the remainder so the
    // user knows a second press is waiting rather than that rows vanished.
    await render({ companyCount: MAX_ENTRIES_PER_TARGETED_RUN, capped: true })
    expect(text()).toContain(`One search looks at ${MAX_ENTRIES_PER_TARGETED_RUN} hotels. Press again for the rest.`)
  })

  it('says nothing about a cap when the population fits in one run', async () => {
    await render()
    expect(text()).not.toContain('One search looks at')
  })

  it('degrades honestly when the ICP names no buyer titles', async () => {
    const bare: Icp = { ...ICP, target: { ...ICP.target, buyer_titles: [] } }
    await render({ icp: bare })
    expect(text()).toContain('Anyone who decides')
  })
})


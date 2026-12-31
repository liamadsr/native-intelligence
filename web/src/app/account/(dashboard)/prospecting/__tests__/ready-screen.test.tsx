// @vitest-environment jsdom
/** What the first page says about the company, and what it promises a press will do. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { newDraft } from '@/lib/prospecting/draft'
import { pillsOf } from '@/lib/prospecting/kinds-view'
import { companyLine, ReadyScreen } from '../ready-screen'
import { button, click, container, mount, pageText, unmount } from './search-dom'
import { KINDS, ready, readySource, RUG_CARE, sourceWith } from './search-fixtures'

const HOTELS = newDraft(pillsOf(KINDS)[0], 'Port Harlow')
const onPick = vi.fn()
const onPress = vi.fn()

const show = (over: Partial<Parameters<typeof ReadyScreen>[0]> = {}) =>
  mount(
    <ReadyScreen
      stage="ready"
      source={readySource()}
      draft={HOTELS}
      ready={ready()}
      reason={null}
      pressing={false}
      error={null}
      reading={false}
      companyError={null}
      suggesting={false}
      onText={() => {}}
      onPick={onPick}
      onPress={onPress}
      onChoices={() => {}}
      onReadWebsite={async () => true}
      onSaveWhatWeDo={async () => true}
      onMakeList={() => {}}
      {...over}
    />,
  )

beforeEach(() => {
  onPick.mockReset()
  onPress.mockReset()
})
afterEach(unmount)

describe('what it says about the company', () => {
  const does = (what: string | null, place: string | null = 'Port Harlow') => companyLine(readySource({ kinds: { ...KINDS, does: what, place } }))

  it('is one sentence from its profile', () => {
    expect(does('cleans and repairs rugs')).toBe('Harlow Rug Care cleans and repairs rugs in Port Harlow.')
    expect(does('cleans rugs', null)).toBe('Harlow Rug Care cleans rugs.')
    // The place isn't said twice.
    expect(does('cleans rugs across port harlow')).toBe('Harlow Rug Care cleans rugs across port harlow.')
  })

  it('leaves their own sentence as they said it', () => {
    expect(does('we clean and repair rugs')).toBe('We clean and repair rugs.')
  })

  it('claims nothing it doesn’t know', () => {
    expect(does(null)).toBe('Harlow Rug Care.')
    expect(companyLine(sourceWith(RUG_CARE))).toBe('Harlow Rug Care.')
    expect(companyLine(sourceWith({ ...RUG_CARE, name: ' ' }))).toBe('harlowrugcare.example.')
    expect(companyLine(sourceWith(null))).toBe('')
  })
})

describe('the search', () => {
  it('is in the box, and the pill it came from is the one that is on', async () => {
    await show()
    expect(container.querySelector('textarea')!.value).toBe(KINDS.kinds[0].search)
    const on = Array.from(container.querySelectorAll('button[aria-pressed="true"]')).map((b) => b.textContent)
    expect(on).toEqual(['Hotels'])
    await click(button('Law firms'))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ search: KINDS.kinds[1].search, who: ['Office managers'] }))
  })

  it('says what a press does, that nobody is written to, and drops the people step when it is off', async () => {
    await show()
    expect(pageText()).toContain('I’ll find hotels, score how well each one fits, then look up who to contact at the ten best. Nobody hears from you until you write to them.')
    await show({ draft: { ...HOTELS, find_people: false } })
    expect(pageText()).toContain('I’ll find hotels, score how well each one fits. Nobody hears from you')
  })

  it('shows why a press didn’t start, and keeps the search', async () => {
    await show({ error: 'The search didn’t start. Try again.' })
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('The search didn’t start. Try again.')
    await show({ reason: 'no_credits' })
    expect(container.querySelector('[data-cant-run="no_credits"]')).toBeTruthy()
    expect(container.querySelector('textarea')!.value).toBe(KINDS.kinds[0].search)
    await click(container.querySelector('[data-find-clients]'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})

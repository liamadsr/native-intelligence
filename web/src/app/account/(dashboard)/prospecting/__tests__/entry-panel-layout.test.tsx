// @vitest-environment jsdom
/**
 * The entry panel is built to the CRM company panel's PLAN (Liam,
 * 2026-09-06: "make it look as similar as possible to our CRM page, like how
 * we display companies … reuse our details panel on the side and show the
 * details there … make it look really nice and clean").
 *
 * What this suite pins is the shape, not the copy:
 *
 *  1. a sub-header TOOLBAR with the tab pills (Overview · Details · People)
 *     on the left and the verbs on the right — no footer of the panel's own;
 *  2. a PROPERTIES SIDEBAR beside the content, with the CRM's groups: the
 *     short facts as read-only rows, then where it stands on this list;
 *  3. the Details tab is the CRM's Details tab over the research: sections
 *     in the CRM order, a roster for key people, chips for the tech stack;
 *  4. nothing is printed twice: the verdict is "Why it fits" and only
 *     there, the one-liner is the description and only the description;
 *  5. the People tab lists the people found here and opens one; Find people is
 *     one door, in the toolbar, with its price, and says so while it runs.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { EntryPanel, type EntryPanelProps } from '../entry-panel'
import { entry } from './fixtures'
import { ESTIMATED_PEOPLE_CALL_DOLLARS } from '@/lib/prospecting/spend'
import type { ProspectListEntryRow } from '@/lib/prospecting/types'
import { NEEDS_CHECK_TEXT, dollars } from '@/lib/prospecting/words'
import { CardHeaderSlotsProvider } from '@/components/chat-cards/card-header-slot'
import { WindowPropertiesProvider } from '@/components/views/window-properties'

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

const FIND_PEOPLE = `Find people, about ${dollars(ESTIMATED_PEOPLE_CALL_DOLLARS)}`
const SRC = 'https://giftwell.com/about'
const f = (value: string, confidence: 'high' | 'medium' | 'low' = 'high', source_url = SRC) => ({
  value,
  source_url,
  confidence,
})

/** Giftwell, as the account card left it. */
function giftwell(overrides: Partial<ProspectListEntryRow> = {}): ProspectListEntryRow {
  return entry({
    id: 'c1',
    fit_score: 95,
    fit_rationale:
      'Giftwell is a prime candidate because it is a B2B SaaS company with ~244 employees.',
    candidate: {
      name: 'Giftwell',
      domain: 'giftwell.com',
      one_liner: 'Gifting and direct mail automation platform for revenue teams.',
      found_via: 'synthesized',
      account_card_at: '2026-09-05T10:00:00Z',
    },
    research: {
      one_liner: f('Gifting and direct mail automation platform for revenue teams.'),
      why_fit: f('Giftwell is a prime candidate because it is a B2B SaaS company with ~244 employees.'),
      why_match: f('Mid-market US B2B SaaS company with outbound sales motions.', 'high', 'https://g2.com/giftwell'),
      signal: f('Ongoing focus on revenue intelligence tools as of June 2026.'),
      founded_year: f('2016'),
      employee_range: f('201-500'),
      headquarters: f('San Francisco, California, United States'),
      funding_stage: f('Series C'),
      total_raised: f('$152.7M'),
      tech_stack: f('Salesforce, Marketo, HubSpot, Docker, TypeScript, Apache Kafka, Kubernetes.'),
      key_people: f('Kurt Ravensby — Co-CEO and Co-Founder; Paula Desrosiers — Chief Revenue Officer'),
      products: f('Gifting and direct mail automation platform, AI-powered gifting tools, campaign studio.'),
    },
    sources: [{ url: 'https://giftwell.com/about', title: 'About Giftwell' }],
    ...overrides,
  })
}

function person(id: string, name: string, title: string, email: string | null = null) {
  return entry({
    id,
    kind: 'person',
    parent_entry_id: 'c1',
    candidate_key: `linkedin.com/in/${id}`,
    candidate: { name, title, domain: 'giftwell.com', company_name: 'Giftwell', email },
    identity_state: 'anchored',
  })
}

async function render(props: Partial<EntryPanelProps> = {}) {
  await act(async () => {
    root.render(
      <EntryPanel entry={giftwell()} onSave={() => {}} onDismiss={() => {}} {...props} />,
    )
  })
}

function text(): string {
  return (container.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function toolbar(): HTMLElement {
  const el = container.querySelector('[data-prospect-toolbar]') as HTMLElement | null
  expect(el, 'the panel has the CRM sub-header toolbar').toBeTruthy()
  return el!
}

/** What never reaches Contacts, at the foot of the Details tab. */
function onThisList(): string {
  const el = container.querySelector('[data-prospect-on-list]') as HTMLElement | null
  expect(el, 'Details says where it stands on the list').toBeTruthy()
  return (el!.textContent ?? '').replace(/\s+/g, ' ')
}

function tabPills(): string[] {
  return Array.from(toolbar().querySelectorAll('[data-prospect-tab]')).map(
    (b) => b.getAttribute('data-prospect-tab') ?? '',
  )
}

async function openTab(tab: string) {
  const pill = toolbar().querySelector(`[data-prospect-tab="${tab}"]`) as HTMLButtonElement
  expect(pill).toBeTruthy()
  await act(async () => {
    pill.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function buttons(scope: ParentNode = container): HTMLButtonElement[] {
  return Array.from(scope.querySelectorAll('button'))
}

function button(label: string, scope: ParentNode = container): HTMLButtonElement | undefined {
  return buttons(scope).find((b) => (b.textContent ?? '').trim() === label)
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

describe('EntryPanel — the CRM company panel’s plan', () => {
  it('draws the toolbar: tab pills on the left, the verbs on the right, no footer', async () => {
    await render({ onProfile: () => {}, onFindPeople: () => {} })
    expect(tabPills()).toEqual(['overview', 'details', 'people'])
    // The active pill is the filled one, exactly as the CRM draws it.
    const overview = toolbar().querySelector('[data-prospect-tab="overview"]')!
    expect(overview.getAttribute('aria-selected')).toBe('true')

    // Every verb lives in the toolbar; nothing sits under the body.
    for (const label of [FIND_PEOPLE, 'Dismiss', 'Save']) {
      const verb = button(label)
      expect(verb, `${label} is a toolbar verb`).toBeTruthy()
      expect(toolbar().contains(verb!)).toBe(true)
    }
    // A scored company offers no Score.
    expect(buttons().some((b) => (b.textContent ?? '').startsWith('Score'))).toBe(false)
    // No footer band: nothing under the toolbar but copy buttons and links.
    const verbs = ['Dismiss', 'Save', FIND_PEOPLE]
    const outside = buttons().filter((b) => !toolbar().contains(b)).map((b) => (b.textContent ?? '').trim())
    expect(outside.filter((label) => verbs.includes(label))).toEqual([])
    // One column: the facts are on the Details tab, not beside it.
    expect(container.querySelector('[data-prospect-sidebar]')).toBeNull()
  })

  it('keeps every short fact on the Details tab, as text with its source', async () => {
    await render()
    await openTab('details')
    const body = text()
    for (const fact of ['giftwell.com', '201-500', 'San Francisco, California, United States', '2016', 'Series C', '$152.7M']) {
      expect(body, fact).toContain(fact)
    }
    // Read-only: no inputs, unlike the CRM's editable rows.
    expect(container.querySelector('input')).toBeNull()
    // Each fact keeps the page it was read from.
    expect(container.querySelector(`a[href="${SRC}"]`)).toBeTruthy()

    // Where it stands, and the words it was found with.
    expect(onThisList()).toContain('NowNew')
    await render({ entry: giftwell({ discovery_angle: 'gifting platforms' }) })
    expect(onThisList()).toContain('Found by searchinggifting platforms')
  })

  it('has the website as a link when the research has none, and never twice', async () => {
    await render({ entry: giftwell({ research: null }) })
    await openTab('details')
    const site = () => Array.from(container.querySelectorAll('a')).filter((a) => a.getAttribute('href') === 'https://giftwell.com')
    expect(text()).toContain('Websitegiftwell.com')
    expect(site()).toHaveLength(1)

    await render({ entry: giftwell({ research: { fields: { website: { value: 'https://giftwell.com', source_url: SRC, confidence: 'high' } } } }) })
    expect(text().match(/Website/g)).toHaveLength(1)
  })

  it('says where it stands on this list, and never "Contacts" before it is there', async () => {
    await render({ entry: giftwell({ stage: 'saved', published_at: null }) })
    await openTab('details')
    expect(onThisList()).toContain('Saved on this list')
    expect(onThisList()).not.toContain('Contacts')
    expect(button('Saved')?.disabled).toBe(true)

    await render({ entry: giftwell({ stage: 'saved', published_at: '2026-09-06T00:00:00Z' }) })
    expect(onThisList()).toContain('In your Contacts')
    expect(button('In Contacts')?.disabled).toBe(true)

    await render({ entry: giftwell({ stage: 'dismissed', dismissed_reason: 'too_small' }) })
    expect(onThisList()).toContain('Dismissed: too small')
    expect(button('Dismiss')).toBeUndefined()
  })

  it('opens the Contacts record once there is one', async () => {
    const onOpenInContacts = vi.fn()
    await render({ entry: giftwell({ stage: 'saved', published_at: '2026-09-06T00:00:00Z' }), onOpenInContacts })
    await click(button('Open in Contacts')!)
    expect(onOpenInContacts).toHaveBeenCalledTimes(1)
  })

  it('prints the verdict and the description once each', async () => {
    await render()
    const body = text()
    const rationale = 'Giftwell is a prime candidate because it is a B2B SaaS company with ~244 employees.'
    const blurb = 'Gifting and direct mail automation platform for revenue teams.'
    expect(body.split(rationale).length - 1, 'the why-fit appears exactly once').toBe(1)
    expect(body.split(blurb).length - 1, 'the one-liner appears exactly once').toBe(1)
    // The chip beside the name is the ONLY chip.
    expect(container.querySelectorAll('[data-fit-score]')).toHaveLength(1)
    expect(container.querySelector('[data-fit-score]')?.textContent).toBe('95match')
    expect(body).toContain('Why it fits')

    await openTab('details')
    const details = text()
    expect(details.split(rationale).length - 1, 'Details does not repeat the verdict').toBe(0)
    expect(details.split(blurb).length - 1, 'Details does not repeat the one-liner').toBe(0)
    // Nor the name and the domain as rows — the header carries them.
    expect(details).not.toMatch(/Name\s*Giftwell/)
    expect(details).not.toMatch(/Domain\s*giftwell\.com/)
  })

  it('lays the Details tab out as the CRM does: sections in order, a roster, chips', async () => {
    await render()
    await openTab('details')
    const details = text()
    const order = ['About', 'Size', 'Funding', 'Who runs it', 'What it offers', 'Technology', 'What’s new there']
    const positions = order.map((title) => details.indexOf(title))
    expect(positions.every((p) => p > -1), `every section present: ${positions}`).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)

    // Key people as a roster — name in the foreground weight, title beside it.
    const roster = Array.from(container.querySelectorAll('li')).map((li) =>
      Array.from(li.querySelectorAll('span')).map((span) => span.textContent),
    )
    expect(roster).toContainEqual(['Kurt Ravensby', 'Co-CEO and Co-Founder'])
    expect(roster).toContainEqual(['Paula Desrosiers', 'Chief Revenue Officer'])

    // The tech stack as chips, not a sentence — the card's trailing full stop
    // used to defeat the list check and render one long line.
    const chips = Array.from(container.querySelectorAll('.rounded-full.border.bg-muted\\/40')).map(
      (el) => el.textContent,
    )
    expect(chips).toContain('Salesforce')
    expect(chips).toContain('Apache Kafka')
    expect(chips).toContain('Kubernetes')

    // Status line and sources, exactly as the CRM tab has them.
    expect(details).toMatch(/^Overview.*Read (today|yesterday|\d+ days ago) from 1 page\./)
    expect(details).toContain('Read from')
    expect(details).toContain('About Giftwell')
  })

  it('keeps the signals on the overview too — the one section a seller reads first', async () => {
    await render()
    expect(text()).toContain('What’s new there')
    expect(text()).toContain('Ongoing focus on revenue intelligence tools as of June 2026.')
  })
})

describe('EntryPanel — People', () => {
  const PEOPLE = [
    person('p1', 'Kurt Ravensby', 'Co-CEO'),
    person('p2', 'Paula Desrosiers', 'Chief Revenue Officer', 'paula@giftwell.com'),
  ]

  it('counts them on the pill and previews them on the overview', async () => {
    await render({ people: PEOPLE })
    const pill = toolbar().querySelector('[data-prospect-tab="people"]')!
    expect(pill.textContent).toBe('People2')
    // The overview's People block, in the CRM's Recent Captures slot.
    expect(text()).toContain('Kurt Ravensby')
    expect(text()).toContain('Paula Desrosiers')
  })

  it('opens a person from the People tab', async () => {
    const onOpenPerson = vi.fn()
    await render({ people: PEOPLE, onOpenPerson })
    await openTab('people')
    const row = container.querySelector('[data-prospect-person-row="p2"]')!
    expect(row.textContent).toContain('Chief Revenue Officer')
    await click(row)
    expect(onOpenPerson).toHaveBeenCalledWith(PEOPLE[1])
  })

  it('shows five on the overview and the way to the rest', async () => {
    const six = Array.from({ length: 6 }, (_, i) => person(`p${i}`, `Person ${i}`, 'Partner'))
    await render({ people: six })
    expect(container.querySelectorAll('[data-prospect-person-row]')).toHaveLength(5)
    await click(button('See all 6')!)
    expect(container.querySelectorAll('[data-prospect-person-row]')).toHaveLength(6)
  })

  it('says on each row what stands in the way of writing to them', async () => {
    await render({
      noun: { one: 'studio', many: 'studios' },
      people: [
        person('p1', 'Kurt Ravensby', 'Co-CEO'),
        person('p2', 'Paula Desrosiers', 'CRO', 'paula@giftwell.com'),
        { ...person('p3', 'Ines Calder', 'CFO'), identity_state: 'needs_review' },
        { ...person('p4', 'Odell Marsh', 'COO'), stage: 'dismissed' },
        { ...person('p5', 'Wren Abara', 'CTO'), published_at: '2026-09-06T00:00:00Z' },
      ],
    })
    const fact = (id: string) => container.querySelector(`[data-prospect-person-row="${id}"]`)!.lastElementChild!.textContent
    expect(['p1', 'p2', 'p3', 'p4', 'p5'].map(fact)).toEqual(['No email', 'Email found', 'Check the studio', 'Dismissed', 'In Contacts'])
  })

  it('offers Find people when nobody has been found, and says so while searching', async () => {
    const onFindPeople = vi.fn()
    await render({ people: [], onFindPeople })
    await openTab('people')
    expect(text()).toContain('I haven’t looked for people at Giftwell yet.')
    // One door, with its price on it.
    const doors = buttons().filter((b) => (b.textContent ?? '').trim() === FIND_PEOPLE)
    expect(doors).toHaveLength(1)
    await click(doors[0])
    expect(onFindPeople).toHaveBeenCalledTimes(1)

    await render({ people: [], onFindPeople, findingPeople: true })
    const busy = button('Looking for people')
    expect(busy, 'the toolbar says the search is running').toBeTruthy()
    expect(busy!.disabled).toBe(true)
    expect(text()).toContain('I’m looking for people at Giftwell now.')
  })

  it('asks for more once some are found, and names no price when it costs nothing', async () => {
    await render({ people: PEOPLE, onFindPeople: () => {} })
    expect(button(`Find more people, about ${dollars(ESTIMATED_PEOPLE_CALL_DOLLARS)}`)).toBeTruthy()
    await render({ people: [], onFindPeople: () => {}, free: true })
    expect(button('Find people')).toBeTruthy()
    expect(toolbar().textContent).not.toContain('$')
  })

  it('withholds Find people from a dismissed or unresolved company', async () => {
    await render({ onFindPeople: () => {}, entry: giftwell({ stage: 'dismissed' }) })
    expect(buttons().some((b) => /^Find (more )?people/.test(b.textContent ?? ''))).toBe(false)
    await render({
      onFindPeople: () => {},
      entry: giftwell({ identity_state: 'unresolved', candidate: { name: 'Giftwell' } }),
    })
    expect(buttons().some((b) => /^Find (more )?people/.test(b.textContent ?? ''))).toBe(false)
  })
})

describe('EntryPanel — while the profile run is live', () => {
  it('says its site is being read, in the toolbar and on Details', async () => {
    const unscored = giftwell({
      fit_score: null,
      fit_rationale: 'Mid-market US B2B SaaS company with outbound sales motions.',
      candidate: { name: 'Giftwell', domain: 'giftwell.com' },
      research: { why_match: f('Mid-market US B2B SaaS company with outbound sales motions.') },
    })
    await render({ entry: unscored, onProfile: () => {}, profiling: true })
    const scoring = button('Scoring')
    expect(scoring).toBeTruthy()
    expect(scoring!.disabled).toBe(true)
    await openTab('details')
    expect(text()).toContain('I’m reading its site now.')

    // A company that already has its score is not being read by a run that is
    // scoring the others.
    await render({ onProfile: () => {}, profiling: true })
    expect(button('Scoring')).toBeUndefined()
    expect(text()).not.toContain('I’m reading its site now')
  })

  it('says when the score comes, while there is no reason to show yet', async () => {
    await render({ entry: giftwell({ fit_score: null, fit_rationale: null }), profiling: true })
    expect(text()).toContain('I’m reading its site now. The score comes when I’m done.')
  })
})

describe('EntryPanel — a person, in the contact panel’s plan', () => {
  it('draws Overview and Details, with the verbs in the toolbar', async () => {
    const dana = person('p1', 'Dana Reyes', 'VP of Revenue Operations', 'dana@giftwell.com')
    await render({ entry: dana, onAddToSequence: () => {}, parentName: 'Giftwell' })
    expect(tabPills()).toEqual(['overview', 'details'])
    for (const label of ['Add to a sequence', 'Dismiss', 'Save']) {
      expect(toolbar().contains(button(label)!), `${label} is a toolbar verb`).toBe(true)
    }
    // Whether they work there is answered in words.
    expect(container.querySelector('[data-prospect-identity="anchored"]')?.textContent).toBe('Yes. Named on the business’s own site.')
    expect(container.querySelector('h1')?.textContent).toBe('Dana Reyes')

    await openTab('details')
    expect(text()).toContain('JobVP of Revenue Operations')
    expect(text()).toContain('Giftwell')
    expect(text()).toContain('Emaildana@giftwell.com')
    expect(onThisList()).toContain('NowNew')
  })

  it('names the company row after what the list is of', async () => {
    const dana = person('p1', 'Dana Reyes', 'Principal')
    await render({ entry: dana, parentName: 'Giftwell', noun: { one: 'studio', many: 'studios' } })
    await openTab('details')
    expect(text()).toContain('StudioGiftwell')
  })

  it('asks the needs_review question in a band under the toolbar, beside the evidence', async () => {
    const held = person('p1', 'Dana Reyes', 'VP of Revenue Operations')
    await render({
      entry: { ...held, identity_state: 'needs_review', stage: 'saved', published_at: null },
      parentName: 'Giftwell',
    })
    expect(container.querySelector('[data-unverified-confirm]')).toBeNull()
    await click(button('Add anyway')!)
    const band = container.querySelector('[data-unverified-confirm]')!
    expect(band).toBeTruthy()
    expect(band.textContent).toContain(NEEDS_CHECK_TEXT)
    // The band holds the answer, and "Works there" is still on screen.
    expect(button('Cancel', band)).toBeTruthy()
    expect(button('Add to Contacts', band)).toBeTruthy()
    expect(container.querySelector('[data-prospect-identity="needs_review"]')?.textContent).toBe(NEEDS_CHECK_TEXT)
  })
})

/**
 * "1 found, already in this list" in the panel — with the row it duplicates
 * and the account that row sits under, as a link. The Solenne Ventures case: the
 * real firm's row read as if nobody had been found while its partners sat under a
 * ghost row of the same name at a parked domain.
 */
describe('EntryPanel — people found, none kept', () => {
  const ghost = entry({
    id: 'ghost',
    candidate: { name: 'Solenne Ventures', domain: 'solenneventures.net' },
    fit_score: 80,
  })
  const tom = entry({
    id: 'entry-theo',
    kind: 'person',
    parent_entry_id: 'ghost',
    candidate_key: 'linkedin.com/in/theo-sandford',
    candidate: { name: 'Theo Sandford', title: 'Operating Partner', domain: 'solenneventures.net' },
    stage: 'saved',
  })
  const byId: Record<string, ProspectListEntryRow> = { ghost, 'entry-theo': tom }
  const lookupEntry = (id: string) => byId[id]

  const solenne = () =>
    giftwell({
      id: 'real',
      candidate: {
        name: 'Solenne Ventures',
        domain: 'solennevc.co',
        one_liner: 'Operator-led VC investing in AI-native enterprise software workflows.',
        account_card_at: '2026-09-07T02:20:50.060Z',
        people_searched_at: '2026-09-07T12:44:30.658Z',
        people_search: {
          at: '2026-09-07T12:44:30.658Z',
          found: 1,
          added: 0,
          known: [{ name: 'Theo Sandford', by: 'this_list', ref_id: 'entry-theo' }],
          capped: 0,
          invalid: 0,
        },
      },
    })

  it('says what the search saw on the overview, and opens the duplicate', async () => {
    const onOpenEntry = vi.fn()
    await render({ entry: solenne(), people: [], lookupEntry, onOpenEntry, onFindPeople: () => {} })
    const note = container.querySelector('[data-prospect-people-known]')!
    expect(note, 'the overview states what the search saw').toBeTruthy()
    const said = (note.textContent ?? '').replace(/\s+/g, ' ')
    expect(said).toContain('1 found, already in this list')
    expect(said).toContain('Theo Sandford')
    expect(said).toContain('under Solenne Ventures (solenneventures.net)')
    expect(text()).not.toContain('None found yet')

    await click(container.querySelector('[data-prospect-known-person="entry-theo"]')!)
    expect(onOpenEntry).toHaveBeenCalledWith(tom)
  })

  it('leads the People tab with it and says a retry finds the same people', async () => {
    await render({ entry: solenne(), people: [], lookupEntry, onFindPeople: () => {} })
    await openTab('people')
    expect(text()).toContain('1 found, already in this list')
    expect(text()).toContain('Looking again finds the same people and costs the same.')
    // Still the user's call.
    expect(button(FIND_PEOPLE)?.disabled).toBe(false)
  })

  it('names the person without a link when the page cannot resolve the row', async () => {
    await render({ entry: solenne(), people: [] })
    const note = container.querySelector('[data-prospect-people-known]')!
    expect(note.textContent).toContain('Theo Sandford')
    expect(note.textContent).toContain('already in this list')
    expect(container.querySelector('[data-prospect-known-person]')).toBeNull()
  })

  it('falls back to "None found yet" when nothing was searched, or people sit beneath', async () => {
    await render({ people: [] })
    expect(text()).toContain('None found yet')
    await render({ entry: solenne(), people: [person('p1', 'Someone Else', 'Partner')] })
    expect(container.querySelector('[data-prospect-people-known]')).toBeNull()
  })
})

// Liam, 11-23: "I want to put it back in the header of the pages but make it
// look really nice and clean like linear does … it should start to the far
// left": in a card too, the tabs are the toolbar's, from the far left, and the
// card's header holds none of them.
describe('EntryPanel — its tabs on the toolbar, in a card too', () => {
  it('a tablist from the far left, People counted, none in the header; a press switches the tab', async () => {
    const right = document.createElement('div')
    document.body.appendChild(right)
    try {
      await act(async () => {
        root.render(
          <CardHeaderSlotsProvider value={{ left: null, right }}>
            <WindowPropertiesProvider>
              <EntryPanel entry={giftwell()} people={[person('p1', 'Kurt Ravensby', 'Co-CEO')]} onSave={() => {}} onDismiss={() => {}} />
            </WindowPropertiesProvider>
          </CardHeaderSlotsProvider>,
        )
      })
      expect(right.querySelector('[role="tablist"]')).toBeNull()
      // The verbs stay on the panel too: a page's Properties button never takes them.
      expect(toolbar().contains(button('Save')!)).toBe(true)
      expect(toolbar().className).toContain('px-2.5')
      const tabs = toolbar().querySelector<HTMLElement>('[role="tablist"]')!
      expect(Array.from(tabs.querySelectorAll('[data-prospect-tab]')).map((b) => b.textContent)).toEqual(['Overview', 'Details', 'People1'])
      expect(tabs.querySelector('[data-prospect-tab="overview"]')!.getAttribute('aria-selected')).toBe('true')
      await click(tabs.querySelector('[data-prospect-tab="people"]')!)
      expect(tabs.querySelector('[data-prospect-tab="people"]')!.getAttribute('aria-selected')).toBe('true')
      expect(text()).toContain('Kurt Ravensby')
    } finally {
      right.remove()
    }
  })
})

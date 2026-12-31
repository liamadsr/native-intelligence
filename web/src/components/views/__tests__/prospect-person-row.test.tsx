// @vitest-environment jsdom
/**
 * The prospect PERSON row (§10, "People tab: checkbox, name, title, company,
 * email state, source link, status chip").
 *
 * WHY IT IS A SEPARATE BODY from the company row, pinned here rather than
 * argued in a comment: a person has no domain, no fit tier (fit lives on the
 * account it hangs off) and two facts a company row has no slot for — whether
 * we could verify the employer, and whether we have an email. Rendering one
 * through the other's layout produces a company list with holes in it.
 *
 * THE FOUR THINGS THIS SUITE DEFENDS:
 *
 * 1. **The name is never empty.** name → title → candidate_key → a literal.
 *    A person entry's title is a better fallback than its key, because the key
 *    is a linkedin slug or an email: unique and unreadable as a heading.
 *
 * 2. **The company is always named.** `company_id` is NULL on a person by
 *    construction (248's CHECK) and the shared views select carries no join,
 *    so the name is DENORMALISED into `candidate.company_name` at insert. If
 *    that ever stops being written, this test fails rather than the People tab
 *    quietly becoming a list of strangers.
 *
 * 3. **`needs_review` says "Check the hotel"**, in the list's own word for its
 *    businesses, with the reason on hover. It is the Devin Marsh namesake
 *    failure at 20x scale and the row must surface it.
 *
 * 4. **Save is the list; the identity check is asked on the way to Contacts.**
 *    An unchecked person saves like anyone else, and adding them to Contacts is
 *    a press of its own, "Add anyway". A hover button that quietly waived that
 *    check would be the namesake failure with a nicer interface.
 *
 * 5. **Add to a sequence is offered only to a person with an email**, and **the
 *    sequence chip is DERIVED** from a map the page publishes, never a column,
 *    so it cannot claim a membership a sequence edit elsewhere has already
 *    ended.
 *
 * The email ADDRESS is a hover answer (the row only says there is one), and the
 * LinkedIn link is in the panel beside the list.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import {
  EntityRow,
  getTitle,
  publishProspectSequenced,
  PROSPECT_ENTRY_ACTION_EVENT,
  type ProspectEntryActionDetail,
} from '@/components/views/list/entity-row'
import { IDLE_ACTIVITY, ProspectListActivityContext } from '@/lib/prospecting/list-activity'
import { NEEDS_CHECK_TEXT } from '@/lib/prospecting/words'
import { DEFAULT_DISPLAY_PROPERTIES } from '@/lib/views/types'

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
  // The store is module-level, so a map left behind would leak a chip onto the
  // next test's rows — exactly the failure the page's own unmount clear
  // prevents in production.
  act(() => publishProspectSequenced({}))
})

function person(overrides: Record<string, unknown> = {}) {
  return {
    id: 'person-1',
    list_id: 'list-1',
    kind: 'person',
    parent_entry_id: 'entry-1',
    candidate_key: 'linkedin.com/in/dana-reyes',
    candidate: {
      name: 'Dana Reyes',
      title: 'VP of Revenue Operations',
      domain: 'quillfort.ai',
      company_name: 'Quillfort Security',
      linkedin_url: 'linkedin.com/in/dana-reyes',
      email: null,
      found_via: 'synthesized',
    },
    stage: 'discovered',
    identity_state: 'anchored',
    fit_tier: null,
    fit_signals: [],
    research: null,
    ...overrides,
  }
}

async function render(
  item: Record<string, unknown>,
  displayProperties: string[] = DEFAULT_DISPLAY_PROPERTIES.prospect_list_entry,
) {
  await act(async () => {
    root.render(
      <EntityRow
        item={item}
        entityType="prospect_list_entry"
        displayProperties={displayProperties}
        isSelected={false}
        onItemSelect={() => {}}
      />,
    )
  })
}

function text(): string {
  return (container.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function name(): string {
  return container.querySelector('[data-prospect-name]')?.textContent?.trim() ?? ''
}

describe('prospect person row — identity', () => {
  it('renders name, title and the parent company', async () => {
    await render(person())
    expect(name()).toBe('Dana Reyes')
    const rendered = text()
    expect(rendered).toContain('VP of Revenue Operations')
    expect(rendered).toContain('Quillfort Security')
  })

  it('leaves the company out when nested under it', async () => {
    await act(async () => {
      root.render(
        <EntityRow
          item={person()}
          entityType="prospect_list_entry"
          displayProperties={DEFAULT_DISPLAY_PROPERTIES.prospect_list_entry}
          isSelected={false}
          onItemSelect={() => {}}
          depth={1}
        />,
      )
    })
    expect(name()).toBe('Dana Reyes')
    expect(text()).not.toContain('Quillfort Security')
  })

  it('falls back to the TITLE before the key when the name is missing', async () => {
    await render(
      person({ candidate: { title: 'Head of Sales', domain: 'acme.com', company_name: 'Acme' } }),
    )
    // Not the linkedin slug — a key is unique and unreadable.
    expect(name()).toBe('Head of Sales')
  })

  it('is NEVER empty, even with an empty candidate blob', async () => {
    await render(person({ candidate: {}, candidate_key: '' }))
    expect(name()).toBe('Unknown person')
    expect(name().length).toBeGreaterThan(0)
  })

  it('falls back to the anchor domain when company_name was not denormalised', async () => {
    // The domain IS a real answer: it is the site the search was restricted to.
    await render(
      person({
        candidate: { name: 'Dana Reyes', title: 'VP RevOps', domain: 'quillfort.ai' },
      }),
    )
    expect(text()).toContain('quillfort.ai')
  })

  it('getTitle agrees with the row for a person', async () => {
    expect(getTitle('prospect_list_entry', person())).toBe('Dana Reyes')
    expect(
      getTitle('prospect_list_entry', person({ candidate: { title: 'Head of Sales' } })),
    ).toBe('Head of Sales')
  })
})

describe('prospect person row — the two person-only facts', () => {
  it('says there is an email, and puts the address on its title', async () => {
    // The state is what predicts whether a sequence can take this person; the
    // address is forty characters nobody reads at 40px, so it is a hover answer.
    await render(person())
    expect(container.querySelector('[data-prospect-email]')).toBeNull()
    expect(text()).not.toContain('Email')

    await render(person({ candidate: { ...person().candidate, email: 'dana@quillfort.ai' } }))
    const present = container.querySelector('[data-prospect-email="present"]')!
    expect(present.textContent).toBe('Email')
    expect(present.getAttribute('title')).toBe('dana@quillfort.ai')
    expect(text()).not.toContain('dana@quillfort.ai')
  })

  it('asks to check a needs_review person, in the list’s own word, with the reason on hover', async () => {
    const item = person({ identity_state: 'needs_review' })
    await render(item)
    const chip = () => container.querySelector('[data-prospect-needs-check]')!
    expect(chip().textContent).toBe('Check the business')
    expect(chip().getAttribute('title')).toBe(NEEDS_CHECK_TEXT)

    await act(async () => {
      root.render(
        <ProspectListActivityContext.Provider value={{ ...IDLE_ACTIVITY, noun: { one: 'hotel', many: 'hotels' } }}>
          <EntityRow
            item={item}
            entityType="prospect_list_entry"
            displayProperties={DEFAULT_DISPLAY_PROPERTIES.prospect_list_entry}
            isSelected={false}
            onItemSelect={() => {}}
          />
        </ProspectListActivityContext.Provider>,
      )
    })
    expect(chip().textContent).toBe('Check the hotel')
  })

  it('does not flag an anchored person', async () => {
    await render(person())
    expect(text()).not.toContain('Check the')
  })

  it('does NOT carry the LinkedIn link — the entry panel owns it', async () => {
    // One more 20px icon per row, on a row whose name and title were already
    // fighting for width. The panel beside the list has room for a real,
    // labelled link; the row does not.
    await render(person())
    expect(container.querySelector('a[href*="linkedin"]')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
  })
})

/** Every action the row can state, captured through the PUBLIC event. */
function recordActions(): { seen: ProspectEntryActionDetail[]; stop: () => void } {
  const seen: ProspectEntryActionDetail[] = []
  const onAction = (e: Event) => seen.push((e as CustomEvent<ProspectEntryActionDetail>).detail)
  window.addEventListener(PROSPECT_ENTRY_ACTION_EVENT, onAction)
  return { seen, stop: () => window.removeEventListener(PROSPECT_ENTRY_ACTION_EVENT, onAction) }
}

function byLabel(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.getAttribute('aria-label') === label,
  )
}

function byText(label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label,
  )
}

describe('prospect person row — actions', () => {
  it('saves an anchored person on the click — no confirm, no flag', async () => {
    const rec = recordActions()
    await render(person())
    const save = byLabel('Save')
    expect(save).toBeTruthy()
    await act(async () => {
      save!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    rec.stop()
    expect(rec.seen).toEqual([{ action: 'save', entryIds: ['person-1'] }])
  })

  it('saves a needs_review person like anyone else — Save is the list, and the gate is asked at publish time', async () => {
    // Save keeps them on the list (migration 259); nothing reaches the CRM
    // until the list is published, which is where the namesake gate lives.
    const rec = recordActions()
    await render(person({ identity_state: 'needs_review' }))
    await act(async () => {
      byLabel('Save')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    rec.stop()
    expect(rec.seen).toEqual([{ action: 'save', entryIds: ['person-1'] }])
    expect(text()).not.toContain('Add anyway')
  })

  it('offers Add anyway on a SAVED, unpublished, unverified person — sending confirmUnverified for that ONE id', async () => {
    // "Add to Contacts" leaves this person out. The way past it is per row,
    // says what could not be proven, and adds just them.
    const rec = recordActions()
    await render(person({ identity_state: 'needs_review', stage: 'saved', published_at: null }))
    expect(byText('Add anyway')!.getAttribute('title')).toBe(NEEDS_CHECK_TEXT)
    await act(async () => {
      byText('Add anyway')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    rec.stop()
    expect(rec.seen).toEqual([
      { action: 'save', entryIds: ['person-1'], confirmUnverified: true },
    ])
  })

  it('withholds Add anyway once the person is published — and while they are not saved', async () => {
    await render(
      person({
        identity_state: 'needs_review',
        stage: 'saved',
        published_at: '2026-09-06T00:00:00Z',
        contact_id: 'contact-1',
      }),
    )
    expect(text()).not.toContain('Add anyway')
    await render(person({ identity_state: 'needs_review' }))
    expect(text()).not.toContain('Add anyway')
  })

  it('does not offer Save on an already-saved person', async () => {
    await render(person({ stage: 'saved', contact_id: 'contact-1' }))
    expect(byLabel('Save')).toBeUndefined()
  })
})

describe('prospect person row — add to sequence', () => {
  it('states the intent for a person who has an email', async () => {
    const rec = recordActions()
    await render(person({ candidate: { ...person().candidate, email: 'dana@quillfort.ai' } }))
    const add = byLabel('Add to a sequence')
    expect(add).toBeTruthy()
    await act(async () => {
      add!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    rec.stop()
    expect(rec.seen).toEqual([{ action: 'sequence', entryIds: ['person-1'] }])
  })

  it('is not offered when there is no email', async () => {
    // Sequences send email, so a press here could only ever report `no_email`
    // afterwards. The reason is in the panel beside the list.
    await render(person())
    expect(byLabel('Add to a sequence')).toBeUndefined()
    expect(byLabel('Dismiss')).toBeTruthy()
  })

  it('withholds it once the person is already in a sequence', async () => {
    await act(async () => {
      publishProspectSequenced({
        'contact-1': { status: 'active', sequence_id: 'seq-1', sequence_name: 'Q4 outbound' },
      })
    })
    await render(
      person({
        stage: 'saved',
        contact_id: 'contact-1',
        candidate: { ...person().candidate, email: 'dana@quillfort.ai' },
      }),
    )
    expect(byLabel('Add to a sequence')).toBeUndefined()
  })
})

describe('prospect person row — the Sequenced chip', () => {
  it('renders nothing for a person in no sequence', async () => {
    await render(person({ stage: 'saved', contact_id: 'contact-1' }))
    expect(container.querySelector('[data-prospect-sequenced]')).toBeNull()
  })

  it('renders from the published map, keyed on contact_id', async () => {
    await act(async () => {
      publishProspectSequenced({
        'contact-1': { status: 'active', sequence_id: 'seq-1', sequence_name: 'Q4 outbound' },
      })
    })
    await render(person({ stage: 'saved', contact_id: 'contact-1' }))
    const chip = container.querySelector('[data-prospect-sequenced="active"]')
    expect(chip?.textContent).toBe('In a sequence')
    expect(chip?.getAttribute('title')).toBe('Q4 outbound')
  })

  it('says EXITED out loud', async () => {
    await act(async () => {
      publishProspectSequenced({
        'contact-1': { status: 'exited', sequence_id: 'seq-1', sequence_name: 'Q4 outbound' },
      })
    })
    await render(person({ stage: 'saved', contact_id: 'contact-1' }))
    expect(
      container.querySelector('[data-prospect-sequenced="exited"]')?.textContent,
    ).toBe('Finished a sequence')
  })

  it('cannot appear on an UNSAVED candidate — there is no contact to enroll', async () => {
    await act(async () => {
      publishProspectSequenced({
        'contact-1': { status: 'active', sequence_id: 'seq-1', sequence_name: 'Q4 outbound' },
      })
    })
    await render(person({ contact_id: null }))
    expect(container.querySelector('[data-prospect-sequenced]')).toBeNull()
  })

  it('repaints a mounted row when the map is republished', async () => {
    await render(person({ stage: 'saved', contact_id: 'contact-1' }))
    expect(container.querySelector('[data-prospect-sequenced]')).toBeNull()
    await act(async () => {
      publishProspectSequenced({
        'contact-1': { status: 'active', sequence_id: 'seq-1', sequence_name: 'Q4 outbound' },
      })
    })
    expect(container.querySelector('[data-prospect-sequenced="active"]')).toBeTruthy()
  })
})

describe('prospect person row — dismissal', () => {

  it('dismisses through the same event the company row uses', async () => {
    const seen: ProspectEntryActionDetail[] = []
    const onAction = (e: Event) =>
      seen.push((e as CustomEvent<ProspectEntryActionDetail>).detail)
    window.addEventListener(PROSPECT_ENTRY_ACTION_EVENT, onAction)

    await render(person())
    const dismiss = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Dismiss',
    )
    expect(dismiss).toBeTruthy()
    await act(async () => {
      dismiss!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    window.removeEventListener(PROSPECT_ENTRY_ACTION_EVENT, onAction)
    expect(seen).toEqual([{ action: 'dismiss', entryIds: ['person-1'] }])
  })

  it('does not offer Dismiss on an already-dismissed person', async () => {
    await render(person({ stage: 'dismissed' }))
    const dismiss = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Dismiss',
    )
    expect(dismiss).toBeUndefined()
  })

  it('renders no fit chip — fit lives on the account, not the person', async () => {
    await render(person())
    expect(container.querySelector('[data-fit-tier]')).toBeNull()
  })
})

/**
 * Registration invariants for the 'lead' views kind (the Leads page, migration
 * 743): its page reads its own rows (/api/account/leads), so there is no detail
 * endpoint; one list, grouped by whose turn it is.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_DISPLAY_PROPERTIES, DISPLAY_PROPERTIES, FIELD_CATEGORIES, FILTERABLE_FIELDS } from '@/lib/views/types'
import { ENTITY_ENDPOINTS } from '@/lib/views/entity-endpoints'
import { LEAD_GROUPS } from '@/lib/leads/types'

describe('lead views registration', () => {
  it('default display properties exist, the clock among them', () => {
    const declared = new Set(DISPLAY_PROPERTIES.lead.map((d) => d.field))
    for (const field of DEFAULT_DISPLAY_PROPERTIES.lead) expect(declared.has(field), field).toBe(true)
    expect(DEFAULT_DISPLAY_PROPERTIES.lead).toEqual(expect.arrayContaining(['source', 'clock']))
  })
  it('every categorised field is a filterable one', () => {
    const filterable = new Set(FILTERABLE_FIELDS.lead.map((x) => x.field))
    for (const cat of FIELD_CATEGORIES.lead) for (const field of cat.fields) expect(filterable.has(field), field).toBe(true)
  })
  it('has no detail endpoint, and the groups are in the page’s order', () => {
    expect(ENTITY_ENDPOINTS.lead({ id: 'c-1' } as never)).toBeNull()
    expect([...LEAD_GROUPS]).toEqual(['yours', 'theirs', 'booked', 'closed'])
  })
})

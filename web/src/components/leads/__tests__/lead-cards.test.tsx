// @vitest-environment jsdom
/** "Is this the same person?": nothing is joined until the person says so. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const openEntity = vi.hoisted(() => vi.fn())
vi.mock('@/lib/entities/actions', () => ({ openEntity }))
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { LeadBookedCard, SamePersonCard } from '../lead-cards'
import type { LeadDetail } from '@/lib/leads/types'

const detail = { source: 'form', later_sources: [], group: 'yours', booking: null, maybe_same_as: { id: 'c-old', name: 'Marcus Bell', evidence: ['In Contacts: (917) 555-0100'] } } as unknown as LeadDetail
let host: HTMLDivElement
let root: Root
const calls: Array<[string, string, unknown]> = []
beforeEach(() => {
  calls.length = 0
  openEntity.mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => (calls.push([init.method!, url, JSON.parse(String(init.body))]), { ok: true, json: async () => ({ lead: { ...detail, maybe_same_as: null } }) })))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const press = (label: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!.click())

it('yes joins this one into the contact already there, and opens it', async () => {
  act(() => root.render(<SamePersonCard contactId="c-new" name="Marcus Bell" lead={detail} onLead={vi.fn()} />))
  expect(calls).toEqual([])
  await press('Yes, same person')
  expect(calls).toEqual([['POST', '/api/account/contacts/c-old/merge', { source_id: 'c-new' }]])
  expect(openEntity).toHaveBeenCalledWith({ type: 'contact', id: 'c-old', label: 'Marcus Bell' })
})

it('no keeps both, and is not asked again', async () => {
  const onLead = vi.fn()
  act(() => root.render(<SamePersonCard contactId="c-new" name="Marcus Bell" lead={detail} onLead={onLead} />))
  await press('No, keep them apart')
  expect(calls).toEqual([['PATCH', '/api/account/leads/c-new', { maybe_same_as: null }]])
  expect(onLead).toHaveBeenCalledWith(expect.objectContaining({ maybe_same_as: null }))
})

it('a booking has nothing to press', () => {
  act(() => root.render(<LeadBookedCard name="Helen Osei" lead={{ ...detail, group: 'booked', booking: { at: '2027-01-02T15:00:00Z', what: 'Two rugs', new: true } }} />))
  expect(host.textContent).toContain('Nothing to answer.')
  expect(host.querySelectorAll('button')).toHaveLength(0)
})

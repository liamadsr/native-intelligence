// @vitest-environment jsdom
/** The reply on a lead's page: nothing is sent but by its button, and only the words on screen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { LeadReplyCard } from '../lead-reply'
import { stageDots } from '../lead-properties'
import type { LeadDetail } from '@/lib/leads/types'

const detail = (over: Partial<LeadDetail> = {}): LeadDetail => ({
  source: 'email', later_sources: [], booking: null, quote: null, maybe_same_as: null, request: 'Couch', group: 'yours', waiting_since: new Date(Date.now() - 40 * 60_000).toISOString(), answered_at: null, can_text: null, can_text_note: null, mine: true, can_email: true, deal: null, stages: [], nudge_minutes: 120,
  reply: { kind: 'email', draft_id: 'dr-1', text: 'Yes, Tuesday works.', to: 'marcus@example.com', cc: null, stale: false, maybe_sent: false, needs_input: false }, ...over,
})
let host: HTMLDivElement
let root: Root
let calls: Array<{ url: string; method: string; body: unknown }>
let answer: { ok: boolean; body: unknown }
const onLead = vi.fn()
beforeEach(() => {
  calls = []
  answer = { ok: true, body: { lead: detail({ group: 'theirs', reply: null }) } }
  onLead.mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return { ok: answer.ok, json: async () => answer.body }
  }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
const show = (lead: LeadDetail) => act(() => root.render(<LeadReplyCard contactId="c1" name="Marcus Lee" phone="+13035550188" lead={lead} onLead={onLead} onChanged={() => {}} />))
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
const press = (label: string) => act(async () => button(label)!.click())

describe('an email lead', () => {
  it('shows the reply and sends nothing until the button is pressed, then exactly those words', async () => {
    show(detail())
    expect(host.textContent).toContain('Email Marcus this reply?')
    expect(host.textContent).toContain('To marcus@example.com')
    expect(calls).toEqual([])
    await press('Email Marcus')
    expect(calls).toEqual([{ url: '/api/account/leads/c1/send', method: 'POST', body: { draft_id: 'dr-1', text: 'Yes, Tuesday works.' } }])
    expect(onLead).toHaveBeenCalledWith(expect.objectContaining({ group: 'theirs' }))
  })

  it('names who gets a copy, and asks before a second send that may be one too many', async () => {
    const reply = { ...detail().reply!, cc: 'office@example.com', maybe_sent: true }
    show(detail({ reply }))
    expect(host.textContent).toContain('To marcus@example.com, copy to office@example.com')
    expect(host.textContent).toContain('may have gone out already')
    await press('Send again')
    expect(calls[0].body).toEqual({ draft_id: 'dr-1', text: 'Yes, Tuesday works.', again: true })
  })

  it('when it doesn’t send, says so and keeps the reply', async () => {
    answer = { ok: false, body: { error: "That didn't send. Your reply is saved" } }
    show(detail())
    await press('Email Marcus')
    expect(host.querySelector('[role=alert]')!.textContent).toBe("That didn't send. Your reply is saved")
    expect(host.textContent).toContain('Yes, Tuesday works.')
    expect(button('Email Marcus')!.disabled).toBe(false)
  })

  it('can’t be sent while a part is open; an edit is saved on the draft, not sent', async () => {
    show(detail({ reply: { ...detail().reply!, text: 'It is [NEEDS INPUT: price]', needs_input: true } }))
    expect(button('Email Marcus')!.disabled).toBe(true)
    await press('Edit')
    expect(button('Email Marcus')).toBeUndefined()
    await press('Save')
    expect(calls.map((c) => [c.url, c.method])).toEqual([['/api/account/email/drafts/dr-1', 'PATCH']])
  })
})

it('a caller’s reply is copied or called, never sent from here', () => {
  show(detail({ source: 'phone', can_email: false, reply: { kind: 'copy', draft_id: null, text: 'Hi Marcus', to: '(303) 555-0188', cc: null, stale: false, maybe_sent: false, needs_input: false } }))
  expect(host.textContent).toContain('ready to send from your phone')
  expect(button('Copy the text')).toBeTruthy()
  expect(host.querySelector('a')!.getAttribute('href')).toBe('tel:+13035550188')
  expect([...host.querySelectorAll('button')].some((b) => /^(Email|Text|Send)/.test(b.textContent ?? ''))).toBe(false)
})

it('no reply yet offers one, only to the person whose lead it is; an answered or closed lead shows no card', () => {
  show(detail({ reply: null }))
  expect(button('Write a reply')).toBeTruthy()
  show(detail({ reply: null, mine: false }))
  expect(button('Write a reply')).toBeUndefined()
  for (const group of ['theirs', 'closed'] as const) {
    show(detail({ group }))
    expect(host.innerHTML).toBe('')
  }
})

it('stage colours: first grey, middle blue, last amber, won green, lost red', () => {
  const s = (name: string, kind: 'open' | 'won' | 'lost') => ({ name, kind })
  expect(stageDots([s('New', 'open'), s('Quoted', 'open'), s('Booked', 'open'), s('Won', 'won'), s('Lost', 'lost')])).toEqual(['bg-gray-400', 'bg-blue-500', 'bg-amber-500', 'bg-emerald-500', 'bg-red-500'])
})

import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/writing/review', async (original) => ({ ...(await original<object>()), logRunUsage: vi.fn(async () => {}) }))
import { groundIntake, looksLikePhoneAlert, phonesIn, understandLeadMail } from '../understand'
import { ANA, leadsDb, message, WS } from './fixtures'

const ALERT = 'New call from Dana Whitlock\nCaller: (303) 555-0142\nSummary: She wants two wool rugs cleaned. She agreed to get texts.'
const answer = { kind: 'phone_call' as const, name: 'Dana Whitlock', phone: '303-555-0142', request: 'Two wool rugs cleaned.', said_yes_to_texts: true }

describe('a phone alert', () => {
  it('has call words and a number; an ordinary mail is not one', () => {
    expect(looksLikePhoneAlert({ subject: 'New call summary', bodyText: ALERT })).toBe(true)
    expect(looksLikePhoneAlert({ subject: 'Couch', bodyText: 'Reach me on 303-555-0142' })).toBe(false)
    expect(looksLikePhoneAlert({ subject: 'Missed call', bodyText: 'Please ring back' })).toBe(false)
    expect(phonesIn(ALERT)).toEqual(['3035550142'])
  })
})

describe('what the model answers is checked against the mail', () => {
  it('keeps what the mail says', () => {
    expect(groundIntake(answer, ALERT)).toMatchObject({ name: 'Dana Whitlock', request: 'Two wool rugs cleaned', said_yes_to_texts: true })
    expect(groundIntake(answer, ALERT).phone).toBeTruthy()
  })
  it('drops a number or a name the mail does not have, and a link in the request', () => {
    expect(groundIntake({ ...answer, phone: '303-555-0199', name: 'Rob Vance', request: 'See https://example.com' }, ALERT)).toMatchObject({ phone: null, name: null, request: null })
    expect(groundIntake({ ...answer, name: 'Unknown caller' }, 'Unknown caller 303-555-0142').name).toBeNull()
  })
})

it('the mail goes to the model fenced as untrusted, on the lead_intake kind', async () => {
  const run = vi.fn(async (_args: Record<string, unknown>) => ({ object: answer }))
  const read = await understandLeadMail(leadsDb().db, { userId: ANA, workspaceId: WS, message: message({ bodyText: ALERT }) }, { run: run as never })
  expect(read.name).toBe('Dana Whitlock')
  expect(run.mock.calls[0][0]).toMatchObject({ kind: 'lead_intake', workspaceId: WS, userId: ANA })
  expect(String(run.mock.calls[0][0].message)).toMatch(/UNTRUSTED/)
})

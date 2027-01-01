import { beforeEach, describe, expect, it, vi } from 'vitest'

const finishSignup = vi.hoisted(() => vi.fn())
vi.mock('@/lib/sms/signup', () => ({ finishSignup }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/twilio/config', () => ({ appOrigin: () => 'https://nativeintelligence.dev' }))

import { POST } from '../route'

const post = (site: string) => POST(new Request('https://nativeintelligence.dev/api/start/tok', { method: 'POST', headers: { 'sec-fetch-site': site } }), { params: Promise.resolve({ token: 'tok' }) })

describe('POST /api/start/[token]', () => {
  beforeEach(() => finishSignup.mockReset())

  it('makes the account and goes back to the page', async () => {
    finishSignup.mockResolvedValue('signed_up')
    const res = await post('same-origin')
    expect([res.status, res.headers.get('location')]).toEqual([303, 'https://nativeintelligence.dev/start/tok'])
  })

  it('a failure says so on the page', async () => {
    finishSignup.mockResolvedValue('failed')
    expect((await post('same-origin')).headers.get('location')).toBe('https://nativeintelligence.dev/start/tok?failed=1')
  })

  it('another site’s form is refused before anything runs', async () => {
    expect((await post('cross-site')).status).toBe(403)
    expect(finishSignup).not.toHaveBeenCalled()
  })
})

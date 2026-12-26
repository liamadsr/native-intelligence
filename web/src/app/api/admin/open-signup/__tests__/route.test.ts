/** PATCH /api/admin/open-signup: admins only, a real boolean only, and it says so when nothing changed. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ requireAdmin: vi.fn(), update: vi.fn(), answer: { data: null as unknown, error: null as unknown } }))
vi.mock('@/lib/admin', () => ({ requireAdmin: hoisted.requireAdmin }))
vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: () => ({
      update: (values: unknown) => {
        hoisted.update(values)
        return { eq: () => ({ select: () => ({ maybeSingle: async () => hoisted.answer }) }) }
      },
    }),
  }),
}))

import { PATCH } from '../route'

const patch = (body: unknown) => PATCH(new Request('https://nativeintelligence.dev/api/admin/open-signup', { method: 'PATCH', body: JSON.stringify(body) }))

beforeEach(() => {
  hoisted.requireAdmin.mockReset().mockResolvedValue({ id: 'admin-1' })
  hoisted.update.mockReset()
  hoisted.answer = { data: { enabled: true }, error: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('PATCH /api/admin/open-signup', () => {
  it('refuses anyone who is not an admin', async () => {
    hoisted.requireAdmin.mockRejectedValue(new Response(null, { status: 401 }))
    expect((await patch({ enabled: true })).status).toBe(401)
    expect(hoisted.update).not.toHaveBeenCalled()
  })

  it('switches it, and records who did', async () => {
    const res = await patch({ enabled: true })
    expect(await res.json()).toEqual({ enabled: true })
    expect(hoisted.update).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, updated_by: 'admin-1' }))
  })

  it('takes true or false, nothing else', async () => {
    expect((await patch({ enabled: 'yes' })).status).toBe(400)
    expect(hoisted.update).not.toHaveBeenCalled()
  })

  it('never says it changed when no row did', async () => {
    hoisted.answer = { data: null, error: null }
    expect((await patch({ enabled: true })).status).toBe(500)
  })
})

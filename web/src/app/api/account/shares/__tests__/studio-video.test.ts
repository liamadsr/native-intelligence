/**
 * POST /api/account/shares for a Studio video (migration 728; docs/plans/studio-share-link.md §4–6): the same
 * shares route captures use, with the Studio's own rule. A member who is not a guest shares a video of their
 * workspace that is not in the trash, with the Studio on; a guest, a non-member, a trashed or unknown video are
 * refused before anything is written. A video's share is view only. Making the link starts its render. Before 728
 * is applied the database refuses the row, and the person is told so in a sentence.
 *
 * Liam, 11-30: "It should use the same sharing settings, not something new." Made-up workspace and people.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { buildRequest } from '@/test/integration'
import { fakeDb } from '@/lib/studio/server/__tests__/fake'

const WS = '0b0b0b0b-1111-4222-8333-444444444444'
const VIDEO = '7e7e7e7e-1111-4222-8333-000000000001'
const USER = 'a1a1a1a1-1111-4222-8333-666666666666'

const h = vi.hoisted(() => ({
  insert: vi.fn(),
  insertError: null as { code: string; message: string } | null,
  ensure: vi.fn(async () => ({})),
  studioOn: true,
  tables: {} as Record<string, Record<string, unknown>[]>,
}))

vi.mock('@/lib/workspace', () => ({ getCurrentWorkspaceId: async () => WS }))
vi.mock('@/lib/share-token', () => ({ generateShareToken: () => 'tok-video-1' }))
vi.mock('@/lib/notifications', () => ({ createNotification: vi.fn() }))
vi.mock('@/lib/studio/server/auth', () => ({ studioSwitchedOn: async () => h.studioOn }))
vi.mock('@/lib/studio/server/share-render', () => ({ ensureShareRender: h.ensure, settleShareRender: vi.fn() }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fakeDb(h.tables).client }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER, email: 'ava@example.test' } } }) },
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'or', 'order']) chain[m] = () => chain
      chain.single = async () =>
        table === 'member' ? { data: { id: 'member-ava' }, error: null } : { data: null, error: null }
      chain.maybeSingle = chain.single
      chain.insert = (row: Record<string, unknown>) => {
        h.insert(row)
        const done: Record<string, unknown> = {
          select: () => done,
          single: async () => (h.insertError ? { data: null, error: h.insertError } : { data: { id: 'share-v1', ...row }, error: null }),
        }
        return done
      }
      return chain
    },
  }),
}))

import { POST } from '../route'

const post = (body: Record<string, unknown>) =>
  POST(buildRequest({ url: 'https://app.example.test/api/account/shares', method: 'POST', body }) as unknown as NextRequest)

const link = (over: Record<string, unknown> = {}) => post({ shareable_type: 'studio_video', shareable_id: VIDEO, share_type: 'link', access_level: 'view', ...over })

beforeEach(() => {
  h.insert.mockReset()
  h.ensure.mockClear()
  h.insertError = null
  h.studioOn = true
  h.tables = {
    member: [{ id: 'member-ava', user_id: USER, workspace_id: WS, role: 'member' }],
    studio_video: [{ id: VIDEO, workspace_id: WS, title: 'Product tour', digest: 'd1', archived_at: null }],
  }
})

describe('sharing a Studio video', () => {
  it('a member shares it through the same share row, view only, and its render starts', async () => {
    const res = await link()
    expect(res.status).toBe(200)
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ workspace_id: WS, shareable_type: 'studio_video', shareable_id: VIDEO, share_type: 'link', access_level: 'view', created_by: 'member-ava' }))
    const body = await res.json()
    expect(body.share.share_url).toMatch(/\/s\/tok-video-1$/)
    expect(h.ensure).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WS, userId: USER }), 'share-v1', VIDEO)
  })

  it('an email share of a video (one named person) is view only too', async () => {
    expect((await post({ shareable_type: 'studio_video', shareable_id: VIDEO, share_type: 'email', shared_with_email: 'client@example.test', access_level: 'view' })).status).toBe(200)
    expect((await post({ shareable_type: 'studio_video', shareable_id: VIDEO, share_type: 'email', shared_with_email: 'client@example.test', access_level: 'comment' })).status).toBe(400)
  })

  it('a guest of the workspace is refused, and nothing is written', async () => {
    h.tables.member![0]!.role = 'guest'
    expect((await link()).status).toBe(403)
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('someone who is not a member is refused', async () => {
    h.tables.member = [{ id: 'member-zed', user_id: 'someone-else', workspace_id: WS, role: 'member' }]
    expect((await link()).status).toBe(403)
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('a video in the trash, of another workspace, or unknown: 404', async () => {
    h.tables.studio_video![0]!.archived_at = new Date().toISOString()
    expect((await link()).status).toBe(404)
    h.tables.studio_video![0]!.archived_at = null
    h.tables.studio_video![0]!.workspace_id = '0c0c0c0c-1111-4222-8333-555555555555'
    expect((await link()).status).toBe(404)
    expect((await link({ shareable_id: 'not-a-uuid' })).status).toBe(404)
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('the Studio switched off: refused', async () => {
    h.studioOn = false
    expect((await link()).status).toBe(403)
  })

  it('before migration 728 the database refuses the row: the person is told in a sentence', async () => {
    h.insertError = { code: '42501', message: 'new row violates row-level security policy for table "share"' }
    const res = await link()
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/Sharing Studio videos needs an update to the database/)
    expect(h.ensure).not.toHaveBeenCalled()
  })
})

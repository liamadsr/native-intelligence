/**
 * A teammate's name and voice on the ai-members routes.
 *
 *   • A system teammate's name changes like anyone's; its persona doesn't (409).
 *   • An update RLS refuses writes no rows and no error: the route says so
 *     (403) instead of answering success.
 *   • PATCH takes `voice` (bots-v4 B2, migration 308): one voice id, or null
 *     for Automatic; anything else is a 400 naming the field. A voice another
 *     bot chose is allowed. It's written under the name's manage rule (RLS),
 *     and an agent's work bot's follows its agent's rule.
 *   • The GET lists the team's own teammates.
 *
 * A small in-memory table stands in for Supabase: the session client sees
 * what RLS would let it (no hidden rows, no writes without the manage right),
 * the service client sees every row.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'
import { buildRequest, readJson } from '@/test/integration'

type Row = Record<string, unknown>

const db = vi.hoisted(() => ({
  members: [] as Row[],
  /** Teammates RLS hides from the caller's session (a private team it isn't on). */
  hidden: new Set<string>(),
  /** The RLS manage right (workspace admin, or a lead of the team). */
  canManage: true,
  serviceFails: false,
  recipes: [
    { id: 'r-mine', category: 'agent', workspace_id: 'ws-1' },
    { id: 's-1', category: 'skill', workspace_id: 'ws-1' },
    // Another member's agent, with a work bot (bots-v3 Phase 6): it's its author's.
    { id: 'r-theirs', category: 'agent', workspace_id: 'ws-1', is_system: false, created_by: 'user-2' },
  ] as Row[],
  inserted: [] as Row[],
  updated: [] as Array<{ patch: Row; ids: string[] }>,
}))

function fakeClient(client: 'session' | 'service') {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: (table: string) => {
      const filters: Array<(r: Row) => boolean> = []
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      let payload: Row = {}
      const run = (): { data: Row[] | null; error: { message: string } | null } => {
        const pick = (rows: Row[]) => rows.filter((r) => filters.every((f) => f(r)))
        if (table === 'team') return { data: pick([{ id: 'team-1', workspace_id: 'ws-1' }]), error: null }
        if (table === 'recipe') return { data: pick(db.recipes), error: null }
        if (table === 'ai_team_member_skill') return { data: [], error: null }
        if (table !== 'ai_team_member') return { data: [], error: null }

        if (client === 'service' && db.serviceFails) return { data: null, error: { message: 'service down' } }
        const pool = client === 'session' ? db.members.filter((m) => !db.hidden.has(m.id as string)) : db.members
        if (op === 'select') return { data: pick(pool), error: null }
        if (op === 'insert') {
          if (client === 'session' && !db.canManage) {
            return { data: null, error: { message: 'new row violates row-level security policy for table "ai_team_member"' } }
          }
          const row = { id: 'ai-new', ...payload }
          db.members.push(row)
          db.inserted.push(payload)
          return { data: [row], error: null }
        }
        if (op === 'update') {
          const matched = client === 'session' && !db.canManage ? [] : pick(pool)
          for (const r of matched) Object.assign(r, payload)
          db.updated.push({ patch: payload, ids: matched.map((r) => r.id as string) })
          return { data: matched.map((r) => ({ id: r.id })), error: null }
        }
        return { data: [], error: null }
      }
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        select: () => b,
        eq: (col: string, val: unknown) => (filters.push((r) => r[col] === val), b),
        neq: (col: string, val: unknown) => (filters.push((r) => r[col] !== val), b),
        in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), b),
        not: (col: string, operator: string, val: unknown) => (
          filters.push((r) => (operator === 'is' && val === null ? r[col] != null : r[col] !== val)), b
        ),
        or: () => b,
        order: () => b,
        limit: () => b,
        insert: (p: Row) => ((op = 'insert'), (payload = p), b),
        update: (p: Row) => ((op = 'update'), (payload = p), b),
        delete: () => ((op = 'delete'), b),
        single: async () => {
          const { data, error } = run()
          return data && data.length > 0 ? { data: data[0], error } : { data: null, error: error ?? { message: 'no rows' } }
        },
        maybeSingle: async () => {
          const { data, error } = run()
          return { data: data?.[0] ?? null, error }
        },
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
      })
      return b
    },
  }
}

vi.mock('@/lib/workspace', () => ({ getCurrentWorkspaceId: async () => 'ws-1' }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient('session') }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => fakeClient('service') }))

const { GET, POST } = await import('../route')
const { PATCH } = await import('../[aiMemberId]/route')

function teammate(over: Row): Row {
  return {
    workspace_id: 'ws-1',
    team_id: 'team-1',
    avatar_url: null,
    team_role: 'member',
    created_at: '2026-09-01T00:00:00Z',
    is_system: false,
    system_key: null,
    agent_recipe_id: 'r-mine',
    agent: null,
    ai_team_member_skill: [],
    ...over,
  }
}

beforeEach(() => {
  db.members = [
    teammate({ id: 'ai-1', name: 'Riley' }),
    teammate({ id: 'sys-triage', name: 'Triage', is_system: true, system_key: 'triage' }),
    // On another team of the same workspace.
    teammate({ id: 'ai-writer', team_id: 'team-2', name: 'Writer' }),
    // On a private team the caller isn't on.
    teammate({ id: 'ai-secret', team_id: 'team-3', name: 'Secret' }),
    // Another workspace entirely.
    teammate({ id: 'ai-other', workspace_id: 'ws-2', team_id: 'team-9', name: 'Elsewhere' }),
  ]
  db.hidden = new Set(['ai-secret'])
  db.canManage = true
  db.serviceFails = false
  db.inserted = []
  db.updated = []
})

describe('POST /teams/[id]/ai-members', () => {
  const post = (body: Row) => POST(buildRequest({ body }) as unknown as NextRequest, { params: Promise.resolve({ id: 'team-1' }) })

  it('makes the teammate on its team', async () => {
    const res = await post({ name: 'Atlas', agent_recipe_id: 'r-mine' })
    expect(res.status).toBe(201)
    expect(db.inserted).toHaveLength(1)
    expect(db.inserted[0]).toMatchObject({ name: 'Atlas', agent_recipe_id: 'r-mine', team_id: 'team-1' })
  })

  it('an RLS refusal (not an admin or lead) comes back as the create error the dialog shows', async () => {
    db.canManage = false
    const res = await post({ name: 'Atlas', agent_recipe_id: 'r-mine' })
    expect(res.status).toBe(500)
    expect((await readJson<{ error: string }>(res)).error).toMatch(/row-level security/)
  })
})

describe('PATCH /teams/[id]/ai-members/[aiMemberId]: name', () => {
  const patch = (aiMemberId: string, body: Row) =>
    PATCH(buildRequest({ method: 'PATCH', body }) as unknown as NextRequest, {
      params: Promise.resolve({ id: 'team-1', aiMemberId }),
    })

  it('a system teammate’s name changes like anyone’s', async () => {
    const res = await patch('sys-triage', { name: 'Sorter' })
    expect(res.status).toBe(200)
    expect(db.updated).toEqual([{ patch: { name: 'Sorter' }, ids: ['sys-triage'] }])
  })

  it('a system teammate’s persona can’t change (409), and nothing is written', async () => {
    const res = await patch('sys-triage', { agent_recipe_id: 'r-mine', name: 'Sorter' })
    expect(res.status).toBe(409)
    expect(await readJson<{ code: string }>(res)).toMatchObject({ code: 'SYSTEM_TEAMMATE' })
    expect(db.updated).toEqual([])
  })

  it('an update RLS refuses (no rows written) is a 403 the dialog can show, not a success', async () => {
    db.canManage = false
    const res = await patch('ai-1', { name: 'Rae' })
    expect(res.status).toBe(403)
    expect((await readJson<{ error: string }>(res)).error).toMatch(/admins and this team’s leads/)
    expect(db.members.find((m) => m.id === 'ai-1')?.name).toBe('Riley')
  })

  it('a teammate not on this team (or not visible) is a 404', async () => {
    const res = await patch('ai-writer', { name: 'Rae' })
    expect(res.status).toBe(404)
    expect(db.updated).toEqual([])
  })
})

describe('GET /teams/[id]/ai-members', () => {
  it('lists the team’s own teammates', async () => {
    const res = await GET(buildRequest({ method: 'GET' }) as unknown as NextRequest, { params: Promise.resolve({ id: 'team-1' }) })
    expect(res.status).toBe(200)
    const body = await readJson<{ aiMembers: Array<{ id: string; name: string }> }>(res)
    expect(body.aiMembers.map((m) => [m.id, m.name])).toEqual([
      ['ai-1', 'Riley'],
      ['sys-triage', 'Triage'],
    ])
  })
})

describe('PATCH /teams/[id]/ai-members/[aiMemberId]: voice (bots-v4 B2)', () => {
  const patch = (aiMemberId: string, body: Row) =>
    PATCH(buildRequest({ method: 'PATCH', body }) as unknown as NextRequest, {
      params: Promise.resolve({ id: 'team-1', aiMemberId }),
    })
  const voiceOf = (id: string) => db.members.find((m) => m.id === id)?.voice

  it('takes one voice id, and null for Automatic', async () => {
    let res = await patch('ai-1', { voice: 'lori' })
    expect(res.status).toBe(200)
    expect(db.updated).toEqual([{ patch: { voice: 'lori' }, ids: ['ai-1'] }])
    res = await patch('ai-1', { voice: null })
    expect(res.status).toBe(200)
    expect(db.updated[1]).toEqual({ patch: { voice: null }, ids: ['ai-1'] })
    expect(voiceOf('ai-1')).toBeNull()
  })

  it.each([['Lori'], [''], ['lori bot'], ['-lori'], ['x'.repeat(33)], [42], [false], [{ id: 'lori' }], [['lori']]])(
    'refuses %j with a 400 naming the field, and writes nothing',
    async (bad) => {
      const res = await patch('ai-1', { name: 'Renamed', voice: bad })
      expect(res.status).toBe(400)
      expect(await readJson<{ details: unknown }>(res)).toMatchObject({ details: { field: 'voice' } })
      expect(db.updated).toEqual([])
    },
  )

  it('leaves the voice alone when the body doesn’t name it', async () => {
    const res = await patch('ai-1', { name: 'Rae' })
    expect(res.status).toBe(200)
    expect(db.updated).toEqual([{ patch: { name: 'Rae' }, ids: ['ai-1'] }])
  })

  it('a voice another bot chose is allowed: the bot’s own, its name alongside', async () => {
    db.members.find((m) => m.id === 'sys-triage')!.voice = 'lori'
    const res = await patch('ai-1', { name: 'Rae', voice: 'lori' })
    expect(res.status).toBe(200)
    expect(db.updated).toEqual([{ patch: { name: 'Rae', voice: 'lori' }, ids: ['ai-1'] }])
    expect(voiceOf('sys-triage')).toBe('lori')
  })

  it('a system teammate’s voice changes like its name', async () => {
    const res = await patch('sys-triage', { voice: 'tana' })
    expect(res.status).toBe(200)
    expect(voiceOf('sys-triage')).toBe('tana')
  })

  it('under the same manage rule as its name: an update RLS refuses is a 403, nothing written', async () => {
    db.canManage = false
    const res = await patch('ai-1', { voice: 'lori' })
    expect(res.status).toBe(403)
    expect((await readJson<{ error: string }>(res)).error).toMatch(/admins and this team’s leads/)
    expect(voiceOf('ai-1')).toBeUndefined()
  })

  it('an agent’s work bot’s voice is its agent’s: someone not its author, an owner or an admin gets a 403', async () => {
    db.members.push(teammate({ id: 'their-bot', name: 'Their bot', fronts_only: true, agent_recipe_id: 'r-theirs' }))
    const res = await patch('their-bot', { voice: 'lori' })
    expect(res.status).toBe(403)
    expect(db.updated).toEqual([])
    expect(voiceOf('their-bot')).toBeUndefined()
  })
})

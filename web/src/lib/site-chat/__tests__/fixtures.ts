/** Two businesses with a chat each, on an in-memory database that keeps the limits and the claim as migration 766 does. Made-up people only. */
import { vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import type { Db } from '../store'
import { checkPasses, makePass } from '../token'
import { createHash } from 'node:crypto'
import { visitorCall, type VisitorDeps } from '../visitor'
import { readPass } from '../token'

export type Tables = Record<string, Array<Record<string, unknown>>>
/** A Tuesday, 10:00 in New York: open. */
export const NOW = Date.parse('2027-01-05T15:00:00Z')
export const WS = '11111111-1111-4111-8111-111111111111'
export const WS2 = '22222222-2222-4222-8222-222222222222'
export const ALEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
export const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
export const KIM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
/** Runs the other business. */
export const ROWAN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
export const KEY = 'k'.repeat(24)
export const KEY2 = 'q'.repeat(24)
export const SITE = 'site-1'
export const SITE2 = 'site-2'
export const ORIGIN = 'https://fernhill.example'
export const ORIGIN2 = 'https://otherplace.example'
export const VISITOR = 'v'.repeat(32)
export const VISITOR2 = 'w'.repeat(32)

const HOURS = { days: [1, 2, 3, 4, 5, 6], start: '08:00', end: '18:00' }
export const siteRow = (over: Record<string, unknown> = {}) => ({
  id: SITE, workspace_id: WS, key: KEY, origins: [ORIGIN], state: 'on', answers: 'agent', ask_contact: 'needed', offer_times: false,
  waits: ['Discounts and special prices', 'Refunds'], hours: HOURS, time_zone: 'America/New_York',
  look: { name: 'Fernhill Studio', label: 'Chat with us', color: '#22452f', greeting: 'Hi, what can I help you with?', suggestions: [], privacyUrl: null },
  tell: [ALEX, SAM], agent_daily_cap: 300, keep_days: 90, pages_read_at: new Date(NOW).toISOString(), other_chat: null, put_on_at: null, seen_at: null, gone_at: null, told_gone_at: null, created_by: ALEX, ...over,
})
const member = (id: string, ws: string, name: string, role: string) => ({ id: `m-${id[0]}-${ws[0]}`, workspace_id: ws, user_id: id, display_name: name, role })

export function world(over: { site?: Record<string, unknown>; tables?: Tables } = {}) {
  const tables: Tables = {
    site_chat: [siteRow(over.site), siteRow({ id: SITE2, workspace_id: WS2, key: KEY2, origins: [ORIGIN2], tell: [ROWAN], created_by: ROWAN, look: { ...siteRow().look, name: 'Otherplace' } })],
    site_chat_page: [{ id: 'p-1', site_id: SITE, workspace_id: WS, url: `${ORIGIN}/weddings`, title: 'Weddings', body: 'Table flowers start at $45 a table. We deliver up to 15 miles.', read_at: new Date(NOW).toISOString() }],
    member: [member(ALEX, WS, 'Alex Marsh', 'owner'), member(SAM, WS, 'Sam Ortiz', 'member'), member(KIM, WS, 'Kim Lowe', 'member'), member(ROWAN, WS2, 'Rowan Pike', 'owner')],
    workspace: [{ id: WS, name: 'Fernhill' }, { id: WS2, name: 'Otherplace' }],
    site_chat_thread: [], site_chat_message: [], site_chat_block: [], notification: [], contact: [], lead: [],
    ...over.tables,
  }
  const base = memoryDb(tables, { site_chat_message: (a, b) => !!a.client_id && a.thread_id === b.thread_id && a.client_id === b.client_id, site_chat_thread: (a, b) => a.site_id === b.site_id && a.visitor_hash === b.visitor_hash && a.trial === b.trial })
  const hits = new Map<string, number>()
  const files = new Map<string, Uint8Array>()
  let n = 0
  const from = (table: string) => {
    const q = base.from(table)
    if (table === 'notification') {
      const add = q.insert.bind(q)
      return Object.assign(q, { insert: (rows: Array<Record<string, unknown>>) => add([rows].flat().map((r) => ({ is_read: false, ...r })) as never) })
    }
    if (table !== 'site_chat_thread' && table !== 'site_chat_message') return q
    const insert = q.insert.bind(q)
    const at = new Date(Date.now()).toISOString()
    return Object.assign(q, {
      insert: (row: Record<string, unknown>) =>
        insert((table === 'site_chat_message' ? { id: ++n, ...row } : { id: crypto.randomUUID(), state: 'agent', trial: false, is_returning: false, last_at: at, visitor_seen_at: at, ...row }) as never),
    })
  }
  const db = {
    from,
    rpc: async (fn: string, a: Record<string, unknown>) => {
      if (fn === 'site_chat_take') {
        const k = `${a.p_bucket}:${Math.floor(Date.now() / (Number(a.p_window_seconds) * 1000))}`
        hits.set(k, (hits.get(k) ?? 0) + 1)
        return { data: hits.get(k)! <= Number(a.p_limit), error: null }
      }
      if (fn === 'site_chat_claim') {
        const t = tables.site_chat_thread.find((r) => r.id === a.p_thread_id && r.workspace_id === a.p_workspace_id)
        if (!t) return { data: null, error: null }
        if (t.state !== 'person' || !t.person_id) Object.assign(t, { state: 'person', person_id: a.p_user_id, answering_at: null })
        return { data: t.person_id, error: null }
      }
      return { data: null, error: null }
    },
    storage: {
      from: () => ({
        upload: async (path: string, data: Uint8Array) => (files.set(path, data), { data: { path }, error: null }),
        list: async (folder: string) => ({ data: [...files.keys()].filter((f) => f.startsWith(`${folder}/`)).map((f) => ({ name: f.slice(folder.length + 1) })), error: null }),
        remove: async (paths: string[]) => (paths.forEach((p) => files.delete(p)), { data: [], error: null }),
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://files.example/${path}` })), error: null }),
      }),
    },
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: `${id[0]}@example.com`, user_metadata: { assistant_name: 'Joseph' } } } }) } },
  } as unknown as Db
  return { db, tables, files, hits }
}

/** The work the browser does before a first message. */
export function solve(pass: string, id: string): string {
  const p = readPass(pass, Date.now())!
  for (let i = 0; ; i++) if (checkPasses(p, id, String(i))) return String(i)
}
let ids = 0
export const nextId = () => `message-${String(++ids).padStart(6, '0')}`

/** One visitor's browser on a website. */
export function browser(db: Db, over: { key?: string; site?: string; origin?: string; visitor?: string; ip?: string; trial?: string; deps?: VisitorDeps } = {}) {
  const key = over.key ?? KEY
  const pass = makePass({ site: over.site ?? SITE, origin: over.origin ?? ORIGIN, ...(over.trial ? { trial: over.trial } : {}) }, Date.now())
  const deps: VisitorDeps = { on: () => true, answer: vi.fn(async () => 'nothing' as const), ...over.deps }
  const call = async (body: Record<string, unknown>) => {
    const res = await visitorCall(
      new Request(`https://app.example/api/site-chat/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': over.ip ?? '203.0.113.7' }, body: JSON.stringify({ pass, visitor: over.visitor ?? VISITOR, page: `${over.origin ?? ORIGIN}/weddings?ref=ad`, title: 'Weddings | Fernhill Studio', ...body }) }),
      key,
      db,
      deps,
    )
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as Record<string, never> & { messages: Array<Record<string, never>>; code?: string }) }
  }
  const say = (text: string, more: Record<string, unknown> = {}) => {
    const id = nextId()
    return call({ do: 'send', id, text, after: 4000, check: solve(pass, id), ...more })
  }
  return { pass, call, say, deps, answer: deps.answer as ReturnType<typeof vi.fn> }
}

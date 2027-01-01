/**
 * The inbox's read (../read.ts): each read waits only for what it needs. The
 * mail and the holds start while the bots' reach is still being read; the
 * notices wait for it (their filter names its orphans).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const gate = vi.hoisted(() => ({ reach: null as unknown as Promise<{ reachable: string[]; orphans: string[] }>, accounts: async (): Promise<string[]> => [] }))
vi.mock('@/lib/bots/notice-reach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bots/notice-reach')>()),
  noticeTeammateReach: () => gate.reach,
}))
vi.mock('@/lib/email/account-scope', () => ({ getWorkspaceEmailAccountIds: () => gate.accounts() }))

import { readInbox } from '../read'

const ORPHAN = 'b0000000-0000-4000-8000-000000000001'
let asked: Array<{ table: string; filters: string[] }>

/** Every query answers no rows; what each asked is kept. */
function client(): SupabaseClient {
  return {
    from(table: string) {
      const entry = { table, filters: [] as string[] }
      const query: Record<string, unknown> = {
        then: (done: (v: unknown) => unknown) => {
          asked.push(entry)
          return Promise.resolve({ data: [], error: null }).then(done)
        },
      }
      for (const m of ['select', 'eq', 'in', 'or', 'is', 'not', 'order', 'limit']) {
        query[m] = (...args: unknown[]) => {
          entry.filters.push(`${m}:${JSON.stringify(args)}`)
          return query
        }
      }
      return query
    },
  } as unknown as SupabaseClient
}

const scope = { userId: 'u-1', workspaceId: 'ws-1', memberId: 'm-1' }
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  asked = []
  gate.reach = Promise.resolve({ reachable: [], orphans: [] })
  gate.accounts = async () => ['acc-1']
})

describe('readInbox', () => {
  it('reads the mail and the holds while the reach is out; the notices after it, naming its orphans', async () => {
    let answer = (_: { reachable: string[]; orphans: string[] }) => {}
    gate.reach = new Promise((r) => (answer = r))
    const read = readInbox(client(), scope)
    await settle()
    expect(asked.map((a) => a.table).sort()).toEqual(['email_thread_index', 'email_thread_index', 'inbox_hold'])
    // To respond and important, each with its own limit.
    const mail = asked.filter((a) => a.table === 'email_thread_index').map((a) => a.filters.join(' '))
    expect(mail.filter((f) => f.includes('eq:["needs_reply",true]'))).toHaveLength(1)
    expect(mail.filter((f) => f.includes('not:["important_reason","is",null]') && f.includes('is_unread.eq.true,important_at.gt.'))).toHaveLength(1)
    expect(asked.find((a) => a.table === 'email_thread_index')!.filters).toContain('in:["account_id",["acc-1"]]')
    answer({ reachable: [], orphans: [ORPHAN] })
    expect(await read).toEqual({ items: [], held: [], mail: [] })
    const notices = asked.find((a) => a.table === 'notification')!
    expect(notices.filters.join(' ')).toContain(ORPHAN)
    expect(notices.filters).toContain('eq:["recipient_id","m-1"]')
  })

  it('asks for no mail with no mailbox, or when they can’t be read', async () => {
    gate.accounts = async () => []
    await readInbox(client(), scope)
    gate.accounts = async () => {
      throw new Error('no')
    }
    await readInbox(client(), scope)
    expect(asked.some((a) => a.table === 'email_thread_index')).toBe(false)
  })
})

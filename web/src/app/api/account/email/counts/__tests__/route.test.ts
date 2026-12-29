/**
 * The number beside Inbox and Mail's Unread list agree: both routes are asked
 * with the same parameters here, over the same rows. A mailbox that is linked
 * but turned off was counted and never listed ("1 unread", then an empty
 * Unread list), and the mailbox picked in Mail's title didn't change the number.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { makeFakeSupabase } from '@/lib/work/__tests__/fake-supabase'

let db = makeFakeSupabase()
type Row = { account_id: string; folder: string; is_unread: boolean }
let rows: Row[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => Object.assign(db, { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
}))
vi.mock('@/lib/workspace', () => ({ getCurrentWorkspaceId: async () => 'ws-a' }))
vi.mock('@/lib/email/account-scope', () => ({
  // Three mailboxes linked here, one of them turned off.
  getWorkspaceEmailAccountIds: async () => ['acct-work', 'acct-home', 'acct-off'],
  readableWorkspaceEmailAccounts: async () => [{ id: 'acct-work' }, { id: 'acct-home' }],
}))
vi.mock('@/lib/admin', () => ({
  // get_email_folder_counts (migration 301), over the seeded rows.
  getServiceClient: () => ({
    rpc: async (_name: string, args: { p_account_ids: string[] }) => {
      const mine = rows.filter((r) => args.p_account_ids.includes(r.account_id) && r.folder === 'inbox')
      return { data: { inbox_unread: mine.filter((r) => r.is_unread).length, inbox_total: mine.length }, error: null }
    },
  }),
}))

const counts = (await import('../route')).GET
const threads = (await import('../../threads/route')).GET

function seed(list: Array<[string, boolean]>) {
  rows = list.map(([account_id, is_unread]) => ({ account_id, is_unread, folder: 'inbox' }))
  db = makeFakeSupabase()
  db.seed('email_thread_index', rows.map((r, i) => ({
    ...r, id: `t${i}`, provider_thread_id: `t${i}`, user_id: 'u1', workspace_id: 'ws-a', last_message_at: '2026-12-01T00:00:00Z',
  })))
}

async function both(query: string) {
  const ask = async (route: (request: NextRequest) => Promise<Response>, url: string) => (await route(new Request(url) as unknown as NextRequest)).json()
  const number = (await ask(counts, `http://x/api/account/email/counts?${query}`)).inbox_unread
  const listed = (await ask(threads, `http://x/api/account/email/threads?folder=inbox&unread_only=true&${query}`)).total
  return { number, listed }
}

describe('Inbox’s number and the Unread list', () => {
  beforeEach(() => seed([['acct-work', false], ['acct-work', true], ['acct-home', true], ['acct-home', true], ['acct-off', true]]))

  it('unread mail only in a mailbox that is turned off: neither shows it', async () => {
    seed([['acct-work', false], ['acct-off', true]])
    expect(await both('readable=1')).toEqual({ number: 0, listed: 0 })
  })

  it('agree over all mailboxes, and over the one picked in Mail’s title', async () => {
    expect(await both('readable=1')).toEqual({ number: 3, listed: 3 })
    expect(await both('readable=1&accountIds=acct-work')).toEqual({ number: 1, listed: 1 })
    expect(await both('readable=1&accountIds=acct-off')).toEqual({ number: 0, listed: 0 })
  })

  it('the Mail page, which lists every linked mailbox, counts them all', async () => {
    expect(await both('')).toEqual({ number: 4, listed: 4 })
  })
})

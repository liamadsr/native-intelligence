/**
 * What an open email carries for its Unsubscribe button: read from the same
 * request the email already makes, for Gmail and Outlook. Made-up senders.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

let fake: FakeSupabase
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fake }))
vi.mock('@/lib/oauth/token-manager', () => ({
  getValidToken: vi.fn(async () => null),
  getValidTokenForAccount: vi.fn(async (accountId: string) => ({ token: 'tok', email: 'me@fernhill.example', accountId })),
}))

import { fetchFullEmailThreadForClient } from '@/lib/crm/email-client'

const WS = 'f6000000-0000-4000-8000-000000000001'
const LINK = 'https://deskhouse.example/u/secret-token'
type Headers = Record<string, string>
const LIST: Headers = { 'List-Unsubscribe': `<mailto:leave@deskhouse.example>, <${LINK}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'List-ID': 'Deskhouse news <news.deskhouse.example>' }
const at = Date.parse('2026-12-28T15:00:00Z')

const gmail = (id: string, labels: string[], date: number, headers: Headers) => ({
  id, labelIds: labels, internalDate: String(date),
  payload: { mimeType: 'text/plain', headers: Object.entries({ From: 'Deskhouse <News@deskhouse.example>', Subject: 'Perks', ...headers }).map(([name, value]) => ({ name, value })), body: {} },
})
let messages: unknown[]
let urls: string[]

const open = (thread = 'thr-g') => fetchFullEmailThreadForClient('u1', WS, thread)
const index = (over: Record<string, unknown> = {}) =>
  fake.seed('email_thread_index', [
    { id: 'i-g', workspace_id: WS, user_id: 'u1', provider: 'google', account_id: 'acct-g', provider_thread_id: 'thr-g', provider_message_id: 'm1', is_unread: false, ...over },
    { id: 'i-m', workspace_id: WS, user_id: 'u1', provider: 'microsoft', account_id: 'acct-m', provider_thread_id: 'conv-m', is_unread: false },
  ])

beforeEach(() => {
  fake = makeFakeSupabase()
  index()
  messages = [gmail('m1', ['INBOX'], at, LIST)]
  urls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url.includes('mailFolders/junkemail')) return { ok: true, json: async () => ({ id: 'junk' }) }
    if (url.includes('mailFolders')) return { ok: true, json: async () => ({ id: 'deleted' }) }
    if (url.includes('graph.microsoft.com')) return { ok: true, json: async () => ({ value: messages }) }
    return { ok: true, json: async () => ({ id: 'thr-g', messages }) }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('the open email\'s unsubscribe', () => {
  it('Gmail: the way, a key and the host, never the link; and no extra request', async () => {
    const thread = await open()
    expect(thread.unsubscribe).toEqual({ kind: 'one_click', key: expect.stringMatching(/^[0-9a-f]{32}$/), host: 'deskhouse.example', sender: { name: 'Deskhouse', email: 'News@deskhouse.example' }, done: null })
    expect(JSON.stringify(thread)).not.toContain('secret-token')
    expect(urls).toHaveLength(1)
  })

  it('a bare link comes whole, for the person to open', async () => {
    messages = [gmail('m1', ['INBOX'], at, { 'List-Unsubscribe': `<${LINK}>` })]
    expect((await open()).unsubscribe).toMatchObject({ kind: 'link', url: LINK })
  })

  it('reads the newest received message that carries it, never the person\'s own', async () => {
    messages = [
      gmail('m1', ['INBOX'], at, { 'List-Unsubscribe': '<mailto:old@deskhouse.example>' }),
      gmail('m2', ['INBOX'], at + 1000, { 'List-Unsubscribe': '<mailto:leave@lists.example>' }),
      gmail('m3', ['INBOX'], at + 2000, {}),
      gmail('m4', ['SENT'], at + 3000, LIST),
    ]
    expect((await open()).unsubscribe).toMatchObject({ kind: 'mailto', host: 'lists.example' })
  })

  it('nothing offered: null', async () => {
    messages = [gmail('m1', ['INBOX'], at, {})]
    expect((await open()).unsubscribe).toBeNull()
  })

  it('looks like phishing: no way, and the mark; an injection mark keeps it; an older mark is not shown', async () => {
    fake = makeFakeSupabase()
    index({ trust: 'suspicious', trust_message_id: 'm1' })
    expect(await open()).toMatchObject({ trust: 'suspicious', unsubscribe: null })
    fake = makeFakeSupabase()
    index({ trust: 'injection', trust_message_id: 'm1' })
    expect(await open()).toMatchObject({ trust: 'injection', unsubscribe: { kind: 'one_click' } })
    fake = makeFakeSupabase()
    index({ trust: 'suspicious', trust_message_id: 'm0' })
    expect(await open()).toMatchObject({ trust: null, unsubscribe: null })
  })

  it('mail in Spam or Junk has no button: using it tells a spammer the address works', async () => {
    messages = [gmail('m1', ['SPAM'], at, LIST)]
    expect((await open()).unsubscribe).toBeNull()
    messages = [{
      id: 'o1', conversationId: 'conv-m', from: { emailAddress: { address: 'news@deskhouse.example' } }, receivedDateTime: '2026-12-28T15:00:00Z', isRead: true, isDraft: false, attachments: [], parentFolderId: 'junk',
      internetMessageHeaders: Object.entries(LIST).map(([name, value]) => ({ name, value })),
    }]
    expect((await open('conv-m')).unsubscribe).toBeNull()
  })

  it('remembers it per list and mailbox, for ten days of new mail', async () => {
    const row = (days: number, over: Record<string, unknown> = {}) => ({ user_id: 'u1', account_id: 'acct-g', list_key: 'news.deskhouse.example', way: 'one_click', unsubscribed_at: new Date(at - days * 86_400_000).toISOString(), ...over })
    fake.seed('email_unsubscribe', [row(9)])
    expect((await open()).unsubscribe?.done).toEqual({ way: 'one_click', at: '2026-12-19T15:00:00.000Z' })
    fake = makeFakeSupabase(); index()
    fake.seed('email_unsubscribe', [row(11)])
    expect((await open()).unsubscribe?.done).toBeNull()
    fake = makeFakeSupabase(); index()
    fake.seed('email_unsubscribe', [row(1, { account_id: 'acct-m' })])
    expect((await open()).unsubscribe?.done).toBeNull()
  })

  it('Outlook: asks for the headers in the same list request', async () => {
    messages = [{
      id: 'o1', conversationId: 'conv-m', from: { emailAddress: { name: 'Deskhouse', address: 'news@deskhouse.example' } }, subject: 'Perks', receivedDateTime: '2026-12-28T15:00:00Z', isRead: true, isDraft: false, attachments: [],
      internetMessageHeaders: Object.entries(LIST).map(([name, value]) => ({ name, value })),
    }]
    const thread = await open('conv-m')
    expect(thread.unsubscribe).toMatchObject({ kind: 'one_click', host: 'deskhouse.example' })
    expect(thread.messages[0]).not.toHaveProperty('internetMessageHeaders')
    expect(new URL(urls.find((u) => u.includes('/me/messages?'))!).searchParams.get('$select')?.split(',')).toContain('internetMessageHeaders')
  })
})

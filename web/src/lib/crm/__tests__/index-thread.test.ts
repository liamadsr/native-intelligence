/**
 * One thread indexed as its provider holds it now (src/lib/crm/email-sync.ts):
 * the row the sync writes for a thread, which a discarded draft's thread is
 * written by too, so the conversation keeps its row instead of vanishing.
 *
 *  - Gmail (indexGmailThread): the thread's row in this workspace, updated in
 *    place or added, by its last message: folder from its labels, is_draft,
 *    sender, count. 'gone' when Gmail has no such thread or no message in it;
 *    'unreadable' when it would not say. Neither writes anything.
 *  - Outlook (indexOutlookThread): one conversation read on its own, Deleted
 *    Items left out (a deleted draft lands there, still a draft), by its
 *    newest remaining message; is_draft from Graph. 'gone' when only Deleted
 *    Items hold it.
 *  - The sync still indexes each thread it reads through them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

let fake: FakeSupabase
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fake }))

const accounts = vi.hoisted(() => ({
  all: [] as Array<{ token: string; email: string; provider: string; accountId: string }>,
}))
vi.mock('@/lib/oauth/token-manager', () => ({
  getValidToken: vi.fn(async () => null),
  getAllValidTokens: vi.fn(async () => accounts.all),
}))

import { historyThreadIdsNewestFirst, indexGmailThread, indexOutlookThread, SYNC_MAX_THREADS, syncEmailThreads } from '@/lib/crm/email-sync'
import type { SupabaseClient } from '@supabase/supabase-js'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const GRAPH = 'https://graph.microsoft.com/v1.0/me'
const WS = 'f6000000-0000-4000-8000-000000000001'

interface Reply {
  status: number
  body?: unknown
}
let urls: string[] = []
let gmailList: Reply
/** Gmail history pages by pageToken ('' is the first), or one answer for every page. */
let gmailHistory: Record<string, Reply> | Reply
let gmailThreads: Record<string, Reply>
let deletedItems: Reply
let graphList: Reply
let graphConversation: Reply
/** Runs as a provider read answers, before the sync writes: a local change landing in between. */
let afterRead: (() => void) | null = null

const respond = ({ status, body }: Reply) => ({ ok: status >= 200 && status < 300, status, json: async () => body ?? {} })
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  urls.push(url)
  if (url.startsWith(`${GMAIL}/threads?`)) return respond(gmailList)
  if (url.startsWith(`${GMAIL}/history?`)) {
    const page = new URL(url).searchParams.get('pageToken') ?? ''
    const pages = gmailHistory as Record<string, Reply>
    return respond('status' in gmailHistory ? (gmailHistory as Reply) : pages[page] ?? { status: 404 })
  }
  if (url.startsWith(`${GMAIL}/threads/`)) {
    const id = decodeURIComponent(url.slice(`${GMAIL}/threads/`.length).split('?')[0])
    const answer = respond(gmailThreads[id] ?? { status: 404 })
    afterRead?.()
    return answer
  }
  if (url.startsWith(`${GRAPH}/mailFolders/deleteditems`)) return respond(deletedItems)
  if (url.startsWith(`${GRAPH}/mailFolders/inbox`)) return respond({ status: 200, body: { id: 'folder-inbox' } })
  if (url.startsWith(`${GRAPH}/messages?`)) {
    const answer = respond(new URL(url).searchParams.has('$filter') && url.includes('conversationId') ? graphConversation : graphList)
    afterRead?.()
    return answer
  }
  return respond({ status: 404 })
})

const gmailMessage = (id: string, labelIds: string[], from: string, internalDate: string) => ({
  id,
  labelIds,
  internalDate,
  payload: {
    headers: [
      { name: 'From', value: from },
      { name: 'To', value: from.includes('simon') ? 'liam@dial8.ai' : 'simon@harborline.io' },
      { name: 'Subject', value: 'Exploratory Meeting' },
    ],
  },
})
const SIMON = gmailMessage('m-simon', ['INBOX', 'UNREAD'], 'Simon Åkerlund <simon@harborline.io>', '1790200000000')
const REPLY = gmailMessage('m-reply', ['SENT'], 'Liam Alizadeh <liam@dial8.ai>', '1790300000000')
const DRAFT = gmailMessage('m-draft', ['DRAFT'], 'Liam Alizadeh <liam@dial8.ai>', '1790300000000')

const graphMessage = (id: string, receivedDateTime: string, over: Record<string, unknown> = {}) => ({
  id,
  conversationId: 'conv-1',
  subject: 'Exploratory Meeting',
  from: { emailAddress: { name: 'Simon Åkerlund', address: 'simon@harborline.io' } },
  toRecipients: [{ emailAddress: { address: 'liam@dial8.ai' } }],
  bodyPreview: 'Sorry, 11 am does not work.',
  isRead: false,
  receivedDateTime,
  isDraft: false,
  parentFolderId: 'folder-inbox',
  ...over,
})

/** A message as the sync's listing returns it: its $select asks for neither isDraft nor parentFolderId. */
const listed = (id: string, receivedDateTime: string, over: Record<string, unknown> = {}) => {
  const m: Record<string, unknown> = graphMessage(id, receivedDateTime, over)
  delete m.isDraft
  delete m.parentFolderId
  return m
}

const target = (over: Record<string, unknown> = {}) => ({
  accessToken: 'tok',
  userEmail: 'liam@dial8.ai',
  userId: 'user-1',
  workspaceId: WS,
  threadId: 'thr-1',
  accountId: 'acct-work',
  ...over,
})
const db = () => fake as unknown as SupabaseClient
const rows = () => fake.rows('email_thread_index')

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  fake = makeFakeSupabase()
  accounts.all = []
  urls = []
  gmailList = { status: 200, body: { threads: [] } }
  gmailHistory = { status: 404 }
  gmailThreads = {}
  deletedItems = { status: 200, body: { id: 'folder-deleted' } }
  graphList = { status: 200, body: { value: [] } }
  graphConversation = { status: 200, body: { value: [] } }
  afterRead = null
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  log.mockRestore()
  vi.unstubAllGlobals()
})

describe('indexGmailThread', () => {
  it('updates the thread’s row in place, by its last message as Gmail holds it now', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', provider_message_id: 'm-gone', is_draft: true, folder: 'drafts' },
    ])
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', snippet: 'Next week works.', messages: [SIMON, REPLY] } }
    await expect(indexGmailThread(db(), target())).resolves.toBe('indexed')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      id: 'idx-1',
      account_id: 'acct-work',
      provider_message_id: 'm-reply',
      is_draft: false,
      folder: 'sent',
      from_email: 'liam@dial8.ai',
      needs_reply: false,
      is_unread: false,
      message_count: 2,
      last_message_at: new Date(1790300000000).toISOString(),
    })
    // No stored mail: no subject, preview, display name or recipient list on the row.
    for (const col of ['subject', 'snippet', 'from_name', 'to_emails', 'cc_emails']) expect(rows()[0]).not.toHaveProperty(col)
    expect(rows()[0].participant_emails).toEqual(expect.arrayContaining(['simon@harborline.io', 'liam@dial8.ai']))
  })

  it('adds the row when this workspace has none', async () => {
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await indexGmailThread(db(), target())
    expect(rows()).toEqual([
      expect.objectContaining({ workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', folder: 'inbox', needs_reply: true }),
    ])
  })

  it('a thread whose last message is a draft is a draft, filed in Drafts', async () => {
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON, DRAFT] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ provider_message_id: 'm-draft', is_draft: true, folder: 'drafts' })
  })

  it.each([
    ['Gmail has no such thread', { status: 404 }, 'gone'],
    ['it holds no message', { status: 200, body: { id: 'thr-1', messages: [] } }, 'gone'],
    ['Gmail would not say', { status: 500 }, 'unreadable'],
  ])('%s: %j is %s, and nothing is written', async (_label, reply, outcome) => {
    fake.seed('email_thread_index', [{ id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider_thread_id: 'thr-1', is_draft: true }])
    gmailThreads['thr-1'] = reply as Reply
    await expect(indexGmailThread(db(), target())).resolves.toBe(outcome)
    expect(rows()).toEqual([{ id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider_thread_id: 'thr-1', is_draft: true }])
  })

  it('asks for the thread by its URL-encoded id', async () => {
    await indexGmailThread(db(), target({ threadId: 'thr/1' }))
    expect(urls[0].split('?')[0]).toBe(`${GMAIL}/threads/thr%2F1`)
  })

  it.each(['no_reply@example.com', 'do_not_reply@example.com', 'no.reply+updates@example.com',
    'service@no-reply.example.com', 'mailer-daemon@example.com', 'postmaster@example.com', 'notifications@example.com'])
  ('marks the automated reply destination %s ineligible at indexing', async address => {
    gmailThreads['thr-1'] = { status: 200, body: { messages: [gmailMessage('auto', ['INBOX'], address, '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'notification' })
  })

  it.each(['no_reply@example.com', 'do_not_reply@example.com', 'notifications@example.com'])
  ('keeps a human Reply-To on %s eligible for the later reply decision', async sender => {
    const message = gmailMessage('forwarded', ['INBOX'], sender, '1790200000000')
    message.payload.headers.push({ name: 'Reply-To', value: '"Doe, Jane" <jane@example.com>' })
    gmailThreads['thr-1'] = { status: 200, body: { messages: [message] } }
    await indexGmailThread(db(), target())
    expect(new URL(urls[0]).searchParams.getAll('metadataHeaders')).toContain('Reply-To')
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'personal', from_email: sender })
  })

  it('uses an explicit no-reply Reply-To over a human sender', async () => {
    const message = gmailMessage('directed', ['INBOX'], 'Jane <jane@example.com>', '1790200000000')
    message.payload.headers.push({ name: 'Reply-To', value: 'no_reply@example.com' })
    gmailThreads['thr-1'] = { status: 200, body: { messages: [message] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'notification' })
  })

  it('does not use an automated-looking display name to suppress a human address', async () => {
    gmailThreads['thr-1'] = { status: 200, body: { messages: [gmailMessage('person', ['INBOX'],
      '"notifications@example.com" <jane@example.com>', '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'personal', from_email: 'jane@example.com' })
  })

  it.each(['receipts@example.com', 'billing@example.com', 'invoice@example.com', 'Stripe <invoice+statements@stripe.com>', 'auto-confirm@amazon.com'])
  ('a transactional sender (%s) stays transactional and needs no reply (GEN-1164)', async sender => {
    gmailThreads['thr-1'] = { status: 200, body: { messages: [gmailMessage('receipt', ['INBOX'], sender, '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'transactional' })
  })

  it('a transactional sender the person has written to in the thread is eligible again', async () => {
    const mine = gmailMessage('mine', ['SENT'], 'Liam <liam@dial8.ai>', '1790100000000')
    gmailThreads['thr-1'] = { status: 200, body: { messages: [mine, gmailMessage('reply', ['INBOX'], 'billing@example.com', '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'transactional' })
  })

  it('a List-Unsubscribe newsletter needs no reply, even with a human Reply-To', async () => {
    const message = gmailMessage('newsletter', ['INBOX'], 'no_reply@example.com', '1790200000000')
    message.payload.headers.push({ name: 'Reply-To', value: 'author@example.com' }, { name: 'List-Unsubscribe', value: '<https://example.com/unsubscribe>' })
    gmailThreads['thr-1'] = { status: 200, body: { messages: [message] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'newsletter' })
  })

  it('asks Gmail for the automated-mail headers', async () => {
    gmailThreads['thr-1'] = { status: 200, body: { messages: [gmailMessage('m', ['INBOX'], 'jane@example.com', '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(new URL(urls[0]).searchParams.getAll('metadataHeaders')).toEqual(expect.arrayContaining([
      'Auto-Submitted', 'Precedence', 'X-Autoreply', 'X-Autorespond', 'X-Auto-Response-Suppress', 'List-Unsubscribe', 'List-Id']))
  })

  it.each([
    ['Auto-Submitted', 'auto-replied', 'notification'],
    ['Precedence', 'bulk', 'notification'],
    ['X-Autoreply', 'yes', 'notification'],
    ['X-Auto-Response-Suppress', 'All', 'notification'],
    ['List-Id', '<team.example.com>', 'newsletter'],
  ])('a %s: %s message from a person needs no reply (%s)', async (name, value, category) => {
    const message = gmailMessage('auto', ['INBOX'], 'Jane <jane@example.com>', '1790200000000')
    message.payload.headers.push({ name, value })
    gmailThreads['thr-1'] = { status: 200, body: { messages: [message] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: category })
  })

  it('Auto-Submitted: no is a person writing', async () => {
    const message = gmailMessage('person', ['INBOX'], 'Jane <jane@example.com>', '1790200000000')
    message.payload.headers.push({ name: 'Auto-Submitted', value: 'no' })
    gmailThreads['thr-1'] = { status: 200, body: { messages: [message] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'personal' })
  })

  it.each(['gustonoreply@gusto.com', 'reply+0f06a1b2c3d4e5f60718293a4b5c6d7e@reply.github.com', 'alerts@bank.example.com'])
  ('marks %s ineligible at indexing', async address => {
    gmailThreads['thr-1'] = { status: 200, body: { messages: [gmailMessage('auto', ['INBOX'], address, '1790200000000')] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'notification' })
  })

  it('a notification address the person has written to in the thread stays eligible', async () => {
    const address = 'reply+0f06a1b2c3d4e5f60718293a4b5c6d7e@reply.github.com'
    gmailThreads['thr-1'] = { status: 200, body: { messages: [
      gmailMessage('n1', ['INBOX'], address, '1790100000000'),
      gmailMessage('mine', ['SENT'], 'Liam <liam@dial8.ai>', '1790150000000'),
      gmailMessage('n2', ['INBOX'], address, '1790200000000'),
    ] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'personal' })
  })
})

describe('indexOutlookThread', () => {
  const inSpam = () =>
    fake.seed('email_thread_index', [
      { id: 'idx-j', workspace_id: WS, user_id: 'user-1', account_id: 'acct-work', provider: 'microsoft', provider_thread_id: 'conv-1', provider_message_id: 'o-junk', folder: 'spam', trust: 'suspicious', trust_message_id: 'o-junk', last_message_at: '2026-09-20T09:00:00+00:00' },
    ])

  it('one the app sent to Junk Email comes back when it is in the inbox again; with Mail lanes off nothing is read or changed', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('o-back', '2026-09-20T09:00:00Z')] } }
    inSpam()
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0].folder).toBe('spam')
    expect(urls.some((u) => u.includes('mailFolders/inbox'))).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_MAIL_LANES', '1')
    try {
      await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
      expect(rows()[0]).toMatchObject({ folder: 'inbox', provider_message_id: 'o-back', trust: null, trust_message_id: 'o-back' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('a genuine reply on it: in the inbox, and the old mark says nothing about it', async () => {
    vi.stubEnv('NEXT_PUBLIC_MAIL_LANES', '1')
    try {
      inSpam()
      graphConversation = { status: 200, body: { value: [graphMessage('o-junk', '2026-09-20T09:00:00Z', { parentFolderId: 'folder-junk' }), graphMessage('o-new', '2026-09-21T09:00:00Z')] } }
      await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
      expect(rows()[0]).toMatchObject({ folder: 'inbox', provider_message_id: 'o-new', trust_message_id: 'o-junk' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves Deleted Items out and indexes the conversation by its newest message left', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-o', workspace_id: WS, user_id: 'user-1', provider: 'microsoft', provider_thread_id: "conv-'1", provider_message_id: 'o-draft', is_draft: true },
    ])
    graphConversation = {
      status: 200,
      body: {
        value: [
          graphMessage('o-first', '2026-09-20T09:00:00Z'),
          graphMessage('o-draft-moved', '2026-09-24T05:02:00Z', { isDraft: true, parentFolderId: 'folder-deleted' }),
          graphMessage('o-simon', '2026-09-23T14:40:00Z'),
        ],
      },
    }
    await expect(indexOutlookThread(db(), target({ threadId: "conv-'1" }))).resolves.toBe('indexed')
    expect(rows()[0]).toMatchObject({ provider_message_id: 'o-simon', is_draft: false, message_count: 2, needs_reply: true, from_email: 'simon@harborline.io' })
    const params = new URL(urls.find((u) => u.startsWith(`${GRAPH}/messages?`))!).searchParams
    expect(params.get('$filter')).toBe("conversationId eq 'conv-''1'")
  })

  it('a draft still waiting in the conversation keeps it a draft', async () => {
    graphConversation = {
      status: 200,
      body: {
        value: [
          graphMessage('o-simon', '2026-09-23T14:40:00Z'),
          graphMessage('o-draft', '2026-09-24T05:02:00Z', { isDraft: true, parentFolderId: 'folder-drafts' }),
        ],
      },
    }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0]).toMatchObject({ provider_message_id: 'o-draft', is_draft: true })
  })

  it('gone when only Deleted Items hold the conversation; nothing is written', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('o-draft-moved', '2026-09-24T05:02:00Z', { parentFolderId: 'folder-deleted' })] } }
    await expect(indexOutlookThread(db(), target({ threadId: 'conv-1' }))).resolves.toBe('gone')
    expect(rows()).toEqual([])
  })

  it.each([
    ['the conversation cannot be listed', () => { graphConversation = { status: 500 } }],
    ['the Deleted Items folder cannot be told apart', () => { deletedItems = { status: 403 } }],
  ])('unreadable when %s; nothing is written', async (_label, arrange) => {
    graphConversation = { status: 200, body: { value: [graphMessage('o-simon', '2026-09-23T14:40:00Z')] } }
    arrange()
    await expect(indexOutlookThread(db(), target({ threadId: 'conv-1' }))).resolves.toBe('unreadable')
    expect(rows()).toEqual([])
  })

  it.each(['no_reply@example.com', 'do_not_reply@example.com', 'service@no-reply.example.com'])
  ('marks Outlook %s ineligible using the shared address policy', async address => {
    graphConversation = { status: 200, body: { value: [graphMessage('auto', '2026-10-03T12:00:00Z',
      { from: { emailAddress: { address } } })] } }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'notification' })
  })

  it('requests Outlook Reply-To and keeps a forwarded human request eligible', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('forwarded', '2026-10-03T12:00:00Z',
      { from: { emailAddress: { address: 'no_reply@example.com' } },
        replyTo: [{ emailAddress: { address: 'jane@example.com' } }] })] } }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    const messageUrl = new URL(urls.find(url => url.startsWith(`${GRAPH}/messages?`))!)
    expect(messageUrl.searchParams.get('$select')!.split(',')).toContain('replyTo')
    expect(rows()[0]).toMatchObject({ needs_reply: true, auto_classified: 'personal', from_email: 'no_reply@example.com' })
  })

  it('asks Graph for the headers and holds an out-of-office (Auto-Submitted) back', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('oof', '2026-10-03T12:00:00Z',
      { internetMessageHeaders: [{ name: 'Auto-Submitted', value: 'auto-replied' }] })] } }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    const messageUrl = new URL(urls.find(url => url.startsWith(`${GRAPH}/messages?`))!)
    expect(messageUrl.searchParams.get('$select')!.split(',')).toContain('internetMessageHeaders')
    expect(rows()[0]).toMatchObject({ needs_reply: false, auto_classified: 'notification', from_email: 'simon@harborline.io' })
  })
})

describe('the sync indexes each thread it reads through them', () => {
  it('Gmail: every thread Gmail lists is indexed; one Gmail no longer has is skipped, not counted', async () => {
    accounts.all = [{ token: 'g-tok', email: 'liam@dial8.ai', provider: 'google', accountId: 'acct-work' }]
    gmailList = { status: 200, body: { threads: [{ id: 't1' }, { id: 't2' }] } }
    gmailThreads.t1 = { status: 200, body: { id: 't1', messages: [SIMON] } }
    await expect(syncEmailThreads('user-1', WS, true)).resolves.toEqual({ synced: 1 })
    expect(rows()).toEqual([expect.objectContaining({ provider_thread_id: 't1', account_id: 'acct-work', folder: 'inbox' })])
  })

  it('Outlook: each conversation among the listed messages is indexed by its newest; the listing leaves is_draft alone', async () => {
    accounts.all = [{ token: 'm-tok', email: 'liam@dial8.ai', provider: 'microsoft', accountId: 'acct-outlook' }]
    fake.seed('email_thread_index', [
      { id: 'idx-o', workspace_id: WS, user_id: 'user-1', provider: 'microsoft', provider_thread_id: 'conv-1', is_draft: true },
    ])
    graphList = {
      status: 200,
      body: {
        value: [
          listed('o-2', '2026-09-24T05:02:00Z'),
          listed('o-1', '2026-09-23T14:40:00Z'),
          listed('o-9', '2026-09-22T10:00:00Z', { conversationId: 'conv-2' }),
        ],
      },
    }
    await expect(syncEmailThreads('user-1', WS, true)).resolves.toEqual({ synced: 2 })
    const byThread = Object.fromEntries(rows().map((r) => [r.provider_thread_id, r]))
    expect(byThread['conv-1']).toMatchObject({ id: 'idx-o', provider_message_id: 'o-2', message_count: 2, is_draft: true })
    expect(byThread['conv-2']).toMatchObject({ provider_message_id: 'o-9', account_id: 'acct-outlook' })
    expect(byThread['conv-2']).not.toHaveProperty('is_draft')
    const listUrl = new URL(urls.find((u) => u.startsWith(`${GRAPH}/messages?`))!)
    expect(listUrl.searchParams.get('$select')?.split(',')).not.toContain('isDraft')
  })
})

describe('a mailbox linked to several workspaces: each keeps its own current copy', () => {
  const WS2 = 'f6000000-0000-4000-8000-000000000002'
  const copies = () =>
    rows()
      .map((r) => [r.workspace_id, r.folder, r.linked_contact_id] as const)
      .sort(([a], [b]) => String(a).localeCompare(String(b)))

  beforeEach(() => {
    fake.seed('connected_account_workspace', [
      { account_id: 'acct-work', workspace_id: WS },
      { account_id: 'acct-work', workspace_id: WS2 },
    ])
    fake.seed('contact', [
      { id: 'simon-here', workspace_id: WS, email: 'simon@harborline.io' },
      { id: 'simon-there', workspace_id: WS2, email: 'simon@harborline.io' },
    ])
  })

  it("Gmail: the copy one workspace has is updated, the other gets its own, each linked to its own workspace's contact", async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', folder: 'drafts' },
    ])
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await expect(indexGmailThread(db(), target())).resolves.toBe('indexed')
    expect(copies()).toEqual([
      [WS, 'inbox', 'simon-here'],
      [WS2, 'inbox', 'simon-there'],
    ])
    expect(rows().find((r) => r.workspace_id === WS)?.id).toBe('idx-1')
  })

  it('Outlook: the conversation is written into both', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('o-simon', '2026-09-23T14:40:00Z')] } }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(copies()).toEqual([
      [WS, undefined, 'simon-here'],
      [WS2, undefined, 'simon-there'],
    ])
  })

  it('the sync, run from either workspace, writes every thread it reads into both', async () => {
    accounts.all = [{ token: 'g-tok', email: 'liam@dial8.ai', provider: 'google', accountId: 'acct-work' }]
    gmailList = { status: 200, body: { threads: [{ id: 't1' }] } }
    gmailThreads.t1 = { status: 200, body: { id: 't1', messages: [SIMON] } }
    await syncEmailThreads('user-1', WS2, true)
    expect(copies()).toEqual([
      [WS, 'inbox', 'simon-here'],
      [WS2, 'inbox', 'simon-there'],
    ])
  })

  it('named workspaces only: a discarded draft re-reads one copy at a time', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', folder: 'drafts' },
      { id: 'idx-2', workspace_id: WS2, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', folder: 'drafts' },
    ])
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await indexGmailThread(db(), target({ workspaceIds: [WS2] }))
    expect(copies()).toEqual([
      [WS, 'drafts', undefined],
      [WS2, 'inbox', 'simon-there'],
    ])
  })
})

/** Important mail (migration 745) and a "no reply needed" decision, through a re-read of the same email. */
describe('what was decided about the newest message', () => {
  const seed = (over: Record<string, unknown>) =>
    fake.seed('email_thread_index', [{ id: 'idx-1', workspace_id: WS, user_id: 'user-1', account_id: 'acct-work', provider: 'google', provider_thread_id: 'thr-1', provider_message_id: 'm-simon', folder: 'inbox', needs_reply: false, important_reason: 'plans', important_message_id: 'm-simon', ...over }])

  it('stays when the email is opened or starred (read again, the same newest message)', async () => {
    seed({})
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: false, important_reason: 'plans' })
  })

  it('a new message is judged again: it may need a reply, and the reason waits for its own answer', async () => {
    seed({ provider_message_id: 'm-old' })
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ needs_reply: true, important_reason: 'plans' })
  })

  it('the person’s own reply, sent anywhere, empties the reason; their draft doesn’t', async () => {
    seed({})
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON, DRAFT] } }
    await indexGmailThread(db(), target())
    expect(rows()[0].important_reason).toBe('plans')
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON, REPLY] } }
    await indexGmailThread(db(), target())
    expect(rows()[0].important_reason).toBeNull()
  })

  it('Outlook: a reply the listing wrote first (it can’t say what is a draft) empties it at the next read; one they chose to show since stays', async () => {
    graphConversation = { status: 200, body: { value: [graphMessage('o-reply', '2026-09-23T14:40:00Z', { from: { emailAddress: { name: 'Liam', address: 'liam@dial8.ai' } } })] } }
    seed({ provider: 'microsoft', provider_thread_id: 'conv-1', provider_message_id: 'o-reply', important_message_id: 'o-reply' })
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0].important_reason).toBe('plans')
    rows()[0].important_message_id = 'o-old'
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0].important_reason).toBeNull()
  })

  it('Outlook: so does a reply sent there', async () => {
    seed({ provider: 'microsoft', provider_thread_id: 'conv-1' })
    graphConversation = { status: 200, body: { value: [graphMessage('o-reply', '2026-09-23T14:40:00Z', { from: { emailAddress: { name: 'Liam', address: 'liam@dial8.ai' } } })] } }
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0].important_reason).toBeNull()
  })
})

/**
 * The sync's race with a local change (Liam, 11-24: archived invites back in
 * the inbox). A sync reads the thread from the mailbox; our archive (or a
 * read, a move) lands at the mailbox and in the index; then the sync writes
 * what it read. Its copy of the mailbox state is older than the row's: the row
 * keeps the archive, and takes the rest of what was read.
 */
describe('a sync that read the mailbox before a local change does not undo it', () => {
  /** The local change as thread-triage.ts and email-client.ts write it: the new state, stamped synced_at. */
  const localChange = (patch: Record<string, unknown>) => () => {
    const row = rows()[0]
    Object.assign(row, patch, { synced_at: new Date(Date.now() + 1000).toISOString() })
  }

  it('Gmail: labels read with INBOX, then our archive, then the stale write: the row stays archived', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', provider_message_id: 'm-simon', folder: 'inbox', is_unread: true, message_count: 1, synced_at: '2026-11-24T09:00:00.000Z' },
    ])
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    afterRead = localChange({ folder: 'archive', is_unread: false })
    await expect(indexGmailThread(db(), target())).resolves.toBe('indexed')
    expect(rows()).toHaveLength(1)
    // The mailbox state is the archive's; the rest is what the sync read.
    expect(rows()[0]).toMatchObject({ folder: 'archive', is_unread: false, provider_message_id: 'm-simon', needs_reply: true, account_id: 'acct-work' })
    expect(rows()[0].label_ids).toBeUndefined()
  })

  it('Gmail: a row last written before the read takes all of it (the archive reached Gmail first)', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', folder: 'archive', is_unread: false, synced_at: '2026-11-24T09:00:00.000Z' },
    ])
    // Moved back to the inbox at Gmail (elsewhere), read after: the sync is the newer word.
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ folder: 'inbox', is_unread: true, label_ids: ['INBOX', 'UNREAD'] })
    expect(String(rows()[0].synced_at) > '2026-11-24T09:00:00.000Z').toBe(true)
  })

  it('Gmail: a new message the stale read saw still lands (its id is what says mail arrived)', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-1', provider_message_id: 'm-simon', folder: 'inbox', message_count: 1, synced_at: '2026-11-24T09:00:00.000Z' },
    ])
    const LATER = gmailMessage('m-later', ['INBOX', 'UNREAD'], 'Simon Åkerlund <simon@harborline.io>', '1790400000000')
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON, LATER] } }
    afterRead = localChange({ folder: 'archive' })
    await indexGmailThread(db(), target())
    expect(rows()[0]).toMatchObject({ folder: 'archive', provider_message_id: 'm-later', message_count: 2, last_message_at: new Date(1790400000000).toISOString() })
  })

  it('Outlook: a read state and a moved message id written after the read stay; Outlook writes no folder either way', async () => {
    fake.seed('email_thread_index', [
      { id: 'idx-1', workspace_id: WS, user_id: 'user-1', provider: 'microsoft', provider_thread_id: 'conv-1', provider_message_id: 'msg-1', folder: 'inbox', is_unread: true, synced_at: '2026-11-24T09:00:00.000Z' },
    ])
    graphConversation = { status: 200, body: { value: [graphMessage('msg-1', '2026-11-24T08:00:00Z')] } }
    // Our archive moved the message (a new id) and marked the thread read, between the read and the write.
    afterRead = localChange({ folder: 'archive', is_unread: false, provider_message_id: 'msg-1-moved' })
    await indexOutlookThread(db(), target({ threadId: 'conv-1' }))
    expect(rows()[0]).toMatchObject({ folder: 'archive', is_unread: false, provider_message_id: 'msg-1-moved', needs_reply: true })
  })
})

/**
 * The daily cron's and the Sync button's Gmail pass (syncEmailThreads,
 * incremental): its cursor is the mailbox's own checkpoint, the push path's
 * email_sync_state.gmail_history_id, read and never moved here. Every page of
 * history is read and the newest changes are kept under the cap; an expired
 * checkpoint reads the last 30 days, and any other refusal says so.
 */
describe('the Gmail sync’s cursor', () => {
  const GOOGLE_ACCOUNT = { token: 'g-tok', email: 'liam@dial8.ai', provider: 'google', accountId: 'acct-work' }
  const added = (...threadIds: string[]) => ({ messagesAdded: threadIds.map((threadId) => ({ message: { id: `m-${threadId}`, threadId } })) })
  const read = () => urls.filter((u) => u.startsWith(`${GMAIL}/threads/`)).map((u) => decodeURIComponent(u.slice(`${GMAIL}/threads/`.length).split('?')[0]))
  let warn: ReturnType<typeof vi.spyOn>
  let error: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    accounts.all = [GOOGLE_ACCOUNT]
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    error = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    warn.mockRestore()
    error.mockRestore()
  })

  it('reads history from the mailbox’s own checkpoint, and leaves the checkpoint where it was', async () => {
    fake.seed('email_sync_state', [{ id: 's-1', user_id: 'user-1', provider: 'google', account_id: 'acct-work', gmail_history_id: '500' }])
    gmailHistory = { '': { status: 200, body: { history: [added('thr-1')], historyId: '520' } } }
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await expect(syncEmailThreads('user-1', WS, false)).resolves.toEqual({ synced: 1 })
    const history = urls.find((u) => u.startsWith(`${GMAIL}/history?`))!
    expect(new URL(history).searchParams.get('startHistoryId')).toBe('500')
    expect(urls.some((u) => u.startsWith(`${GMAIL}/threads?`))).toBe(false)
    // The push path moves it (it triages what it passes); this pass never does.
    expect(fake.rows('email_sync_state')[0].gmail_history_id).toBe('500')
  })

  it('a legacy index row’s history_id (one a triage stamped newest) no longer steers it: no checkpoint is the last 30 days', async () => {
    fake.seed('email_thread_index', [{ id: 'idx-old', workspace_id: WS, user_id: 'user-1', provider: 'google', provider_thread_id: 'thr-9', history_id: 'stale-1', synced_at: '2026-11-25T00:00:00.000Z' }])
    gmailList = { status: 200, body: { threads: [{ id: 'thr-1' }] } }
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await syncEmailThreads('user-1', WS, false)
    expect(urls.some((u) => u.includes('stale-1'))).toBe(false)
    expect(urls.some((u) => u.startsWith(`${GMAIL}/history?`))).toBe(false)
    expect(read()).toEqual(['thr-1'])
    // Left on the row (nothing reads it now).
    expect(fake.rows('email_thread_index').find((r) => r.id === 'idx-old')!.history_id).toBe('stale-1')
  })

  it('an expired checkpoint (404) reads the last 30 days instead, said once', async () => {
    fake.seed('email_sync_state', [{ id: 's-1', user_id: 'user-1', provider: 'google', account_id: 'acct-work', gmail_history_id: '1' }])
    gmailHistory = { status: 404 }
    gmailList = { status: 200, body: { threads: [{ id: 'thr-1' }] } }
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await expect(syncEmailThreads('user-1', WS, false)).resolves.toEqual({ synced: 1 })
    expect(read()).toEqual(['thr-1'])
    const expired = warn.mock.calls.filter((c) => String(c[0]).includes('checkpoint expired'))
    expect(expired).toHaveLength(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('another refusal is logged with its status, never a silent nothing (and the last 30 days are read)', async () => {
    fake.seed('email_sync_state', [{ id: 's-1', user_id: 'user-1', provider: 'google', account_id: 'acct-work', gmail_history_id: '500' }])
    gmailHistory = { status: 500 }
    gmailList = { status: 200, body: { threads: [{ id: 'thr-1' }] } }
    gmailThreads['thr-1'] = { status: 200, body: { id: 'thr-1', messages: [SIMON] } }
    await expect(syncEmailThreads('user-1', WS, false)).resolves.toEqual({ synced: 1 })
    expect(error.mock.calls.some((c) => /Gmail history read failed.*500/.test(String(c[0])))).toBe(true)
  })

  it('reads every page of history', async () => {
    fake.seed('email_sync_state', [{ id: 's-1', user_id: 'user-1', provider: 'google', account_id: 'acct-work', gmail_history_id: '500' }])
    gmailHistory = {
      '': { status: 200, body: { history: [added('thr-1')], historyId: '510', nextPageToken: 'p2' } },
      p2: { status: 200, body: { history: [{ labelsRemoved: [{ message: { id: 'm-2', threadId: 'thr-2' }, labelIds: ['INBOX'] }] }], historyId: '520' } },
    }
    for (const id of ['thr-1', 'thr-2']) gmailThreads[id] = { status: 200, body: { id, messages: [SIMON] } }
    await syncEmailThreads('user-1', WS, false)
    expect(read().sort()).toEqual(['thr-1', 'thr-2'])
  })

  it('over the cap, keeps the newest changes (history comes oldest first)', async () => {
    fake.seed('email_sync_state', [{ id: 's-1', user_id: 'user-1', provider: 'google', account_id: 'acct-work', gmail_history_id: '500' }])
    const ids = Array.from({ length: SYNC_MAX_THREADS + 20 }, (_, i) => `t-${String(i).padStart(3, '0')}`)
    gmailHistory = { '': { status: 200, body: { history: ids.map((id) => added(id)), historyId: '900' } } }
    for (const id of ids) gmailThreads[id] = { status: 200, body: { id, messages: [SIMON] } }
    await syncEmailThreads('user-1', WS, false)
    expect(read()).toHaveLength(SYNC_MAX_THREADS)
    expect(new Set(read())).toEqual(new Set(ids.slice(20)))
    expect(read()[0]).toBe(ids.at(-1))
  })

  it('historyThreadIdsNewestFirst: each thread once, by its newest change', () => {
    expect(historyThreadIdsNewestFirst([added('a', 'b'), { labelsAdded: [{ message: { threadId: 'a' } }] }, added('c')])).toEqual(['c', 'a', 'b'])
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

/**
 * The agent's inbox triage (src/lib/email/thread-triage.ts, GEN-1166): each
 * thread's state is read from its own mailbox first, only what changes is
 * applied, and the undo is exactly the inverse. Gmail and Outlook are played
 * by a fetch double that keeps each mailbox's labels / folders, so a change
 * followed by its undo can be checked to leave the mailbox as it was.
 */

let db: FakeSupabase
let mailbox: { provider: 'google' | 'microsoft'; token: string; email: string | null; accountId: string | null } | null
const sentry = vi.hoisted(() => ({ messages: [] as Array<{ msg: string; ctx: { tags: Record<string, string>; extra: Record<string, unknown> } }> }))
vi.mock('@sentry/nextjs', () => ({ captureMessage: (msg: string, ctx: never) => sentry.messages.push({ msg, ctx }) }))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => db }))
vi.mock('@/lib/email/thread-mailbox', () => ({
  mailboxesForThread: async function* () {
    if (mailbox) yield mailbox
  },
}))

const { changeEmailThreads, effectiveChange, groupUndo, rearchiveMutedArrivals } = await import('@/lib/email/thread-triage')

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const GRAPH = 'https://graph.microsoft.com/v1.0/me'

// ── A Gmail double: threads of messages with label ids, and a label list ──
let gmailThreads: Record<string, Array<{ id: string; labelIds: string[]; internalDate: string }>>
let gmailLabels: Array<{ id: string; name: string; type?: string }>
// ── A Graph double: conversations of messages in folders ──
let graphMessages: Array<{ id: string; conversationId: string; isRead: boolean; isDraft?: boolean; parentFolderId: string; flag?: { flagStatus: string }; categories?: string[]; receivedDateTime: string }>
let calls: Array<{ method: string; url: string; body?: unknown }>

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input)
  const method = init?.method ?? 'GET'
  const body = init?.body ? JSON.parse(String(init.body)) : undefined
  calls.push({ method, url, body })

  if (url.startsWith(GMAIL)) {
    const path = url.slice(GMAIL.length)
    const thread = /^\/threads\/([^/?]+)\?format=minimal$/.exec(path)
    if (thread && method === 'GET') {
      const messages = gmailThreads[decodeURIComponent(thread[1])]
      return Promise.resolve(messages ? json({ messages }) : json({}, 404))
    }
    const modify = /^\/(threads|messages)\/([^/]+)\/modify$/.exec(path)
    if (modify && method === 'POST') {
      const id = decodeURIComponent(modify[2])
      const targets = modify[1] === 'threads'
        ? gmailThreads[id] ?? []
        : Object.values(gmailThreads).flat().filter((m) => m.id === id)
      for (const m of targets) {
        m.labelIds = m.labelIds.filter((l) => !(body.removeLabelIds ?? []).includes(l))
        for (const l of body.addLabelIds ?? []) if (!m.labelIds.includes(l)) m.labelIds.push(l)
      }
      return Promise.resolve(json({}))
    }
    if (path === '/labels' && method === 'GET') return Promise.resolve(json({ labels: gmailLabels }))
    if (path === '/labels' && method === 'POST') {
      const label = { id: `Label_${gmailLabels.length + 1}`, name: body.name, type: 'user' }
      gmailLabels.push(label)
      return Promise.resolve(json(label))
    }
  }

  if (url.startsWith(GRAPH)) {
    const path = url.slice(GRAPH.length)
    const folder = /^\/mailFolders\/(\w+)\?\$select=id$/.exec(path)
    if (folder) return Promise.resolve(json({ id: `folder-${folder[1]}` }))
    if (path.startsWith('/messages?')) {
      const filter = new URL(url).searchParams.get('$filter') ?? ''
      const conversation = /conversationId eq '(.*)'/.exec(filter)?.[1]
      return Promise.resolve(json({ value: graphMessages.filter((m) => m.conversationId === conversation).map((m) => ({ ...m })) }))
    }
    const move = /^\/messages\/([^/]+)\/move$/.exec(path)
    if (move && method === 'POST') {
      const m = graphMessages.find((x) => x.id === decodeURIComponent(move[1]))
      if (m) m.parentFolderId = `folder-${body.destinationId}`
      // Graph answers with the moved message, under a new id (the double keeps the old one, for the tests' lookups).
      return Promise.resolve(json({ ...m, id: `${m?.id}-moved` }))
    }
    const patch = /^\/messages\/([^/?]+)$/.exec(path)
    if (patch && method === 'PATCH') {
      const m = graphMessages.find((x) => x.id === decodeURIComponent(patch[1]))
      if (m) Object.assign(m, body)
      return Promise.resolve(json({}))
    }
  }
  return Promise.resolve(json({ error: `unexpected ${method} ${url}` }, 500))
}

const GOOGLE = { provider: 'google' as const, token: 'g-tok', email: 'me@gmail.com', accountId: 'acct-g' }
const MICROSOFT = { provider: 'microsoft' as const, token: 'm-tok', email: 'me@outlook.com', accountId: 'acct-m' }

beforeEach(() => {
  db = makeFakeSupabase()
  sentry.messages.length = 0
  mailbox = GOOGLE
  calls = []
  gmailLabels = [
    { id: 'INBOX', name: 'INBOX', type: 'system' },
    { id: 'UNREAD', name: 'UNREAD', type: 'system' },
    { id: 'Label_1', name: 'Receipts', type: 'user' },
  ]
  gmailThreads = {
    amazon: [
      { id: 'a1', labelIds: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'], internalDate: '1000' },
      { id: 'a2', labelIds: ['INBOX', 'UNREAD'], internalDate: '2000' },
    ],
    archived: [{ id: 'z1', labelIds: ['Label_1'], internalDate: '1000' }],
    trashed: [{ id: 't1', labelIds: ['TRASH'], internalDate: '1000' }],
  }
  graphMessages = [
    { id: 'o1', conversationId: 'conv-1', isRead: false, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-27T08:00:00Z' },
    { id: 'o2', conversationId: 'conv-1', isRead: true, parentFolderId: 'folder-sentitems', receivedDateTime: '2026-10-27T09:00:00Z' },
    { id: 'o3', conversationId: 'conv-1', isRead: true, parentFolderId: 'folder-deleteditems', receivedDateTime: '2026-10-27T10:00:00Z' },
  ]
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const STATE = { inInbox: true, archived: false, unread: true, starred: false, labels: new Set<string>(['receipts']), muted: false }

describe('effectiveChange', () => {
  it('keeps only what changes the thread, and inverts it', () => {
    expect(effectiveChange(STATE, { archive: true, read: true, star: false, addLabels: ['Receipts', 'Travel'], removeLabels: ['Old'] })).toEqual({
      applied: { archive: true, read: true, addLabels: ['Travel'] },
      undo: { archive: false, read: false, removeLabels: ['Travel'] },
    })
  })

  it('changes nothing already so', () => {
    expect(effectiveChange({ ...STATE, inInbox: false, archived: true, unread: false }, { archive: true, read: true })).toEqual({ applied: {}, undo: {} })
  })

  it('moves back to the inbox only a thread that is archived (an Outlook thread filed elsewhere stays)', () => {
    expect(effectiveChange({ ...STATE, inInbox: false, archived: true }, { archive: false })).toEqual({ applied: { archive: false }, undo: { archive: true } })
    expect(effectiveChange({ ...STATE, inInbox: false, archived: false }, { archive: false })).toEqual({ applied: {}, undo: {} })
  })

  it('mute archives a thread in the inbox, and its undo brings it back unmuted', () => {
    expect(effectiveChange(STATE, { mute: true })).toEqual({
      applied: { archive: true, mute: true },
      undo: { archive: false, mute: false },
    })
  })

  it('unmute leaves the thread where it is', () => {
    expect(effectiveChange({ ...STATE, inInbox: false, muted: true }, { mute: false })).toEqual({
      applied: { mute: false },
      undo: { mute: true },
    })
  })

  it('removes a label it has, case-insensitively, and puts it back on undo', () => {
    expect(effectiveChange(STATE, { removeLabels: ['RECEIPTS'] })).toEqual({
      applied: { removeLabels: ['RECEIPTS'] },
      undo: { addLabels: ['RECEIPTS'] },
    })
  })
})

describe('changeEmailThreads on Gmail', () => {
  it('archives and marks read in one thread call, and the index row follows', async () => {
    db.seed('email_thread_index', [{ id: 'r1', user_id: 'u-1', provider_thread_id: 'amazon', account_id: 'acct-g', folder: 'inbox', is_unread: true, synced_at: '2026-11-24T09:00:00.000Z' }])
    const before = new Date().toISOString()
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true, read: true })
    expect(outcome).toMatchObject({ threadId: 'amazon', status: 'changed', applied: { archive: true, read: true }, undo: { archive: false, read: false } })
    expect(calls.filter((c) => c.method === 'POST')).toEqual([
      { method: 'POST', url: `${GMAIL}/threads/amazon/modify`, body: { removeLabelIds: ['INBOX', 'UNREAD'] } },
    ])
    expect(gmailThreads.amazon.every((m) => !m.labelIds.includes('INBOX') && !m.labelIds.includes('UNREAD'))).toBe(true)
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'archive', is_unread: false })
    // Stamped: a sync that read Gmail before this doesn't put the inbox back (email-sync.ts writeThreadCopies).
    expect(String(db.rows('email_thread_index')[0].synced_at) >= before).toBe(true)
  })

  it('its undo puts the thread back in the inbox, unread on the newest message', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true, read: true })
    const [undone] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], outcome.undo!)
    expect(undone.status).toBe('changed')
    expect(gmailThreads.amazon.map((m) => m.labelIds.includes('INBOX'))).toEqual([true, true])
    // Unread goes back on the newest message only, as Gmail's own button does.
    expect(gmailThreads.amazon.map((m) => m.labelIds.includes('UNREAD'))).toEqual([false, true])
  })

  it('changes nothing on a thread already archived, and offers no undo', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['archived'], { archive: true })
    expect(outcome).toMatchObject({ status: 'unchanged' })
    expect(outcome.undo).toBeUndefined()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  // Liam, 11-24: "I click the check box and the emails … goes away then after a few second it reappears". The
  // mailbox had the thread archived already (elsewhere), the index still read it "inbox", and the Inbox lists the index.
  it('a thread already archived in the mailbox but still "inbox" in the index: the index follows the mailbox', async () => {
    db.seed('email_thread_index', [{ id: 'r9', user_id: 'u-1', provider_thread_id: 'archived', account_id: 'acct-g', folder: 'inbox', is_unread: false }])
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['archived'], { archive: true })
    expect(outcome).toMatchObject({ status: 'unchanged' })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'archive' })
  })

  it('adds an existing label by name and makes a missing one', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { addLabels: ['receipts', 'Shopping'] })
    expect(outcome).toMatchObject({ status: 'changed', applied: { addLabels: ['receipts', 'Shopping'] }, createdLabels: ['Shopping'] })
    expect(gmailLabels.map((l) => l.name)).toContain('Shopping')
    expect(gmailThreads.amazon[0].labelIds).toEqual(expect.arrayContaining(['Label_1', 'Label_4']))
  })

  it('names a label to remove that the mailbox lacks, and removes the rest', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['archived'], { removeLabels: ['Receipts', 'Nope'] })
    expect(outcome).toMatchObject({ status: 'changed', applied: { removeLabels: ['Receipts'] }, unknownLabels: ['Nope'] })
    expect(gmailThreads.archived[0].labelIds).toEqual([])
  })

  it('stars the newest message only', async () => {
    await changeEmailThreads('u-1', 'ws-1', ['amazon'], { star: true })
    expect(gmailThreads.amazon.map((m) => m.labelIds.includes('STARRED'))).toEqual([false, true])
  })

  it('refuses a thread in Trash or Spam, and says it is there', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['trashed'], { archive: false })
    expect(outcome).toMatchObject({ status: 'failed', trashed: true, error: expect.stringMatching(/Trash or Spam/) })
  })

  it('skipStarred leaves a thread starred on any message, read live (the index holds only the newest’s)', async () => {
    gmailThreads.amazon[0].labelIds.push('STARRED')
    const [kept] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true }, { skipStarred: true })
    expect(kept).toMatchObject({ status: 'unchanged', kept: 'starred' })
    expect(gmailThreads.amazon.every((m) => m.labelIds.includes('INBOX'))).toBe(true)
    // Without it, the archive goes ahead.
    const [moved] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(moved.status).toBe('changed')
  })

  it('reports a thread no mailbox holds', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['nowhere'], { archive: true })
    expect(outcome.status).toBe('not_found')
  })

  it('no mailbox to read at all (a token that won’t refresh) is a failure, not a thread that is gone', async () => {
    mailbox = null
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: false })
    expect(outcome).toMatchObject({ status: 'failed', error: expect.stringMatching(/could be reached/) })
    expect(outcome.trashed).toBeUndefined()
  })

  it('a change that partly landed fails with its undo, which puts back only what landed', async () => {
    // The thread call (archive) goes through; the star on the newest message is refused.
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/messages/a2/modify') ? Promise.resolve(json({}, 500)) : fakeFetch(input, init)))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true, star: true })
    expect(outcome).toMatchObject({ status: 'failed', undo: { archive: false, star: false } })
    expect(groupUndo([outcome])).toEqual([{ threadIds: ['amazon'], change: { archive: false, star: false } }])
    vi.stubGlobal('fetch', vi.fn(fakeFetch))
    const [undone] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], outcome.undo!)
    expect(undone).toMatchObject({ status: 'changed', applied: { archive: false } })
    expect(gmailThreads.amazon.every((m) => m.labelIds.includes('INBOX') && !m.labelIds.includes('STARRED'))).toBe(true)
  })

  it('a change refused before anything landed has no undo', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/modify') ? Promise.resolve(json({}, 403)) : fakeFetch(input, init)))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(outcome.status).toBe('failed')
    expect(outcome.undo).toBeUndefined()
  })

  it('says why a refused change failed, and still changes the other threads', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/threads/amazon/modify') ? Promise.resolve(json({}, 403)) : fakeFetch(input, init)))
    gmailThreads.second = [{ id: 's1', labelIds: ['INBOX'], internalDate: '1' }]
    const outcomes = await changeEmailThreads('u-1', 'ws-1', ['amazon', 'second'], { archive: true })
    expect(outcomes.map((o) => o.status)).toEqual(['failed', 'changed'])
    // In plain words, and its code: an older connection without the modify scope.
    // A Gmail 403 without a code is read as the grant: it says what Gmail lets the app do.
    expect(outcomes[0].account).toContain('@')
    expect(outcomes[0]).toMatchObject({ reason: 'permission', provider: 'google', httpStatus: 403, error: 'Gmail needs permission to change your mail. Update access in Settings › Connectors.' })
  })
})

/**
 * Incoming's Done on a thread that isn't in the inbox at all (Liam, 11-24:
 * "That email could not be archived. It's back in the list."): the index
 * follows the mailbox, and the outcome says the thread is out of the inbox,
 * while its status still says what happened at the mailbox. A real failure
 * says why, in plain words, and is reported (never the mail).
 */
describe('a thread that isn’t in the inbox at all, and why a change failed', () => {
  const seedRow = (thread: string, over: Record<string, unknown> = {}) =>
    db.seed('email_thread_index', [{ id: `r-${thread}`, user_id: 'u-1', workspace_id: 'ws-1', provider: 'google', provider_thread_id: thread, account_id: 'acct-g', folder: 'inbox', ...over }])

  it('deleted at Gmail: archive drops its index rows, not_found, out of the inbox', async () => {
    seedRow('deleted')
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['deleted'], { archive: true })
    expect(outcome).toMatchObject({ status: 'not_found', outOfInbox: 'gone', error: expect.stringMatching(/Gmail no longer has this email/) })
    expect(db.rows('email_thread_index')).toEqual([])
    expect(sentry.messages).toEqual([])
  })

  it('deleted at Gmail: a change that isn’t an archive leaves the index alone', async () => {
    seedRow('deleted')
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['deleted'], { star: true })
    expect(outcome.status).toBe('not_found')
    expect(outcome.outOfInbox).toBeUndefined()
    expect(db.rows('email_thread_index')).toHaveLength(1)
  })

  it('an id Gmail refuses (400) is not a thread that is gone: nothing dropped, and it is reported', async () => {
    seedRow('bad-id')
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (String(input).includes('/threads/bad-id') ? Promise.resolve(json({}, 400)) : fakeFetch(input, init))))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['bad-id'], { archive: true })
    expect(outcome).toMatchObject({ status: 'not_found', reason: 'unreadable' })
    expect(outcome.outOfInbox).toBeUndefined()
    expect(db.rows('email_thread_index')).toHaveLength(1)
    expect(sentry.messages.map((m) => m.ctx.tags['triage.reason'])).toEqual(['unreadable'])
  })

  it('in Trash at Gmail: a plain archive is already done, and the index says Trash', async () => {
    seedRow('trashed')
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['trashed'], { archive: true })
    expect(outcome).toMatchObject({ status: 'unchanged', outOfInbox: 'trash' })
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'trash' })
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('in Spam at Gmail: its folder is Spam; a change that isn’t an archive still fails, and isn’t reported', async () => {
    gmailThreads.junk = [{ id: 'j1', labelIds: ['SPAM'], internalDate: '1' }]
    seedRow('junk')
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['junk'], { star: true })
    expect(outcome).toMatchObject({ status: 'failed', trashed: true, reason: 'trash', error: expect.stringMatching(/in Spam at Gmail/) })
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'spam' })
    expect(sentry.messages).toEqual([])
  })

  it('wholly in Deleted Items at Outlook: archive is already done, the index says Trash', async () => {
    mailbox = MICROSOFT
    graphMessages = [{ id: 'd1', conversationId: 'conv-del', isRead: true, parentFolderId: 'folder-deleteditems', receivedDateTime: '2026-10-27T08:00:00Z' }]
    seedRow('conv-del', { provider: 'microsoft', account_id: 'acct-m' })
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-del'], { archive: true })
    expect(outcome).toMatchObject({ status: 'unchanged', outOfInbox: 'trash' })
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'trash' })
  })

  it('gone at Outlook (no message at all): archive drops its rows', async () => {
    mailbox = MICROSOFT
    seedRow('conv-none', { provider: 'microsoft', account_id: 'acct-m' })
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-none'], { archive: true })
    expect(outcome).toMatchObject({ status: 'not_found', outOfInbox: 'gone', error: expect.stringMatching(/Outlook no longer has this email/) })
    expect(db.rows('email_thread_index')).toEqual([])
  })

  it('no mailbox could be reached: names the provider to reconnect, and is reported as not reached', async () => {
    mailbox = null
    seedRow('amazon')
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'reconnect', provider: 'google', error: expect.stringMatching(/^Gmail needs reconnecting in Settings › Connectors/) })
    expect(sentry.messages).toHaveLength(1)
    expect(sentry.messages[0].ctx.tags).toMatchObject({ 'triage.status': 'failed', 'triage.reason': 'reconnect', 'triage.provider': 'google', 'triage.mailbox_reached': 'no' })
  })

  it.each([
    [401, 'reconnect', /Gmail needs reconnecting/],
    [429, 'busy', /Gmail is busy right now/],
    [503, 'provider', /Gmail had a problem \(error 503\)/],
    [409, 'refused', /Gmail refused the change \(error 409\)/],
  ])('Gmail answering %i is %s, in plain words', async (status, reason, words) => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/threads/amazon/modify') ? Promise.resolve(json({}, status)) : fakeFetch(input, init))))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(outcome).toMatchObject({ status: 'failed', reason, httpStatus: status, error: expect.stringMatching(words) })
  })

  it('Gmail’s 403 for a grant without gmail.modify (its archive, as the connection asks for today) says so, with its code', async () => {
    const scopeRefusal = { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/threads/amazon/modify') ? Promise.resolve(json(scopeRefusal, 403)) : fakeFetch(input, init))))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'permission', httpStatus: 403, code: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', error: 'Gmail needs permission to change your mail. Update access in Settings › Connectors.' })
    expect(sentry.messages[0].ctx.tags['triage.provider_code']).toBe('ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    // The provider's message never travels.
    expect(JSON.stringify(sentry.messages[0].ctx)).not.toMatch(/insufficient authentication/)
  })

  it('an Outlook 403 asks to reconnect Outlook', async () => {
    mailbox = MICROSOFT
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (/\/messages\/o1\/move$/.test(String(input)) ? Promise.resolve(json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)) : fakeFetch(input, init))))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { archive: true })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'permission', code: 'ErrorAccessDenied', error: expect.stringMatching(/Reconnect Outlook in Settings › Connectors/) })
  })

  it('a report carries status, provider, reason and HTTP status, the thread id only hashed, no mail', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith('/threads/amazon/modify') ? Promise.resolve(json({}, 403)) : fakeFetch(input, init))))
    await changeEmailThreads('u-1', 'ws-1', ['amazon'], { archive: true })
    expect(sentry.messages).toHaveLength(1)
    const [{ msg, ctx }] = sentry.messages
    expect(msg).toBe('email triage: a thread change failed')
    expect(ctx.tags).toEqual({ 'triage.status': 'failed', 'triage.reason': 'permission', 'triage.provider': 'google', 'triage.http_status': '403', 'triage.provider_code': 'none', 'triage.mailbox_reached': 'yes' })
    expect(ctx.extra).toEqual({ thread: expect.stringMatching(/^[0-9a-f]{16}$/), change: ['archive'], partly_landed: false })
    expect(JSON.stringify(ctx)).not.toMatch(/amazon|me@gmail\.com/)
  })
})

describe('changeEmailThreads on Outlook', () => {
  beforeEach(() => {
    mailbox = MICROSOFT
  })

  it('archives the Inbox messages only, leaving sent and deleted ones', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { archive: true, read: true })
    expect(outcome).toMatchObject({ status: 'changed', applied: { archive: true, read: true } })
    expect(graphMessages.map((m) => [m.id, m.parentFolderId, m.isRead])).toEqual([
      ['o1', 'folder-archive', true],
      ['o2', 'folder-sentitems', true],
      ['o3', 'folder-deleteditems', true],
    ])
    // Patches before moves: a moved message's id is gone.
    const writes = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.slice(GRAPH.length)}`)
    expect(writes).toEqual(['PATCH /messages/o1', 'POST /messages/o1/move'])
  })

  it('undo moves the archived messages back and marks the newest received one unread', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { archive: true, read: true })
    await changeEmailThreads('u-1', 'ws-1', ['conv-1'], outcome.undo!)
    expect(graphMessages.find((m) => m.id === 'o1')).toMatchObject({ parentFolderId: 'folder-inbox', isRead: false })
    // The person's own sent reply (o2) stays read.
    expect(graphMessages.find((m) => m.id === 'o2')!.isRead).toBe(true)
  })

  it('labels are categories on every message, kept unique', async () => {
    graphMessages[0].categories = ['Receipts']
    await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { addLabels: ['receipts', 'Travel'] })
    expect(graphMessages[0].categories).toEqual(['Receipts', 'Travel'])
    // 'receipts' is already on the thread (o1), so only Travel is added; Deleted Items is left alone.
    expect(graphMessages[1].categories).toEqual(['Travel'])
    expect(graphMessages[2].categories).toBeUndefined()
  })

  it("moving a thread filed in another folder back to the inbox changes nothing", async () => {
    graphMessages = [{ id: 'f1', conversationId: 'conv-2', isRead: true, parentFolderId: 'folder-newsletters', receivedDateTime: '2026-10-27T08:00:00Z' }]
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-2'], { archive: false })
    expect(outcome.status).toBe('unchanged')
    expect(calls.some((c) => c.method !== 'GET')).toBe(false)
  })

  it("the index follows the newest message's new id after a move, so arrival doesn't take it for new mail", async () => {
    graphMessages = [
      { id: 'n1', conversationId: 'conv-3', isRead: true, parentFolderId: 'folder-archive', receivedDateTime: '2026-10-20T08:00:00Z' },
      { id: 'n2', conversationId: 'conv-3', isRead: false, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-27T08:00:00Z' },
    ]
    db.seed('email_thread_index', [
      { id: 'r1', user_id: 'u-1', provider_thread_id: 'conv-3', account_id: 'acct-m', provider_message_id: 'n2', folder: 'inbox' },
      { id: 'r2', user_id: 'u-1', provider_thread_id: 'conv-3', account_id: 'acct-other', provider_message_id: 'x', folder: 'inbox' },
    ])
    await changeEmailThreads('u-1', 'ws-1', ['conv-3'], { archive: true })
    expect(db.rows('email_thread_index')).toEqual([
      expect.objectContaining({ id: 'r1', provider_message_id: 'n2-moved', folder: 'archive' }),
      // Another mailbox's copy of the same id is left alone.
      expect.objectContaining({ id: 'r2', provider_message_id: 'x', folder: 'inbox' }),
    ])
  })

  it('a move refused partway still leaves the index on the newest message’s new id', async () => {
    graphMessages = [
      { id: 'n2', conversationId: 'conv-3', isRead: true, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-27T08:00:00Z' },
      { id: 'n1', conversationId: 'conv-3', isRead: true, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-20T08:00:00Z' },
    ]
    db.seed('email_thread_index', [{ id: 'r1', user_id: 'u-1', provider_thread_id: 'conv-3', account_id: 'acct-m', provider_message_id: 'n2', folder: 'inbox' }])
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/messages/n1/move') ? Promise.resolve(json({}, 503)) : fakeFetch(input, init)))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-3'], { archive: true })
    expect(outcome).toMatchObject({ status: 'failed', undo: { archive: false } })
    // The folder is left for the next sync; the id is the moved message's.
    expect(db.rows('email_thread_index')[0]).toMatchObject({ provider_message_id: 'n2-moved', folder: 'inbox' })
  })

  it("reads the mailbox's folders once per call, and changes its threads one at a time", async () => {
    graphMessages.push({ id: 'p1', conversationId: 'conv-4', isRead: false, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-27T07:00:00Z' })
    let inFlight = 0
    let most = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 2))
      try {
        return await fakeFetch(input, init)
      } finally {
        inFlight -= 1
      }
    }))
    const outcomes = await changeEmailThreads('u-1', 'ws-1', ['conv-1', 'conv-4'], { read: true })
    expect(outcomes.map((o) => o.status)).toEqual(['changed', 'changed'])
    expect(calls.filter((c) => c.url.includes('/mailFolders/')).length).toBe(4)
    expect(most).toBe(1)
  })

  it('a throttled request is retried once after Retry-After', async () => {
    let throttled = false
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (!throttled && String(input).includes('/messages?')) {
        throttled = true
        return Promise.resolve(new Response('{}', { status: 429, headers: { 'Retry-After': '0' } }))
      }
      return fakeFetch(input, init)
    }))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { read: true })
    expect(outcome.status).toBe('changed')
  })

  it('skipStarred leaves a conversation with a flagged message (the index reads importance, not the flag)', async () => {
    graphMessages[0].flag = { flagStatus: 'flagged' }
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { archive: true }, { skipStarred: true })
    expect(outcome).toMatchObject({ status: 'unchanged', kept: 'starred' })
    expect(graphMessages[0].parentFolderId).toBe('folder-inbox')
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  it('star flags the newest message; unstar clears every flag', async () => {
    await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { star: true })
    expect(graphMessages.find((m) => m.id === 'o2')!.flag).toEqual({ flagStatus: 'flagged' })
    await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { star: false })
    expect(graphMessages.find((m) => m.id === 'o2')!.flag).toEqual({ flagStatus: 'notFlagged' })
  })
})

describe('mute', () => {
  it('records the mute, archives, and undo takes both back', async () => {
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { mute: true })
    expect(outcome).toMatchObject({ status: 'changed', applied: { archive: true, mute: true }, undo: { archive: false, mute: false } })
    expect(db.rows('email_thread_mute')).toEqual([
      expect.objectContaining({ user_id: 'u-1', account_id: 'acct-g', provider: 'google', provider_thread_id: 'amazon' }),
    ])
    expect(gmailThreads.amazon.some((m) => m.labelIds.includes('INBOX'))).toBe(false)

    await changeEmailThreads('u-1', 'ws-1', ['amazon'], outcome.undo!)
    expect(db.rows('email_thread_mute')).toEqual([])
    expect(gmailThreads.amazon.some((m) => m.labelIds.includes('INBOX'))).toBe(true)
  })

  it('takes the mute row back when the mailbox refuses the archive', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/modify') ? Promise.resolve(json({}, 500)) : fakeFetch(input, init)))
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { mute: true })
    expect(outcome.status).toBe('failed')
    expect(db.rows('email_thread_mute')).toEqual([])
  })

  it('an arriving message on a muted thread is archived again; others are left alone', async () => {
    db.seed('email_thread_mute', [{ user_id: 'u-1', account_id: 'acct-g', provider: 'google', provider_thread_id: 'amazon' }])
    db.seed('email_thread_index', [{ id: 'r1', user_id: 'u-1', provider_thread_id: 'amazon', account_id: 'acct-g', folder: 'inbox' }])
    const muted = await rearchiveMutedArrivals(db as never, {
      userId: 'u-1',
      provider: 'google',
      accountId: 'acct-g',
      accessToken: 'g-tok',
      threadIds: ['amazon', 'archived'],
    })
    expect([...muted]).toEqual(['amazon'])
    expect(gmailThreads.amazon.some((m) => m.labelIds.includes('INBOX'))).toBe(false)
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'archive' })
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([`${GMAIL}/threads/amazon/modify`])
  })

  it("another mailbox's mute is not this one's", async () => {
    db.seed('email_thread_mute', [{ user_id: 'u-1', account_id: 'acct-other', provider: 'google', provider_thread_id: 'amazon' }])
    const muted = await rearchiveMutedArrivals(db as never, { userId: 'u-1', provider: 'google', accountId: 'acct-g', accessToken: 'g-tok', threadIds: ['amazon'] })
    expect(muted.size).toBe(0)
  })

  it('before migration 441: no thread is muted, and a mute says so', async () => {
    const broken = {
      from: () => {
        const chain: Record<string, unknown> = {}
        for (const m of ['select', 'eq', 'in', 'is', 'insert', 'delete']) chain[m] = () => chain
        chain.then = (resolve: (v: unknown) => void) =>
          resolve({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.email_thread_mute' in the schema cache" } })
        return chain
      },
    }
    expect((await rearchiveMutedArrivals(broken as never, { userId: 'u-1', provider: 'google', accountId: 'acct-g', accessToken: 'g-tok', threadIds: ['amazon'] })).size).toBe(0)
    db = broken as never
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { mute: true })
    expect(outcome).toMatchObject({ status: 'failed', error: expect.stringMatching(/migration 441/) })
  })
})

describe('groupUndo', () => {
  it('groups the threads whose undo is the same change, and leaves out the unchanged and what never landed', () => {
    expect(
      groupUndo([
        { threadId: 'a', status: 'changed', undo: { archive: false, read: false } },
        { threadId: 'b', status: 'changed', undo: { read: false, archive: false } },
        { threadId: 'c', status: 'changed', undo: { archive: false } },
        { threadId: 'd', status: 'unchanged' },
        { threadId: 'e', status: 'failed', error: 'x' },
        { threadId: 'f', status: 'failed', error: 'x', undo: { archive: false } },
      ]),
    ).toEqual([
      { threadIds: ['a', 'b'], change: { archive: false, read: false } },
      { threadIds: ['c', 'f'], change: { archive: false } },
    ])
  })
})

describe('junk: the mailbox’s own Spam', () => {
  const index = (over = {}) => db.seed('email_thread_index', [{ id: 'r', user_id: 'u-1', provider_thread_id: 'amazon', account_id: 'acct-g', provider_message_id: 'a2', folder: 'inbox', trust_message_id: 'a2', ...over }])
  const labels = (id: string) => gmailThreads[id].map((m) => m.labelIds)

  it('Gmail: out of the inbox into Spam, and back as it was', async () => {
    index()
    const [outcome] = await changeEmailThreads('u-1', 'ws-1', ['amazon'], { spam: true }, { skipStarred: true })
    expect(outcome).toMatchObject({ status: 'changed', applied: { spam: true }, undo: { spam: false } })
    for (const l of labels('amazon')) expect([l.includes('SPAM'), l.includes('INBOX')]).toEqual([true, false])
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'spam' })
    // Again: already there, and nothing is written at Gmail.
    calls = []
    expect((await changeEmailThreads('u-1', 'ws-1', ['amazon'], { spam: true }))[0].status).toBe('unchanged')
    expect(calls.some((c) => c.method !== 'GET')).toBe(false)
    expect((await changeEmailThreads('u-1', 'ws-1', ['amazon'], { spam: false }))[0].status).toBe('changed')
    for (const l of labels('amazon')) expect([l.includes('SPAM'), l.includes('INBOX')]).toEqual([false, true])
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'inbox', local_archived_at: null })
  })

  it('leaves one with anything but the message asked for, one archived, and never touches Trash', async () => {
    const newest = gmailThreads.amazon.at(-1)!.id
    expect(gmailThreads.amazon.length).toBeGreaterThan(1)
    expect((await changeEmailThreads('u-1', 'ws-1', ['amazon'], { spam: true }, { onlyMessage: newest }))[0]).toMatchObject({ status: 'unchanged', kept: 'more' })
    gmailThreads.amazon = gmailThreads.amazon.slice(0, 1)
    expect((await changeEmailThreads('u-1', 'ws-1', ['amazon'], { spam: true }, { onlyMessage: 'an-older-one' }))[0]).toMatchObject({ status: 'unchanged', kept: 'more' })
    expect((await changeEmailThreads('u-1', 'ws-1', ['archived'], { spam: true }))[0].status).toBe('unchanged')
    expect((await changeEmailThreads('u-1', 'ws-1', ['trashed'], { spam: false }))[0]).toMatchObject({ status: 'failed', reason: 'trash' })
    expect(calls.some((c) => c.method !== 'GET')).toBe(false)
  })

  it('Outlook: to Junk Email and back, the mark following the message’s new id', async () => {
    mailbox = MICROSOFT
    graphMessages = [{ id: 'j1', conversationId: 'conv-j', isRead: true, parentFolderId: 'folder-inbox', receivedDateTime: '2026-10-27T08:00:00Z' }]
    db.seed('email_thread_index', [{ id: 'r', user_id: 'u-1', provider_thread_id: 'conv-j', account_id: 'acct-m', provider_message_id: 'j1', folder: 'inbox', trust_message_id: 'j1' }])
    await changeEmailThreads('u-1', 'ws-1', ['conv-j'], { spam: true }, { onlyMessage: 'j1' })
    expect(graphMessages[0].parentFolderId).toBe('folder-junkemail')
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'spam', provider_message_id: 'j1-moved', trust_message_id: 'j1-moved', needs_reply: false })
    await changeEmailThreads('u-1', 'ws-1', ['conv-j'], { spam: false })
    expect(graphMessages[0].parentFolderId).toBe('folder-inbox')
    expect(db.rows('email_thread_index')[0]).toMatchObject({ folder: 'inbox' })
  })

  it('no other change reads the Junk folder', async () => {
    mailbox = MICROSOFT
    await changeEmailThreads('u-1', 'ws-1', ['conv-1'], { archive: true })
    expect(calls.some((c) => c.url.includes('junkemail'))).toBe(false)
  })
})

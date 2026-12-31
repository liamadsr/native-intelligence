/**
 * The Website page's buttons on an in-memory database and a fake GitHub: two
 * forms in one website's code, each with a link of its own; one stopped, one
 * put back, one undone; and the website disconnected. Then a form's emails.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/chat/cloud-coding-tools', () => ({ startSiteCodingRun: vi.fn() }))
vi.mock('@/lib/safety/approvals', () => ({ createToolApproval: vi.fn() }))
vi.mock('@/lib/chat/home-message-writer', () => ({ appendHomeMessage: vi.fn(async () => ({ written: true, conversationId: 'c' })) }))
vi.mock('@/lib/reach/route', () => ({ requestRoute: vi.fn(async () => undefined) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn(async () => undefined) } }))
vi.mock('@/lib/customers/store', () => ({ businessName: vi.fn(async () => 'Fernhill Flowers') }))
vi.mock('@/lib/environments/store', () => ({ listCloudEnvironments: vi.fn(async () => []), createCloudEnvironment: vi.fn(async () => ({ id: 'env-website', name: 'Website', shared: true })) }))
vi.mock('@/lib/agent-events/member-time-zone', () => ({ readMemberTimeZone: async () => ({ timeZone: 'America/New_York' }) }))
vi.mock('@/lib/customers/intake-key', async (orig) => ({ ...(await orig<typeof import('@/lib/customers/intake-key')>()), countWebQuotesSince: async () => 4 }))
vi.mock('@/lib/booking-links/store', async (orig) => ({ ...(await orig<typeof import('@/lib/booking-links/store')>()), listLinks: async () => [] }))

import { mergeWebsiteChange, raiseMergeCard } from '@/lib/website/approval'
import { onWebsiteRunSettled, pollDeploy } from '@/lib/website/deploy'
import { connectWebsite } from '@/lib/website/start'
import { getOpenChange } from '@/lib/website/store'
import { TAKE_OFF } from '../code'
import { keepAct, keepView } from '../keep'
import { formMails, isFormMail, mailAnswers, subjectShape, takeFormMail, pickFormMail } from '../mail'
import { getForm } from '../store'
import { ANA, formsDb, WS, type Tables } from './fixtures'

const HEAD = 'a'.repeat(40)
const who = { userId: ANA, workspaceId: WS }
const PAGE = (title: string) => `export default function P() { return (<form action="https://formspree.io/f/abc" method="POST"><h1>${title}</h1><input name="name"/><input name="email"/><textarea name="message"/></form>) }`
const FILES: Record<string, string> = { 'package.json': JSON.stringify({ dependencies: { next: '15.0.0' } }), 'vercel.json': '{}', 'app/contact/page.tsx': PAGE('Contact us'), 'app/quote/page.tsx': PAGE('Get a free quote') }

let db: ReturnType<typeof formsDb>['db']
let tables: Tables
let pr = 0
let hostSays = 'success'
const launch = vi.fn()
const createApproval = vi.fn()

const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const repo = 'https://api.github.com/repos/fernhill/website'
  if (url === repo) return json(200, { full_name: 'fernhill/website', default_branch: 'main', permissions: { push: true }, homepage: 'https://fernhill.example' })
  if (url.startsWith(`${repo}/git/trees/main`)) return json(200, { tree: Object.entries(FILES).map(([path, t]) => ({ path, type: 'blob', size: t.length })) })
  const file = url.match(/\/contents\/(.+)\?ref=main$/)
  if (file) return json(200, { encoding: 'base64', content: Buffer.from(FILES[decodeURIComponent(file[1])] ?? '').toString('base64'), size: 9 })
  if (/\/pulls\/\d+\/files/.test(url)) return json(200, [{ filename: 'app/contact/page.tsx', patch: '+x' }])
  const pull = url.match(/\/pulls\/(\d+)$/)
  if (pull && init?.method !== 'PATCH') return json(200, { number: Number(pull[1]), node_id: 'PR', html_url: `https://github.com/fernhill/website/pull/${pull[1]}`, title: 'x', body: 'Owner summary: It emails you, and a copy lands in Leads.', state: 'open', draft: false, merged: false, merge_commit_sha: null, head: { sha: HEAD }, base: { ref: 'main' }, changed_files: 1 })
  if (url.endsWith('/merge')) return json(200, { sha: 'b'.repeat(40), merged: true })
  if (url.endsWith('/graphql')) return json(200, { data: { revertPullRequest: { revertPullRequest: { number: 90, url: 'https://github.com/fernhill/website/pull/90' } } } })
  if (url.includes('/deployments?sha=')) return json(200, [{ id: 2, environment: 'Production', production_environment: true, creator: { type: 'Bot' } }])
  if (url.includes('/deployments/2/statuses')) return json(200, [{ state: hostSays, environment_url: 'https://fernhill.example' }])
  if (url.endsWith('/status')) return json(200, { statuses: [] })
  return json(200, {})
}) as typeof fetch

const deps = () => ({ token: async () => 'gh', github: (token: string) => ({ token, fetchImpl }), launch, createApproval, send: async () => undefined, notify: async () => undefined, paused: async () => false, fetchImpl })
const act = (a: Parameters<typeof keepAct>[2]) => keepAct(db, who, a, { start: deps() })
const view = () => keepView(db, who, { github: true })

/** The coding run's pull request, its card and the owner's yes. */
async function sayYes() {
  const open = (await getOpenChange(db, WS, String(tables.website_site[0].id)))!
  Object.assign(tables.website_change.find((c) => c.id === open.id)!, { created_at: `2026-12-0${pr + 1}T10:00:00Z` })
  await onWebsiteRunSettled(db, { workspaceId: WS, agentRunId: String(open.agentRunId), result: 'pr_open', prUrl: `https://github.com/fernhill/website/pull/${++pr}`, summary: null, error: null }, deps())
  expect(await raiseMergeCard(db, { workspaceId: WS, changeId: open.id }, deps())).toMatchObject({ ok: true })
  expect(await mergeWebsiteChange(db, { ...who, changeId: open.id, headSha: HEAD }, deps())).toMatchObject({ success: true })
  return open.id
}
const wentLive = (id: string) => Object.assign(tables.website_change.find((c) => c.id === id)!, { state: 'live' })
async function connectForm(path: string) {
  const out = await act({ do: 'connect_code', path })
  expect(out).toMatchObject({ ok: true })
  return (out as { form: string }).form
}

beforeEach(async () => {
  vi.stubEnv('CREDENTIAL_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'))
  pr = 0
  hostSays = 'success'
  ;({ db, tables } = formsDb({ website_site: [], website_change: [], projects: [], company: [], quote_intake_key: [], tool_approval: [], email_thread_index: [], member: [{ id: 'member-ana', workspace_id: WS, user_id: ANA, role: 'owner', display_name: 'Ana Ortiz' }] }))
  launch.mockReset().mockImplementation(async (_s: unknown, _w: unknown, i: { changeId: string }) => ({ status: 'started', agent_run_id: `run-${i.changeId}`, action: { id: 'act-1' } }))
  createApproval.mockReset().mockResolvedValue({ ok: true, approvalId: 'appr-1', cardId: 'card-1' })
  expect(await connectWebsite(db, who, { repo: 'fernhill/website' }, deps())).toMatchObject({ success: true })
})

describe('two forms in one website’s code', () => {
  it('each has its own link, one change at a time, and stopping one leaves the other', async () => {
    const one = await connectForm('app/contact/page.tsx')
    // Not on the list, and not taking entries, before the yes.
    expect((await getForm(db, WS, one))!.state).toBe('making')
    expect((await view()).forms).toEqual([])
    expect((await view()).code!.forms.map((f) => f.state).sort()).toEqual(['next', 'open'])
    expect(await act({ do: 'connect_code', path: 'app/quote/page.tsx' })).toMatchObject({ ok: false, outcome: { code: 'OPEN_CHANGE' } })
    wentLive(await sayYes())
    expect((await getForm(db, WS, one))!.state).toBe('waiting')

    const two = await connectForm('app/quote/page.tsx')
    wentLive(await sayYes())
    const links = launch.mock.calls.map((c) => String(c[2].request).match(/\/in\/[\w-]{24}/)![0])
    expect(new Set(links).size).toBe(2)

    expect(await act({ do: 'stop', form: one })).toMatchObject({ ok: true })
    const v = await view()
    expect(v.forms.map((f) => [f.id, f.state])).toEqual([[one, 'stopped'], [two, 'waiting']])
    expect(tables.quote_intake_key).toEqual([])
  })

  it('a line that went missing is put back with the same link', async () => {
    const id = await connectForm('app/contact/page.tsx')
    wentLive(await sayYes())
    const link = String(launch.mock.calls[0][2].request).match(/\/in\/[\w-]{24}/)![0]
    Object.assign(tables.website_form[0], { state: 'working', gone_at: '2026-12-30T00:00:00Z', told_at: '2026-12-30T00:00:00Z' })
    expect((await view()).forms[0].gone).toBe(true)
    expect(await act({ do: 'put_back', form: id })).toMatchObject({ ok: true, form: id })
    expect(String(launch.mock.calls[1][2].request)).toContain(link)
    await sayYes()
    expect((await view()).forms[0]).toMatchObject({ id, gone: false, state: 'working' })
    expect(tables.website_form).toHaveLength(1)
  })
})

describe('disconnecting', () => {
  it('takes the lines off with a change that waits for a yes, and only then forgets the website', async () => {
    const id = await connectForm('app/contact/page.tsx')
    wentLive(await sayYes())
    expect(await act({ do: 'disconnect' })).toMatchObject({ ok: true })
    expect((await getForm(db, WS, id))?.state).toBe('waiting')
    expect((await view()).change).toMatchObject({ kind: 'off' })
    expect(tables.website_change.at(-1)!.request).toBe(TAKE_OFF)
    const off = await sayYes()
    // Merged is not online: the website people see still sends here.
    expect(tables.website_form[0].state).toBe('waiting')
    await pollDeploy(db, { workspaceId: WS, changeId: off, poll: 0 }, deps())
    expect(tables.website_form[0].state).toBe('removed')
    expect(tables.website_site[0].state).toBe('disconnected')
  })

  it('a host that can’t put it online leaves everything connected, and asking again is not a second change', async () => {
    await connectForm('app/contact/page.tsx')
    wentLive(await sayYes())
    await act({ do: 'disconnect' })
    hostSays = 'failure'
    await pollDeploy(db, { workspaceId: WS, changeId: await sayYes(), poll: 0 }, deps())
    expect(tables.website_form[0].state).toBe('waiting')
    expect(tables.website_site[0].state).not.toBe('disconnected')
    launch.mockClear()
    expect(await act({ do: 'disconnect' })).toEqual({ ok: true })
    expect(launch).not.toHaveBeenCalled()
    expect(tables.website_form[0].state).toBe('removed')
  })

  it('an admin whose GitHub it isn’t is told what to do', async () => {
    await connectForm('app/contact/page.tsx')
    wentLive(await sayYes())
    tables.member.push({ id: 'm2', workspace_id: WS, user_id: 'user-bo', role: 'admin' })
    expect(await keepAct(db, { userId: 'user-bo', workspaceId: WS }, { do: 'disconnect' }, { start: deps() })).toMatchObject({ ok: false, words: expect.stringContaining('pick the repository again') })
  })

  it('a form connected the older way is taken off too, and its key stops', async () => {
    tables.website_site[0].state = 'wired'
    tables.quote_intake_key.push({ id: 'k', workspace_id: WS, revoked_at: null, last_used_at: '2026-12-29T10:00:00Z' })
    expect((await view()).older).toMatchObject({ thisMonth: 4 })
    expect(await act({ do: 'disconnect' })).toMatchObject({ ok: true })
    expect(tables.quote_intake_key[0].revoked_at).toBeNull()
    await pollDeploy(db, { workspaceId: WS, changeId: await sayYes(), poll: 0 }, deps())
    expect(tables.quote_intake_key[0].revoked_at).toEqual(expect.any(String))
  })

  it('with nothing in the code it is done at once', async () => {
    const out = await act({ do: 'connect_link', maker: 'typeform' })
    expect(out).toMatchObject({ ok: true, link: expect.stringMatching(/\/in\/[\w-]{24}$/) })
    expect(await act({ do: 'disconnect' })).toEqual({ ok: true })
    expect(launch).not.toHaveBeenCalled()
    expect(tables.website_form[0].state).toBe('removed')
    expect(tables.website_site[0].state).toBe('disconnected')
  })
})

it('a member who doesn’t manage the workspace changes nothing', async () => {
  tables.member[0].role = 'member'
  expect(await act({ do: 'connect_link', maker: 'framer' })).toMatchObject({ ok: false, status: 403 })
  expect((await view()).canChange).toBe(false)
  expect(tables.website_form).toEqual([])
})

it('the tool can be picked again without a new link', async () => {
  const made = (await act({ do: 'connect_link', maker: 'typeform' })) as { form: string; link: string }
  await act({ do: 'maker', form: made.form, maker: 'jotform' })
  expect(await act({ do: 'link', form: made.form })).toMatchObject({ link: made.link })
  expect(tables.website_form[0]).toMatchObject({ maker: 'jotform', name: 'Your Jotform form' })
})

describe('a form’s emails', () => {
  const body = 'Name: Dana Reed\nEmail: dana@fernhill.localhost\nPhone: (212) 555-0142\nMessage: Table flowers for June'
  const message = { messageId: '<m1@forms.localhost>', from: 'Forms <no-reply@forms.localhost>', subject: 'New message from Dana Reed', bodyText: body, isDraft: false }
  const mail = {
    headers: async (_d: unknown, i: { rows: Array<{ id: string }> }) => Object.fromEntries(i.rows.map((r) => [r.id, r.id === 't1' ? { subject: message.subject, snippet: body } : { subject: 'Lunch?', snippet: 'Are you free on Friday' }])),
    readThread: async () => ({ messages: [message] }),
  } as never

  it('the ones like it are its entries, and others are not', async () => {
    const at = new Date().toISOString()
    for (const id of ['t1', 't2']) tables.email_thread_index.push({ id, user_id: ANA, workspace_id: WS, folder: 'inbox', last_message_at: at, provider_thread_id: id, account_id: null, provider: 'google' })
    expect((await formMails(db, who, mail)).map((m) => m.id)).toEqual(['t1'])
    const form = (await pickFormMail(db, who, 't1', 'Your form, by email', mail))!
    expect(form).toMatchObject({ mailFrom: 'no-reply@forms.localhost', mailSubject: 'new message from *' })
    expect(isFormMail(form, 'no-reply@forms.localhost', 'New message from Priya Nair')).toBe(true)
    expect(isFormMail(form, 'someone@else.localhost', 'New message from Priya Nair')).toBe(false)
    expect(isFormMail(form, 'no-reply@forms.localhost', 'Your invoice')).toBe(false)
  })

  it('the same email twice is one entry, and one with no answers is left to the inbox', async () => {
    const form = (await pickFormMail(db, who, 't1', 'x', mail).catch(() => null)) ?? { id: 'f', workspaceId: WS }
    tables.website_form.push({ id: 'f', workspace_id: WS, created_by: ANA, name: 'x', maker: 'email', state: 'waiting', entries: 0 })
    const spec = { ask: async () => null } as never
    await takeFormMail(db, form, message, '2026-12-30T10:00:00Z', spec).catch(() => undefined)
    await takeFormMail(db, form, message, '2026-12-30T10:00:00Z', spec).catch(() => undefined)
    expect(tables.website_form_entry).toHaveLength(1)
    expect(await takeFormMail(db, form, { messageId: '2', bodyText: 'See you soon' }, '2026-12-30T10:00:00Z')).toBe(false)
  })

  it('reads the labels and drops what changes from the subject', () => {
    expect(mailAnswers(body).map((a) => a.q)).toEqual(['Name', 'Email', 'Phone', 'Message'])
    expect(subjectShape('Entry #1042 from dana@fernhill.localhost', { name: null, email: 'dana@fernhill.localhost', phone: null })).toBe('entry ##from *')
  })
})

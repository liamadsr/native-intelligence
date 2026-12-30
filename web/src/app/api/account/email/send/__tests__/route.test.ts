/**
 * POST /api/account/email/send and save-draft with what Mail's composer
 * adds: files (checked, or nothing is sent or saved) and, for a draft, the
 * message a reply answers. sendEmail and saveDraftToProvider are faked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const lib = vi.hoisted(() => ({ sendEmail: vi.fn(), saveDraftToProvider: vi.fn() }))
vi.mock('@/lib/crm/email-client', () => lib)
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
const steps = vi.hoisted(() => ({ stepsFit: vi.fn(), claimSteps: vi.fn(), finishSteps: vi.fn(), dropOffered: vi.fn() }))
vi.mock('@/lib/email/step-store', () => steps)
vi.mock('@/lib/admin', () => ({ getServiceClient: () => 'db' }))
vi.mock('@/lib/email/return-store', () => ({ followUpAfterSend: async () => {} }))
const later: Array<() => unknown> = []
vi.mock('next/server', async (real) => ({ ...(await real<object>()), after: (f: () => unknown) => later.push(f) }))
vi.mock('@/lib/workspace', () => ({ getCurrentWorkspaceId: async () => 'ws-1' }))

const { POST: SEND } = await import('../route')
const { POST: SAVE } = await import('../../save-draft/route')

const req = (body: unknown) => new Request('http://x/api/account/email/send', { method: 'POST', body: JSON.stringify(body) }) as never
const FILE = { name: 'plan.pdf', mime_type: 'application/pdf', content_base64: Buffer.from('made up').toString('base64') }
const base = { to: ['dana@harborline.example'], subject: 'Re: Plan', body_html: '<p>Yes</p>', thread_id: 'thr-1', in_reply_to_message_id: 'm-1', account_id: 'acct-1' }

beforeEach(() => {
  vi.clearAllMocks()
  lib.sendEmail.mockResolvedValue({ message_id: 'sent-1', thread_id: 'thr-1', rfc_message_id: null })
  lib.saveDraftToProvider.mockResolvedValue({ draft_id: 'd-1', thread_id: 'thr-1' })
})

describe('send', () => {
  it('passes the files on, checked, with the reply’s threading and mailbox', async () => {
    const res = await SEND(req({ ...base, attachments: [FILE] }))
    expect(res.status).toBe(200)
    expect(lib.sendEmail).toHaveBeenCalledWith('user-1', 'ws-1', expect.objectContaining({
      thread_id: 'thr-1',
      in_reply_to_message_id: 'm-1',
      account_id: 'acct-1',
      attachments: [{ name: 'plan.pdf', mimeType: 'application/pdf', contentBase64: FILE.content_base64 }],
    }))
  })

  it('no files: none passed', async () => {
    await SEND(req(base))
    expect(lib.sendEmail.mock.calls[0][2]).not.toHaveProperty('attachments')
  })

  it('a malformed file sends nothing', async () => {
    const res = await SEND(req({ ...base, attachments: [{ ...FILE, mime_type: 'text/plain\r\nBcc: x@evil.test' }] }))
    expect(res.status).toBe(400)
    expect(lib.sendEmail).not.toHaveBeenCalled()
  })
})

describe('the steps ticked under it', () => {
  const ID = '0a000000-0000-4000-8000-000000000001'
  const SCOPE = { userId: 'user-1', workspaceId: 'ws-1', threadId: 'thr-1' }
  beforeEach(() => {
    later.length = 0
    steps.stepsFit.mockResolvedValue(true)
    steps.claimSteps.mockResolvedValue({ rows: [{ id: ID }], steps: [{ id: ID, status: 'running' }] })
  })

  it('are taken once it has gone, and run after the answer', async () => {
    const order: string[] = []
    lib.sendEmail.mockImplementation(async () => (order.push('sent'), { message_id: 'sent-1', thread_id: 'thr-1' }))
    steps.claimSteps.mockImplementation(async () => (order.push('taken'), { rows: [{ id: ID }], steps: [{ id: ID, status: 'running' }] }))
    const res = await SEND(req({ ...base, body_html: '<p>Wednesday at 2 PM</p><blockquote>Theirs</blockquote>', cc: ['Lena <lena@x.example>'], steps: [ID] }))
    expect(await res.json()).toMatchObject({ message_id: 'sent-1', steps: [{ id: ID, status: 'running' }] })
    expect(order).toEqual(['sent', 'taken'])
    expect(steps.stepsFit).toHaveBeenCalledWith('db', SCOPE, [ID], { words: 'Wednesday at 2 PM', recipients: ['dana@harborline.example', 'lena@x.example'] })
    expect(steps.finishSteps).not.toHaveBeenCalled()
    await later[0]()
    expect(steps.finishSteps).toHaveBeenCalledWith('db', SCOPE, [{ id: ID }])
  })

  it('that this email doesn’t say, or that aren’t ids, send nothing', async () => {
    steps.stepsFit.mockResolvedValue(false)
    expect((await SEND(req({ ...base, steps: [ID] }))).status).toBe(409)
    expect((await SEND(req({ ...base, steps: [{ tool: 'create_action' }] }))).status).toBe(400)
    expect(lib.sendEmail).not.toHaveBeenCalled()
  })

  it('don’t run when the email didn’t go, or when none is ticked', async () => {
    lib.sendEmail.mockRejectedValueOnce(new Error('refused'))
    expect((await SEND(req({ ...base, steps: [ID] }))).status).toBe(500)
    expect(await (await SEND(req(base))).json()).not.toHaveProperty('steps')
    expect(steps.claimSteps).not.toHaveBeenCalled()
    expect(steps.dropOffered).toHaveBeenCalledTimes(1)
  })
})

describe('save-draft', () => {
  it('a reply draft names the message it answers, and carries its files', async () => {
    const res = await SAVE(req({ ...base, attachments: [FILE] }))
    expect(res.status).toBe(200)
    expect(lib.saveDraftToProvider).toHaveBeenCalledWith('user-1', expect.objectContaining({
      thread_id: 'thr-1',
      in_reply_to_message_id: 'm-1',
      account_id: 'acct-1',
      attachments: [expect.objectContaining({ name: 'plan.pdf' })],
    }))
  })

  it('a reply with no thread, or a message id that is not one, saves nothing', async () => {
    expect((await SAVE(req({ ...base, thread_id: undefined }))).status).toBe(400)
    expect((await SAVE(req({ ...base, in_reply_to_message_id: 'not an id!' }))).status).toBe(400)
    expect(lib.saveDraftToProvider).not.toHaveBeenCalled()
  })
})

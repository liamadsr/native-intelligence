import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GMAIL_NEEDS_PERMISSION } from '../gmail-permission'

const { error, openConnectorFix } = vi.hoisted(() => ({ error: vi.fn(), openConnectorFix: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { error } }))
vi.mock('@/lib/integrations/connector-fix', () => ({ openConnectorFix }))

import { toastRemovalFailed } from '../archive-failure'

/** What the email page says when an archive or delete failed (Liam, 11-24: every Gmail archive failed, unexplained). */
describe('toastRemovalFailed', () => {
  const answer = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })
  const refused = (account?: string) => answer({ error: GMAIL_NEEDS_PERMISSION, code: 'gmail_needs_permission', account }, 403)
  beforeEach(() => vi.clearAllMocks())

  it('Gmail without permission: names the mailbox, and Update access opens it in Connectors', async () => {
    await toastRemovalFailed(refused('maya@fernhill.example'), 'archived')
    const [title, opts] = error.mock.calls[0]
    expect(title).toBe('That email wasn’t archived')
    expect(opts.description).toBe('Gmail needs your permission first, for maya@fernhill.example. The email is back in your list.')
    expect(opts.action.label).toBe('Update access')
    opts.action.onClick()
    expect(openConnectorFix).toHaveBeenCalledWith({ key: 'google:email', account: 'maya@fernhill.example' })
  })

  it('without a mailbox to name, and for a delete', async () => {
    await toastRemovalFailed(refused(), 'deleted')
    const [title, opts] = error.mock.calls[0]
    expect(title).toBe('That email wasn’t deleted')
    expect(opts.description).toBe('Gmail needs your permission first. The email is back in your list.')
  })

  it('any other failure, or none to read: one plain line (a raw provider error is not for the person)', async () => {
    await toastRemovalFailed(answer({ error: 'Gmail thread modify error: 500' }, 500), 'archived')
    await toastRemovalFailed(new Response('not json', { status: 502 }), 'deleted')
    await toastRemovalFailed(null, 'archived')
    expect(error.mock.calls).toEqual([['Could not archive the email'], ['Could not delete the email'], ['Could not archive the email']])
  })
})

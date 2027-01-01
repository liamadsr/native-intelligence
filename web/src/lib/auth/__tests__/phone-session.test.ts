import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import { lentEmail, startPhoneSession, startSessionFor } from '../phone-session'
import { sendLostNumberLink, sendSignInLink, signInAddress, openSignInLink } from '../sign-in-link'

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
const ID = '00000000-0000-4000-8000-000000000001'

function bench(over: { email?: string | null; linkFor?: string; mailbox?: string } = {}) {
  const user = { id: ID, email: over.email ?? null, phone: '18455550142', phone_confirmed_at: '2026-12-31T00:00:00Z' }
  const tables = { member: [{ user_id: ID, workspace_id: 'ws' }], one_time_link: [] as Record<string, unknown>[], connected_account: over.mailbox ? [{ user_id: ID, capability: 'email', is_enabled: true, account_email: over.mailbox, created_at: '2026-12-31T00:00:00Z' }] : [] }
  const rpc = vi.fn(async (name: string) => ({ data: name === 'account_for_sign_in_link' ? (over.mailbox ? ID : null) : true, error: null }))
  const admin = {
    getUserById: vi.fn(async () => ({ data: { user }, error: null })),
    updateUserById: vi.fn(async (_id: string, patch: { email?: string }) => (Object.assign(user, patch), { data: { user }, error: null })),
    generateLink: vi.fn(async () => ({ data: { user: { id: over.linkFor ?? ID }, properties: { hashed_token: 'h' } }, error: null })),
    deleteUser: vi.fn(async () => ({ error: null })),
  }
  const db = Object.assign(memoryDb(tables), { rpc, auth: { admin } }) as never
  const verifyOtp = vi.fn(async () => ({ data: { user: { id: ID }, session: {} }, error: null }))
  return { db, tables, rpc, admin, verifyOtp, browser: { auth: { verifyOtp } } as never }
}

describe('a session for an account without an email', () => {
  it('lends it an address for that moment and takes it away again', async () => {
    const b = bench()
    expect(await startPhoneSession(b.db, b.browser, ID)).toBe(true)
    expect(b.admin.generateLink).toHaveBeenCalledWith(expect.objectContaining({ email: lentEmail(ID) }))
    expect(b.rpc).toHaveBeenCalledWith('clear_phone_session_email', { p_user_id: ID })
  })

  it('takes it away when it goes wrong too, and never signs in to somebody else', async () => {
    const b = bench({ linkFor: 'somebody-else' })
    expect(await startPhoneSession(b.db, b.browser, ID)).toBe(false)
    expect(b.verifyOtp).not.toHaveBeenCalled()
    expect(b.rpc).toHaveBeenCalledWith('clear_phone_session_email', { p_user_id: ID })
  })

  it('an account with an email uses its own', async () => {
    const b = bench({ email: 'alex@example.com' })
    expect(await startPhoneSession(b.db, b.browser, ID)).toBe(false)
    expect(await startSessionFor(b.db, b.browser, ID)).toBe(true)
    expect(b.admin.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'alex@example.com' })
  })
})

describe('a sign-in link by email', () => {
  it('goes to the account’s own address, else its connected mailbox, which Google’s button can’t open', async () => {
    expect(await signInAddress(bench({ email: 'alex@example.com', mailbox: 'b@example.com' }).db, ID)).toEqual({ email: 'alex@example.com', google: true })
    expect(await signInAddress(bench({ mailbox: 'b@example.com' }).db, ID)).toEqual({ email: 'b@example.com', google: false })
    expect(await signInAddress(bench().db, ID)).toBeNull()
  })

  it('is sent three times an hour at most; an unknown address gets nothing', async () => {
    const mail = vi.fn(async (_m: { to: string; text?: string }) => ({ error: null }))
    const b = bench({ mailbox: 'b@example.com' })
    for (let i = 0; i < 4; i++) {
      await sendLostNumberLink(b.db, { email: ' B@example.com ', origin: 'https://nativeintelligence.dev' }, { mail: mail as never })
      for (const row of b.tables.one_time_link) row.created_at ??= new Date().toISOString()
    }
    expect(mail).toHaveBeenCalledTimes(3)
    expect(mail.mock.calls[0][0].to).toBe('b@example.com')
    await sendLostNumberLink(bench().db, { email: 'nobody@example.com', origin: 'x' }, { mail: mail as never })
    expect(mail).toHaveBeenCalledTimes(3)
    expect(await sendSignInLink(bench().db, { userId: ID, next: '/account', origin: 'x' }, { mail: mail as never })).toBe(false)
  })

  it('opened, it signs in, and the address becomes theirs', async () => {
    const b = bench({ mailbox: 'b@example.com' })
    expect(await openSignInLink(b.db, b.browser, { userId: ID, payload: { email: 'b@example.com', next: '/new-number' } } as never)).toBe('/new-number')
    expect(b.admin.updateUserById).toHaveBeenCalledWith(ID, { email: 'b@example.com', email_confirm: true })
    expect(await openSignInLink(b.db, b.browser, { userId: ID, payload: { email: 'b@example.com', next: 'https://evil.example' } } as never)).toBe('/account')
  })
})

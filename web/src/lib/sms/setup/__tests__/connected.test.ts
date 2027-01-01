import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerListIn, setupConnected } from '../connected'
import { setupDb } from './fake'

beforeEach(() => void vi.spyOn(console, 'info').mockImplementation(() => {}))

const MAIL = { userId: 'alex', provider: 'google', capabilities: ['email'], email: 'alex@fernhillflowers.example', first: true }
function run(h: ReturnType<typeof setupDb>) {
  const said: string[] = []
  const job = vi.fn(async () => {})
  return { said, job, deps: { free: async () => true, text: (async (_: unknown, __: unknown, t: string) => (said.push(t), true)) as never, job: job as never, price: async () => '$38' }, h }
}

describe('when their mail connects', () => {
  it('reads once, and a Google address becomes how they sign in', async () => {
    const r = run(setupDb('connect'))
    r.h.answers.claim_first_look = 'claimed'
    expect(await setupConnected(r.h.db, MAIL, r.deps)).toBe(true)
    expect(r.job).toHaveBeenCalledExactlyOnceWith('alex', { kind: 'look' }, 's1')
    expect(r.h.admin.updateUserById).toHaveBeenCalledWith('alex', { email: MAIL.email, email_confirm: true })
  })

  it('an Outlook address isn’t taken until a link to it is opened', async () => {
    const r = run(setupDb('connect'))
    r.h.answers.claim_first_look = 'claimed'
    await setupConnected(r.h.db, { ...MAIL, provider: 'microsoft' }, r.deps)
    expect(r.h.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('a mailbox that had its free look gets the plan, no look', async () => {
    const r = run(setupDb('connect'))
    r.h.answers.claim_first_look = 'used'
    await setupConnected(r.h.db, MAIL, r.deps)
    expect(r.job).not.toHaveBeenCalled()
    expect(r.h.admin.updateUserById).not.toHaveBeenCalled()
    expect(r.said[0]).toContain('$38 a month')
  })

  it('isn’t this conversation’s for somebody with a plan', async () => {
    const r = run(setupDb('connect'))
    expect(await setupConnected(r.h.db, MAIL, { ...r.deps, free: async () => false })).toBe(false)
  })

  it('a customer list ends the free part', async () => {
    const r = run(setupDb('customers'))
    await customerListIn(r.h.db, 'alex', 42, r.deps)
    expect(r.said[0]).toContain('Got your list: 42 customers.')
    expect(r.h.row.step).toBe('ended')
  })
})

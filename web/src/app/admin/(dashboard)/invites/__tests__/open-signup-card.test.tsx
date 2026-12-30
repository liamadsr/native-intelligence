/** The open sign-up card: how many have a free account, how many of them pay, and a server without migration 746. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

type Answer = { data?: unknown; count?: number | null; error?: unknown }
const db = vi.hoisted(() => ({ answers: {} as Record<string, Answer[]>, asked: [] as unknown[][] }))
vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {}
      for (const step of ['select', 'in', 'like', 'maybeSingle']) {
        query[step] = (...args: unknown[]) => {
          db.asked.push([table, step, ...args])
          return query
        }
      }
      query.then = (resolve: (a: Answer) => void) => resolve(db.answers[table]!.shift()!)
      return query
    },
  }),
}))
vi.mock('../open-signup-switch', () => ({ OpenSignupSwitch: ({ enabled }: { enabled: boolean }) => (enabled ? 'on' : 'off') }))

import { OpenSignupCard } from '../open-signup-card'

const html = async () => renderToStaticMarkup(await OpenSignupCard())

beforeEach(() => {
  db.asked = []
  db.answers = { open_signup: [{ data: { enabled: true }, error: null }] }
})

describe('OpenSignupCard', () => {
  it('counts who joined and who pays now', async () => {
    db.answers.free_account = [{ count: 12, error: null }, { count: 2, error: null }]
    db.answers.subscriptions = [{ data: [{ user_id: 'u1' }, { user_id: 'u1' }, { user_id: 'u2' }], error: null }]
    const card = await html()
    expect(card).toContain('12 joined, 2 subscribed since.')
    expect(card).not.toMatch(/trial|\$/)
    expect(db.asked).toContainEqual(['free_account', 'in', 'user_id', ['u1', 'u2']])
  })

  it('still shows the switch on a server without the table', async () => {
    db.answers.free_account = [{ count: null, error: { message: 'relation does not exist' } }]
    const card = await html()
    expect(card).toContain('on')
    expect(card).not.toContain('joined')
  })

  it('shows nothing on a server without the switch', async () => {
    db.answers.open_signup = [{ data: null, error: { message: 'relation does not exist' } }]
    db.answers.free_account = [{ count: null, error: {} }]
    expect(await html()).toBe('')
  })
})

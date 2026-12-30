import { describe, expect, it, vi } from 'vitest'
import { closeSiteCard } from '../card'
import { approvalOutcome, askOutcomeLine } from '@/lib/attention/ask-outcome'
import { settleLine } from '@/lib/attention/channel-approvals'

/** Two tables, one row each. */
function db(status = 'pending') {
  const rows: Record<string, Record<string, unknown>> = { tool_approval: { id: 'a', card_id: 'c', status }, attention_item: { id: 'c', status: 'pending' } }
  const from = vi.fn((t: string) => ({
    update: (patch: object) => {
      const q = {
        eq: (col: string, v: unknown) => ((ok &&= rows[t][col] === v), q),
        select: () => q,
        then: (done: (r: unknown) => void) => done({ data: ok ? [Object.assign(rows[t], patch)] : [], error: null }),
      }
      let ok = true
      return q
    },
  }))
  return { rows, client: { from } as never }
}

describe('a website card answered on the Website page', () => {
  it.each([
    ['online', 'Approved. It ran.', 'accepted'],
    ['dropped', 'Declined. Nothing ran.', 'dismissed'],
    ['expired', 'Expired. Nothing ran.', 'expired'],
  ] as const)('%s says "%s"', async (how, line, card) => {
    const { rows, client } = db()
    await closeSiteCard(client, 'a', how)
    expect(askOutcomeLine(approvalOutcome(rows.tool_approval as never))).toBe(line)
    expect(rows.attention_item.status).toBe(card)
  })
  it('leaves a card that was already answered alone', async () => {
    const { rows, client } = db('denied')
    await closeSiteCard(client, 'a', 'online')
    expect(rows).toMatchObject({ tool_approval: { status: 'denied' }, attention_item: { status: 'pending' } })
  })
})

describe('the reply to a yes by text', () => {
  it('says where the website is, or why it did not go up', () => {
    expect(settleLine({ ok: true, decision: 'approve', success: true, said: 'It’s online: https://fernhill.example' })).toBe('It’s online: https://fernhill.example')
    expect(settleLine({ ok: true, decision: 'approve', success: true })).toBe('Approved. It ran.')
  })
})

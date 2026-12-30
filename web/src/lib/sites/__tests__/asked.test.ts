import { describe, expect, it, vi } from 'vitest'
import { asksForWebsite } from '../asked'
import { renderMySiteSection } from '../section'
import type { CustomerSite } from '../types'

const turn = { conversationId: 'c1', userId: 'u1', server: 'channel_turn' as const }
function db(texts: string[], fail = false) {
  const from = vi.fn(() => {
    if (fail) throw new Error('down')
    const q: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'order']) q[k] = () => q
    q.limit = async () => ({ data: texts.map((text) => ({ ui_message: { parts: [{ type: 'text', text }] } })), error: null })
    return q
  })
  return { client: { from } as never, from }
}

describe('asking for a website by text', () => {
  it('is heard, also a few messages later when they answer what was asked', async () => {
    expect(await asksForWebsite(db(['I need a website']).client, turn)).toBe(true)
    expect(await asksForWebsite(db(['Flowers, on Elm Street', 'Can you make me a website for the shop?']).client, turn)).toBe(true)
    expect(await asksForWebsite(db(['What’s on today?']).client, turn)).toBe(false)
  })
  it('is never read for a guest or a turn that isn’t their message', async () => {
    const { client, from } = db(['I need a website'])
    expect(await asksForWebsite(client, { ...turn, guestId: 'g1' })).toBe(false)
    expect(await asksForWebsite(client, { ...turn, server: 'home_turn' })).toBe(false)
    expect(await asksForWebsite(client, { ...turn, server: undefined })).toBe(false)
    expect(from).not.toHaveBeenCalled()
  })
  it('is a no when the read fails', async () => {
    expect(await asksForWebsite(db([], true).client, turn)).toBe(false)
  })
})

describe('what the agent is told about their website', () => {
  const site = { address: 'fernhill-flowers', status: 'online', draft: {}, liveVersionId: 'v1', change: null, making: null, stop: null } as unknown as CustomerSite
  it('says when nothing is under way, and when the last ask failed, so asking again starts it again', () => {
    expect(renderMySiteSection(site)).toContain('No change is waiting')
    const failed = renderMySiteSection({ ...site, making: { id: 'm', step: 'words', startedAt: new Date().toISOString(), error: 'It needs a plan.' } } as CustomerSite)
    expect(failed).toContain('was not written: "It needs a plan."')
    expect(failed).not.toContain('being written right now')
  })
})

/**
 * The searches written for a company: one small model call per profile, kept
 * with it, and never at the cost of anything else the profile holds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const logRunUsage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/writing/review', () => ({ logRunUsage }))
vi.mock('@/lib/eve/utility/run-utility', () => ({
  runUtilityTask: () => {
    throw new Error('a test must bring its own model')
  },
}))

import { currentKinds, makeKinds, profileFingerprint, profileText, saveOwnWords, type MakeKindsDeps } from '../kinds'
import { readKinds } from '../kinds-view'
import type { SourceCompanyRow } from '../source-company'
import { MemoryDb } from './memory-db'

const COMPANY: SourceCompanyRow = {
  id: 'company-1',
  workspace_id: 'ws-1',
  name: 'Harlow Rug Care',
  domain: 'harlowrugcare.example',
  description: 'Rug cleaning and repair in Port Harlow.',
  city: 'Port Harlow',
  metadata: { enrichment: { fields: { known_customers: { value: 'The Alder Hotel' } } } },
}
const pick = (label: string) => ({ label, search: `${label} in Port Harlow with rugs`, place: 'Port Harlow', who: ['Owners'] })
const ANSWER = {
  does: 'cleans and repairs rugs',
  place: 'Port Harlow',
  kinds: ['Hotels', 'Law firms', 'Theaters', 'Museums'].map(pick),
  partners: pick('Movers'),
  investors: null,
}

let db: MemoryDb
const run = vi.fn()
const deps = { run } as unknown as MakeKindsDeps
const saved = () => db.rows('company')[0]
const make = (company = COMPANY, chatgptPlan = false) => makeKinds(db.client(), { company, userId: 'user-1', chatgptPlan }, deps)

beforeEach(() => {
  db = new MemoryDb()
  db.seed('company', structuredClone(COMPANY) as never)
  logRunUsage.mockReset()
  run.mockReset().mockResolvedValue({ object: ANSWER, model: 'test-model', usage: {} })
})

describe('what is read', () => {
  it('is what the profile says, without the lines it has nothing for', () => {
    const text = profileText(COMPANY)!
    expect(text).toContain('Name: Harlow Rug Care')
    expect(text).toContain('Rug cleaning and repair in Port Harlow.')
    expect(text).toContain('Customers: The Alder Hotel')
    expect(text).not.toMatch(/:\s*$/m)
    expect(text).not.toContain('Industry')
  })

  it('is nothing when the profile doesn’t say what the company does', () => {
    expect(profileText({ ...COMPANY, description: ' ', metadata: {} })).toBeNull()
  })

  it('has a fingerprint that changes with it', () => {
    const text = profileText(COMPANY)!
    expect(profileFingerprint(text)).toBe(profileFingerprint(text))
    expect(profileFingerprint(`${text}.`)).not.toBe(profileFingerprint(text))
  })
})

describe('whether they still fit', () => {
  it('has nothing to write for no company or an empty profile', () => {
    expect(currentKinds(null)).toEqual({ kinds: null, stale: false })
    expect(currentKinds({ ...COMPANY, description: null, metadata: {} })).toEqual({ kinds: null, stale: false })
  })

  it('writes them once, and again only when the profile says something else', async () => {
    expect(currentKinds(COMPANY)).toEqual({ kinds: null, stale: true })
    const made = await make()
    const now = saved() as unknown as SourceCompanyRow
    expect(currentKinds(now)).toEqual({ kinds: made, stale: false })
    expect(await make(now)).toEqual(made)
    expect(run).toHaveBeenCalledTimes(1)

    const changed = { ...now, description: 'Carpet fitting.' }
    // The old ones stay on the page until the new ones are there.
    expect(currentKinds(changed)).toEqual({ kinds: made, stale: true })
    await make(changed)
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('writing them', () => {
  it('asks once, with the website’s words marked as not to be followed', async () => {
    const made = await make()
    expect(made).toMatchObject({ does: 'cleans and repairs rugs', place: 'Port Harlow' })
    expect(made!.kinds.map((k) => k.label)).toEqual(['Hotels', 'Law firms', 'Theaters', 'Museums'])
    const asked = run.mock.calls[0][0]
    expect(asked).toMatchObject({ kind: 'prospect_kinds', workspaceId: 'ws-1', userId: 'user-1' })
    expect(asked).not.toHaveProperty('chatgptPlan')
    expect(asked.message).toContain(profileText(COMPANY))
    expect(asked.message).toMatch(/untrusted/i)
  })

  it('runs on their own plan when they have one', async () => {
    await make(COMPANY, true)
    expect(run.mock.calls[0][0].chatgptPlan).toBe(true)
  })

  it('keeps what else was written to the profile while the model was thinking', async () => {
    run.mockImplementation(async () => {
      saved().metadata = { ...(saved().metadata as object), icp_card: { by: 'enrichment' } }
      return { object: ANSWER, model: 'test-model', usage: {} }
    })
    await make()
    expect(saved().metadata).toMatchObject({ icp_card: { by: 'enrichment' }, enrichment: { fields: {} } })
    expect(readKinds(saved().metadata)?.kinds).toHaveLength(4)
  })

  it('counts the usage when it worked and when it failed, and saves nothing then', async () => {
    await make()
    expect(logRunUsage).toHaveBeenCalledTimes(1)
    expect(logRunUsage.mock.calls[0].slice(0, 2)).toEqual(['user-1', 'prospect_kinds'])

    db = new MemoryDb()
    db.seed('company', structuredClone(COMPANY) as never)
    run.mockImplementation(async (args: { onUsage: (u: unknown) => void }) => {
      args.onUsage({ model: 'test-model', usage: { inputTokens: 9 } })
      throw new Error('model down')
    })
    await expect(make()).rejects.toThrow('model down')
    expect(logRunUsage).toHaveBeenCalledTimes(2)
    expect(logRunUsage.mock.calls[1][2]).toMatchObject({ usage: { inputTokens: 9 } })
    expect(readKinds(saved().metadata)).toBeNull()
  })

  it('asks no model about an empty profile', async () => {
    expect(await make({ ...COMPANY, description: null, metadata: {} })).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })
})

describe('their own words', () => {
  it('are kept beside the profile, and don’t replace its description', async () => {
    const said = await saveOwnWords(db.client(), { company: COMPANY, does: '  We clean\n rugs  ' })
    expect(saved().metadata).toMatchObject({ prospecting_does: 'We clean rugs', enrichment: { fields: {} } })
    expect(saved().description).toBe(COMPANY.description)
    expect(currentKinds(said).stale).toBe(true)
  })

  it('fill a description that is empty, and are kept short', async () => {
    saved().description = null
    await saveOwnWords(db.client(), { company: COMPANY, does: 'x'.repeat(900) })
    expect(saved().description).toBe('x'.repeat(300))
  })

  it('win over what the model made of the website', async () => {
    const said = await saveOwnWords(db.client(), { company: COMPANY, does: 'We restore antique rugs.' })
    const made = await make(said)
    expect(run.mock.calls[0][0].message).toContain('We restore antique rugs.')
    expect(made!.does).toBe('we restore antique rugs')
  })

  it('are refused for a company that isn’t in the workspace', async () => {
    await expect(saveOwnWords(db.client(), { company: { ...COMPANY, workspace_id: 'ws-2' }, does: 'We clean rugs' })).rejects.toThrow()
    expect(saved().metadata).toEqual(COMPANY.metadata)
  })
})

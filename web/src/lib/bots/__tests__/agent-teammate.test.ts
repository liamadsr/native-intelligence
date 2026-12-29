/**
 * One agent (docs/plans/always-on-agent.md §2c, decision 11): its one name,
 * the area faces never shown, and an area face's id resolving to its
 * workspace's Assistant.
 */
import { describe, expect, it } from 'vitest'
import {
  SELF_OWNER,
  agentName,
  agentTeammateIdFor,
  areaFaceKeyOf,
  drawnBots,
  isAgentTeammate,
  isAreaFaceTeammate,
  teammateOwnerOf,
  withAgentName,
  withoutAreaFaces,
} from '../agent-teammate'
import { unreadNoticesOf } from '../bot-notice'
import { withFailedNotices } from '../failed-notices'

const assistant = { id: 'as-1', workspace_id: 'ws-1', is_system: true, system_key: 'assistant', name: 'Assistant', reachable: true }
const mail = { id: 'mail-1', workspace_id: 'ws-1', is_system: true, system_key: 'mail', name: 'Mail', reachable: true }
const captures = { id: 'cap-1', workspace_id: 'ws-1', is_system: true, system_key: 'captures', name: 'Captures', reachable: true }
const writer = { id: 'writer', workspace_id: 'ws-1', is_system: false, system_key: null, name: 'Writer', reachable: true }
const helper = { id: 'helper', workspace_id: 'ws-1', is_system: false, system_key: null, name: 'Old helper', reachable: true }
const assistant2 = { id: 'as-2', workspace_id: 'ws-2', is_system: true, system_key: 'assistant', name: 'Assistant', reachable: true }
const mail2 = { id: 'mail-2', workspace_id: 'ws-2', is_system: true, system_key: 'mail', name: 'Mail', reachable: true }

describe('the agent’s name', () => {
  it('names it with the saved assistant name, else "Assistant"', () => {
    expect(agentName('Joseph')).toBe('Joseph')
    expect(agentName('  Ada ')).toBe('Ada')
    expect(agentName(null)).toBe('Assistant')
    expect(agentName('   ')).toBe('Assistant')
  })

  it('tells the agent and the area faces apart', () => {
    expect(isAgentTeammate(assistant)).toBe(true)
    expect(isAgentTeammate(mail)).toBe(false)
    expect(isAgentTeammate({ is_system: false, system_key: 'assistant' })).toBe(false)
    expect(isAreaFaceTeammate(mail)).toBe(true)
    expect(isAreaFaceTeammate(captures)).toBe(true)
    expect(isAreaFaceTeammate(assistant)).toBe(false)
    expect(isAreaFaceTeammate(writer)).toBe(false)
    expect(areaFaceKeyOf(captures)).toBe('captures')
    expect(areaFaceKeyOf(assistant)).toBeNull()
  })
})

describe('withAgentName', () => {
  const roster = [assistant, mail, captures, writer, helper, assistant2, mail2]

  it('names every Assistant, leaves everyone else the same object, and keeps the area faces (ids still resolve)', () => {
    const named = withAgentName(roster, 'Joseph')
    expect(named.map((t) => t.id)).toEqual(roster.map((t) => t.id))
    expect(named.filter((t) => t.name === 'Joseph').map((t) => t.id)).toEqual(['as-1', 'as-2'])
    for (const t of [mail, captures, writer, helper, mail2]) expect(named).toContain(t)
  })

  it('is the same array when nothing changes', () => {
    expect(withAgentName(roster, 'Assistant')).toBe(roster)
    const plain = [writer, mail]
    expect(withAgentName(plain, 'Joseph')).toBe(plain)
  })
})

describe('the agents there are to show', () => {
  const roster = [assistant, mail, captures, writer, helper, assistant2, mail2]

  it('withoutAreaFaces and drawnBots leave every area face out', () => {
    expect(withoutAreaFaces(roster).map((t) => t.id)).toEqual(['as-1', 'writer', 'helper', 'as-2'])
    expect(drawnBots(roster).map((t) => t.id)).toEqual(['as-1', 'writer', 'helper', 'as-2'])
  })

  it('an area face whose workspace’s Assistant isn’t in the roster stays drawn (its work stays with it)', () => {
    expect(withoutAreaFaces([mail2, writer]).map((t) => t.id)).toEqual(['mail-2', 'writer'])
    expect(drawnBots([assistant, mail, mail2]).map((t) => t.id)).toEqual(['as-1', 'mail-2'])
  })

  it('drawnBots leaves out who the person may not talk to, and keeps one the reach read couldn’t say of', () => {
    const mates = [{ ...writer, reachable: false }, { ...helper, reachable: null }, { id: 'unread', name: 'Unread' }]
    expect(drawnBots(mates).map((t) => t.id)).toEqual(['helper'])
  })
})

describe('agentTeammateIdFor', () => {
  const roster = [assistant, mail, writer, assistant2, mail2]

  it('an area face opens its own workspace’s Assistant', () => {
    expect(agentTeammateIdFor(roster, 'mail-1')).toBe('as-1')
    expect(agentTeammateIdFor(roster, 'mail-2')).toBe('as-2')
  })

  it('anyone else is itself, and so is an area face whose Assistant isn’t held', () => {
    expect(agentTeammateIdFor(roster, 'writer')).toBe('writer')
    expect(agentTeammateIdFor(roster, 'as-1')).toBe('as-1')
    expect(agentTeammateIdFor(roster, 'unknown')).toBe('unknown')
    expect(agentTeammateIdFor([mail], 'mail-1')).toBe('mail-1')
  })
})

describe('teammateOwnerOf: whose bot a notice’s teammate is (one face)', () => {
  const roster = [assistant, mail, captures, writer, mail2]

  it('an area face stands for its workspace’s Assistant; anyone else, and an area face with no Assistant held, for itself', () => {
    const ownerOf = teammateOwnerOf(roster)
    expect(ownerOf('mail-1')).toBe('as-1')
    expect(ownerOf('cap-1')).toBe('as-1')
    expect(ownerOf('writer')).toBe('writer')
    expect(ownerOf('as-1')).toBe('as-1')
    expect(ownerOf('mail-2')).toBe('mail-2')
    expect(ownerOf('unknown')).toBe('unknown')
    expect(teammateOwnerOf([writer])).toBe(SELF_OWNER)
  })

  it('the client’s notice filters read through it: the bubble’s unread list and the failed-run dot', () => {
    const ownerOf = teammateOwnerOf(roster)
    const notice = (id: string, teammate: string, over: Record<string, unknown> = {}) => ({
      id,
      type: 'work_failed',
      title: 'Mail',
      body: null,
      is_read: false,
      is_archived: false,
      metadata: { teammate_id: teammate, sentence: 'I couldn’t finish.', work_item_id: `wi-${id}` },
      ...over,
    })
    const held = [notice('n1', 'mail-1'), notice('n2', 'as-1'), notice('n3', 'writer'), notice('n4', 'cap-1', { is_read: true })]
    expect(unreadNoticesOf(held, 'as-1', new Set(), ownerOf).map((n) => n.id)).toEqual(['n1', 'n2'])
    // Without the mapping (the default): the exact teammate only.
    expect(unreadNoticesOf(held, 'as-1', new Set()).map((n) => n.id)).toEqual(['n2'])
    const counts = withFailedNotices(new Map(), held, ownerOf)
    expect(counts.get('tm:as-1')?.beckoning).toHaveLength(2)
    expect(counts.has('tm:mail-1')).toBe(false)
    expect(counts.get('tm:writer')?.beckoning).toHaveLength(1)
  })
})

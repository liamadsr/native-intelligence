/**
 * The person's own coding agent as a job's engine (models-and-jobs phase 5):
 * which computers can take a background job, what a setting may name, what
 * a row shows, the computer's own yes (its heartbeat, the ask), and how
 * Activity names a run that ran there. Made-up computers.
 */
import { describe, expect, it } from 'vitest'
import {
  CODEX_BACKGROUND_REASON,
  ownAgentChoiceProblem,
  ownAgentChoiceView,
  ownAgentComputerViews,
  ownAgentRefusal,
  registryAllowsBackground,
  type OwnAgentDevice,
} from '../own-agent'
import { activityRunIdOf, agentRunActivityItem, labelOwnAgentRows, ownAgentRanOn } from '../activity'
import { cleanBackgroundAgents, parseHeartbeat } from '@/lib/local-agent/device'
import { parseBackgroundAgentChange } from '@/lib/local-agent/local-models'
import { LocalAgentError } from '@/lib/local-agent/store'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'

const device = (over: Partial<OwnAgentDevice> = {}): OwnAgentDevice => ({
  deviceId: MAC,
  name: 'Studio Mac',
  online: false,
  platform: 'macos',
  capabilities: ['backgroundJobs'],
  backgroundAgents: ['claude-code'],
  offers: [{ id: 'claude-code', label: 'Claude Code' }],
  ...over,
})

describe('ownAgentRefusal', () => {
  it('a computer that said yes can take one, online or not', () => {
    expect(ownAgentRefusal(device(), 'claude_code')).toBeNull()
    expect(ownAgentRefusal(device({ online: true, offers: null }), 'claude_code')).toBeNull()
  })

  it('every other case says why, in the page’s words', () => {
    expect(ownAgentRefusal(device(), 'codex')).toEqual({ code: 'AGENT_NOT_ALLOWED', problem: CODEX_BACKGROUND_REASON })
    expect(ownAgentRefusal(null, 'claude_code')?.code).toBe('DEVICE_NOT_READY')
    expect(ownAgentRefusal(device({ platform: 'windows' }), 'claude_code')?.problem).toContain('macOS only')
    expect(ownAgentRefusal(device({ capabilities: [] }), 'claude_code')?.problem).toContain('Update the app')
    expect(ownAgentRefusal(device({ backgroundAgents: null }), 'claude_code')?.problem).toContain('Update the app')
    expect(ownAgentRefusal(device({ offers: [] }), 'claude_code')).toMatchObject({ code: 'AGENT_NOT_ALLOWED', problem: 'Update the Native Intelligence app on Studio Mac to use Claude Code from here.' })
    expect(ownAgentRefusal(device({ offers: [], appVersion: '0.2.122' }), 'claude_code')?.problem).toBe('Claude Code isn’t installed on Studio Mac. Install it and sign in there, then add it here.')
    expect(ownAgentRefusal(device({ backgroundAgents: [] }), 'claude_code')).toMatchObject({ code: 'AGENT_NOT_ALLOWED', problem: expect.stringContaining('asks you to confirm') })
  })
})

describe('settings and views', () => {
  it('only Claude Code may run background jobs (the registry and the code agree)', () => {
    expect(registryAllowsBackground('claude-code')).toBe(true)
    expect(registryAllowsBackground('codex')).toBe(false)
  })

  it('a model and effort the agent lists, or its default', () => {
    expect(ownAgentChoiceProblem('claude_code', { model: null, effort: null })).toBeNull()
    expect(ownAgentChoiceProblem('claude_code', { model: 'sonnet', effort: 'high' })).toBeNull()
    expect(ownAgentChoiceProblem('claude_code', { model: 'gpt-9', effort: null })).toBe('model')
    expect(ownAgentChoiceProblem('claude_code', { model: 'sonnet', effort: 'ludicrous' })).toBe('effort')
  })

  it('the picker lists only computers that can take one, with the agent’s models', () => {
    const views = ownAgentComputerViews([device(), device({ deviceId: 'other', backgroundAgents: [] })])
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ deviceId: MAC, name: 'Studio Mac', engine: 'claude_code', agentLabel: 'Claude Code', online: false })
    expect(views[0].models.map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku'])
  })

  it('a row set to the agent: its computer, the model’s label, and why the next run won’t use it', () => {
    expect(ownAgentChoiceView({ engine: 'claude_code', deviceId: MAC, model: 'sonnet', effort: null }, [device()])).toMatchObject({
      name: 'Studio Mac', agentLabel: 'Claude Code', model: 'sonnet', problem: null,
    })
    expect(ownAgentChoiceView({ engine: 'claude_code', deviceId: MAC, model: null, effort: null }, []).problem).toContain('removed')
  })
})

describe('the computer’s own yes', () => {
  it('a heartbeat carries the agents it allows, cleaned', () => {
    expect(cleanBackgroundAgents(['claude-code', 'claude-code', 'Not An Id', 3])).toEqual(['claude-code'])
    expect(cleanBackgroundAgents('claude-code')).toBeNull()
    expect(parseHeartbeat({ deviceId: MAC, grants: [], backgroundAgents: ['claude-code'] })).toMatchObject({ backgroundAgents: ['claude-code'] })
    expect(parseHeartbeat({ deviceId: MAC, grants: [] })).not.toHaveProperty('backgroundAgents')
  })

  it('the page may ask about Claude Code only; Codex is refused with its reason', () => {
    expect(parseBackgroundAgentChange({ worker: 'claude-code', allow: true })).toEqual({ worker: 'claude-code', allow: true })
    expect(() => parseBackgroundAgentChange({ worker: 'claude-code' })).toThrow(LocalAgentError)
    expect(() => parseBackgroundAgentChange({ worker: 'codex', allow: true })).toThrow(CODEX_BACKGROUND_REASON)
  })
})

describe('Activity', () => {
  it('a run handed to the agent: engine claude_code, on the computer, the person’s own plan, no model of ours', () => {
    const item = agentRunActivityItem({ id: RUN, kind: 'workspace', status: 'running', origin: 'chat_helper', server_helper: 'research', helper_model: 'deepseek-v4-flash', created_at: '2026-12-05T00:00:00Z', started_at: null, own_agent_device_id: MAC } as never)
    expect(item).toMatchObject({ engine: 'claude_code', place: 'device', payer: 'own_agent', model: null })
  })

  it('names the computer: "Your Claude Code on <name>"', async () => {
    expect(ownAgentRanOn('Studio Mac')).toBe('Your Claude Code on Studio Mac')
    expect(ownAgentRanOn(null)).toBe('Your Claude Code on your computer')
    expect(activityRunIdOf(`agent_run:${RUN}`)).toBe(RUN)
    expect(activityRunIdOf(`run:agent_run:${RUN}:x`)).toBe(RUN)
    expect(activityRunIdOf('local_agent_session:x')).toBeNull()
    const db = {
      from: (table: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          in: async () => ({ data: table === 'agent_run' ? [{ id: RUN, own_agent_device_id: MAC }] : [{ id: MAC, name: 'Studio Mac' }], error: null }),
        }
        return b
      },
    }
    const out = await labelOwnAgentRows(db as never, 'user-1', [
      { id: `agent_run:${RUN}`, engine: 'claude_code' } as never,
      { id: 'agent_run:other', engine: 'ours' } as never,
    ])
    expect(out[0]).toMatchObject({ ranOn: 'Your Claude Code on Studio Mac' })
    expect(out[1]).not.toHaveProperty('ranOn')
  })
})

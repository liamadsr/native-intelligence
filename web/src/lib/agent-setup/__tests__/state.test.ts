import { describe, expect, it } from 'vitest'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import { SETUP_JOBS, setupRule } from '../jobs'
import { heldTrouble, setupComputer, setupStep, troubleKind } from '../state'

const mac = (o: Partial<OwnAgentDevice> = {}): OwnAgentDevice => ({
  deviceId: 'd1', name: 'Alex’s MacBook', online: true, platform: 'macos', capabilities: ['backgroundJobs'], backgroundAgents: [],
  offers: [{ id: 'claude-code', label: 'Claude Code' }] as OwnAgentDevice['offers'], ...o,
})

describe('where the setup stands', () => {
  it('goes app, Claude Code, the yes, done', () => {
    expect(setupStep(null, null)).toBe('app')
    expect(setupStep(mac({ capabilities: [], backgroundAgents: null }), null)).toBe('app')
    expect(setupStep(mac({ offers: [] }), null)).toBe('claude')
    expect(setupStep(mac(), null)).toBe('allow')
    expect(setupStep(mac({ backgroundAgents: ['claude-code'] }), null)).toBe('allow')
    expect(setupStep(mac({ backgroundAgents: ['claude-code'] }), 'd1')).toBe('done')
  })
  it('is not done when the yes was taken back', () => {
    expect(setupStep(mac(), 'd1')).toBe('allow')
  })
  it('never picks a Windows computer, and keeps the one in use', () => {
    expect(setupComputer([mac({ platform: 'windows' })], null)).toBeNull()
    const other = mac({ deviceId: 'd2' })
    expect(setupComputer([mac({ online: false }), other], null)?.deviceId).toBe('d2')
    expect(setupComputer([mac({ online: false }), other], 'd1')?.deviceId).toBe('d1')
  })
})

describe('the jobs one press sets', () => {
  it('are the nine the person’s own agent does, none of them falling back to our models', () => {
    expect([...SETUP_JOBS].sort()).toEqual(['briefings', 'drafts', 'dreamer', 'helpers', 'main_messages', 'main_scheduled', 'meetings', 'memory', 'recording_notes'])
    for (const key of SETUP_JOBS) {
      const rule = setupRule(key)
      expect(rule.ifUnavailable, key).not.toBe('fallback')
      expect(rule.waitThen, key).not.toBe('fallback')
    }
  })
})

describe('why it can’t run', () => {
  it('reads the desktop’s own sentences', () => {
    expect(troubleKind("Claude Code isn't installed on this computer: there's no `claude` on your login shell's PATH.")).toBe('not_installed')
    expect(troubleKind("Claude Code isn't signed in on this Mac. Open Terminal, run `claude`, then `/login`.")).toBe('signed_out')
    expect(troubleKind('Claude usage limit reached')).toBe('plan_limit')
    expect(troubleKind('something else')).toBe('other')
  })
  it('names the Mac and the one fix', () => {
    expect(heldTrouble({ why: 'asleep', computer: 'Alex’s MacBook', problem: null })).toEqual({ title: 'Alex’s MacBook is asleep', text: 'Your message is saved. The agent answers when the Mac wakes up.' })
    expect(heldTrouble({ why: 'not_ready', computer: 'Alex’s MacBook', problem: 'Claude Code isn’t installed on Alex’s MacBook.' }).text).toBe('Install it, then try again.')
  })
})

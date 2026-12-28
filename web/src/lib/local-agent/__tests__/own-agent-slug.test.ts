/**
 * The name of work done by the person's own coding agent: held to the job
 * catalog's list of agents, priced at nothing, labelled as itself, and its
 * vendor known to the reviewer that must pick another one.
 */
import { describe, expect, it } from 'vitest'
import { OWN_AGENT_WORKER } from '@/lib/ai/jobs/catalog'
import { modelVendor } from '@/lib/ai/reviewer-model'
import { usageProviderLabel } from '@/lib/ai/models'
import { utilityEngineForModel } from '@/lib/eve/utility/spec'
import { OWN_AGENT_SLUG_WORKERS, ownAgentSlug, ownAgentWorkerOfSlug } from '../own-agent-slug'

describe('own agent slugs', () => {
  it('covers exactly the agents a job can be set to', () => {
    expect([...OWN_AGENT_SLUG_WORKERS].sort()).toEqual(Object.values(OWN_AGENT_WORKER).sort())
  })

  it('names the agent and its model, and reads back', () => {
    expect(ownAgentSlug('claude-code', 'opus')).toBe('claude-code/opus')
    expect(ownAgentSlug('codex', null)).toBe('codex/default')
    expect(ownAgentWorkerOfSlug('claude-code/opus')).toBe('claude-code')
    for (const other of ['claude-code/', 'claude-code', 'claude-opus-5-5', 'chatgpt-plan/gpt-5.5', 'local-model/x', '', null, undefined]) {
      expect(ownAgentWorkerOfSlug(other)).toBeNull()
    }
  })

  it('usage and the reviewer read it as the agent it is', () => {
    expect(usageProviderLabel('claude-code/opus')).toBe('claude-code')
    expect(utilityEngineForModel('claude-code/opus')).toBe('claude_code')
    expect(utilityEngineForModel('copilot/default')).toBe('copilot')
    expect(modelVendor('claude-code/default')).toBe('anthropic')
    expect(modelVendor('codex/default')).toBe('openai')
    expect(modelVendor('copilot/gpt-5.5')).toBe(modelVendor('gpt-5.5'))
  })
})

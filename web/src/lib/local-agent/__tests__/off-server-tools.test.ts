import { describe, it, expect } from 'vitest'
import { OFF_SERVER_WITHHELD_TOOLS } from '../off-server-tools'
import { EVE_ONLY_TOOLS } from '../background-tools'
import { ALL_TOOL_NAMES, getToolSideEffect } from '@/lib/ai/tool-registry'
import { computeWorkRunCeiling } from '@/lib/agent-run/run-work-spec-rebuild'

/**
 * S2: what a job thinking off our servers (a computer's model, the person's
 * own Claude Code) never gets. Every name is real: eve's own web tools, or a
 * registry tool a work run would otherwise hold, so the set can't silently
 * name nothing.
 */
describe('OFF_SERVER_WITHHELD_TOOLS', () => {
  it('names eve’s web tools and registry tools inside a work run’s ceiling, nothing else', () => {
    const ceiling = computeWorkRunCeiling()
    const registry = new Set(ALL_TOOL_NAMES)
    for (const name of OFF_SERVER_WITHHELD_TOOLS) {
      if (name === 'web_fetch' || name === 'web_search') {
        expect(EVE_ONLY_TOOLS.has(name)).toBe(true)
        continue
      }
      expect(registry.has(name), name).toBe(true)
      expect(ceiling.has(name), name).toBe(true)
    }
  })
  it('the status changes it withholds are writes, the lookup a read', () => {
    for (const name of ['update_action', 'complete_action', 'create_actions_batch']) expect(getToolSideEffect(name)).toBe('internal-write')
    expect(getToolSideEffect('get_url_inspection')).toBe('read')
  })
})

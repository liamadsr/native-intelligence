/**
 * A chat turn on the model on the person's computer (docs/plans/models-and-jobs.md,
 * "Built: conversations on a local model"): the turn's durable state, read
 * by the model resolver (./chat-model.ts), the tool resolver
 * (../tools/workspace_tools.ts), the tool dispatch (./spec-client.ts) and the
 * usage meter (../hooks/usage-meter.ts).
 *
 *   - ./local-model.ts turnLocalModel: set at turn.started when the spec says
 *     the turn runs there (spec.jobEngine local, spec.computerModel), cleared when the computer goes
 *     and the rest of the turn runs on our models.
 *   - turnFellBack: the job is set to a computer but this turn (or the rest
 *     of it) ran on our models, and why; the usage report carries it.
 *
 * Ids and sentences only, no credential.
 */
import { defineState } from 'eve/context'
import { turnLocalModel } from './local-model.js'

export type ChatFellBack = { from: 'local' | 'claude_code' | 'codex' | 'copilot'; reason: string }

export const turnFellBack = defineState<ChatFellBack | null>('chat-agent.fell-back', () => null)

/** Shape-guard a spec's `fellBack`, or null. Pure. */
export function validFellBack(value: unknown): ChatFellBack | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as { from?: unknown; reason?: unknown }
  if (v.from !== 'local' && v.from !== 'claude_code' && v.from !== 'codex' && v.from !== 'copilot') return null
  const reason = typeof v.reason === 'string' ? v.reason.trim().slice(0, 300) : ''
  return { from: v.from, reason }
}

/** The sentence a turn records when its computer goes mid-turn. */
export const MID_TURN_FALLBACK: ChatFellBack = {
  from: 'local',
  reason: 'your computer wasn’t there when this turn needed it, so the rest of the turn ran on our models',
}

/** Whether this session's current step runs on the computer's model. Never throws. */
export function localStepActive(): boolean {
  try {
    return turnLocalModel.get() !== null
  } catch {
    return false
  }
}

/** This turn's fallback, or null. Never throws. */
export function currentFellBack(): ChatFellBack | null {
  try {
    return turnFellBack.get()
  } catch {
    return null
  }
}

/**
 * How many of the tools search_tools discovered this session ride a step on
 * the computer's model (the newest): the rest stay one search away. Each
 * advertised schema costs its window (src/lib/chat/__tests__/chat-run-rebuild-local-model.test.ts measures it).
 */
export const LOCAL_DISCOVERED_TOOLS = 3

/** The newest `LOCAL_DISCOVERED_TOOLS` of the discovered names (insertion-ordered), on a local step; all of them otherwise. Pure. */
export function localDiscovered(names: readonly string[], local: boolean): string[] {
  return local ? names.slice(-LOCAL_DISCOVERED_TOOLS) : [...names]
}

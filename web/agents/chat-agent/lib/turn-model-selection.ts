/**
 * This turn's model selection, as the model resolver (./chat-model.ts) chose
 * it: durable session state, so it survives memo expiry and process changes,
 * and a later model step never silently switches Max to Light on a spec
 * outage. Its own module so the tool dispatch (./spec-client.ts) can read the
 * turn's model without importing the resolver (which imports the dispatch).
 *
 * The tool dispatch sends the model with review_post alone (content C0): the
 * post reviewer must be another vendor than the writer, and the writer is
 * this turn's model. It rides the authenticated envelope, never the model's
 * input.
 */
import { defineState } from 'eve/context'
import type { ModelSelection } from './spec-client.js'

export const turnModelSelection = defineState<ModelSelection | null>('chat-agent.turn-model-selection', () => null)

/** The model this turn runs on (a Gateway slug), or null before the resolver ran. */
export function currentTurnModel(): string | null {
  try {
    const selection = turnModelSelection.get()
    // A selection is a bare model id or an object carrying one.
    const model = typeof selection === 'string' ? selection : selection?.model
    return typeof model === 'string' && model ? model : null
  } catch {
    return null
  }
}

/**
 * Whether this turn's first model call skips the prompt-cache write: the
 * spec's `firstStepCache` (src/lib/chat/chat-run-rebuild.ts
 * firstStepCacheRule), saved at turn.started so the step resolver reads it
 * without a spec. Durable turn state like the selection; false by default and
 * set on every turn.
 */
export const turnFirstStepUncached = defineState<boolean>('chat-agent.turn-first-step-uncached', () => false)

/** The spec's `firstStepCache`, shape-guarded: only exactly 'skip' skips. Never throws. */
export function firstStepUncachedFromSpec(spec: unknown): boolean {
  return !!spec && typeof spec === 'object' && (spec as { firstStepCache?: unknown }).firstStepCache === 'skip'
}

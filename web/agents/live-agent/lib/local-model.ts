/**
 * A server job's model on the person's own computer (docs/plans/models-and-jobs.md,
 * phase 4). When a job's spec carries `localModel` (the person picked "A local
 * model on <computer>" for the job, and that computer is ready), the job stays
 * here, in eve: its agent loop, its tools, its data. Only its model calls go
 * out, as OpenAI chat-completions requests to the app's internal route
 * (src/app/api/internal/local-model/v1/chat/completions), which hands each to
 * that computer's app; the app there sends it to the model the person
 * confirmed on that computer, and nowhere else. Nothing goes through the AI
 * Gateway and nothing is billed: the computer runs it.
 *
 * ONE FILE, COPIED: each eve agent that runs a job on a computer's model keeps
 * a byte-identical copy at lib/local-model.ts (an agent bundles only its own
 * folder): the utility agent (one-shots: drafts, memory, notes from
 * recordings, the look-ahead), the work agent (the Dreamer, helpers,
 * meeting prep), the chat agent (the main agent's conversation turns,
 * which uses the live model and the turn state only: its own resolver keeps
 * the home thread's long window, lib/chat-model.ts) and the live agent (a
 * meeting's copilot, its notes and the pass after it).
 * agents/utility/lib/__tests__/local-model-drift.test.ts keeps them equal. It imports nothing agent-specific: each agent passes its own
 * connection (its spec-client's localModelProxy: the route's base URL, and a
 * fetch carrying that agent's run secret and token).
 *
 * A provider-package import in the agents, as the ChatGPT plan model's is:
 * the eve-everywhere tripwire's PROVIDER_IMPORT_ALLOWLIST names each copy,
 * pinned to `createOpenAI`.
 *
 * Scopes, as eve allows (a live model only at step.started):
 *   - a turn or session selection: localTurnSelection, serializable, naming a
 *     real catalog slug with the Gateway allowed only a host that doesn't
 *     exist (`only: [LOCAL_MODEL_PROVIDER]`). Never called: every step runs on
 *     the step model. Were anything to call it, the Gateway would find no
 *     host and refuse rather than bill.
 *   - step.started: localStepSelection, the live model (the AI SDK's OpenAI
 *     chat model on the route).
 *
 * The provider is named LOCAL_MODEL_PROVIDER: eve names the steps
 * `local-model/<id>`, and adds none of its extras (no Exa web search, no
 * hosted tools) for a provider it doesn't know. The app logs the usage
 * itself, at no cost, from the route (where it knows the computer).
 *
 * Secrets: the run token and the internal secret ride the custom `fetch`,
 * never the provider's `headers`, which the SDK's workflow serializer would
 * write out with the model. The API key is a placeholder the fetch drops. The
 * route keeps none of it: what reaches the computer is the request's messages
 * and tools, no header, no key.
 */
import { createOpenAI } from '@ai-sdk/openai'
import { defineState, type SessionAuth } from 'eve/context'

/** createOpenAI's `name`: eve's step model ids are `local-model/<id>`. */
export const LOCAL_MODEL_PROVIDER = 'local-model'

/**
 * The window handed to eve for a computer's model: the least a computer must
 * run its model with (the Engines tab's check, phase 2), so eve compacts
 * before a prompt outgrows it.
 */
export const LOCAL_WINDOW_TOKENS = 32_000

/**
 * The session's guard: a real catalog slug the Gateway may serve from no host
 * (see the header). Never a ChatGPT plan model: those run only on the person's
 * plan, never as a Gateway slug (src/lib/chatgpt/__tests__/plan-models.test.ts).
 */
const LOCAL_GUARD_MODEL = 'deepseek/deepseek-v4-flash'

/** A job on a computer's model (a spec's `localModel`): the window eve compacts at. */
export type LocalModel = { window: number }

/** Where a local model calls: the route's base URL and a fetch carrying the agent's run credentials. */
export type LocalModelProxy = { baseURL: string; fetch: typeof fetch }

/** Shape-guard a spec's `localModel`, or null. */
export function validLocalModel(value: unknown): LocalModel | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const w = (value as { window?: unknown }).window
  const window = typeof w === 'number' && Number.isFinite(w) && w >= 4_000 && w <= 1_000_000 ? Math.floor(w) : LOCAL_WINDOW_TOKENS
  return { window }
}

/** The turn- or session-scope selection: serializable, never called (see the header). */
export function localTurnSelection(local: LocalModel) {
  return {
    model: LOCAL_GUARD_MODEL,
    modelContextWindowTokens: local.window,
    modelOptions: { providerOptions: { gateway: { only: [LOCAL_MODEL_PROVIDER] } } },
  }
}

/** The live model itself, for an agent that wraps it (the utility agent's middleware). */
export function localLanguageModel(proxy: LocalModelProxy) {
  const provider = createOpenAI({ name: LOCAL_MODEL_PROVIDER, baseURL: proxy.baseURL, apiKey: LOCAL_MODEL_PROVIDER, fetch: proxy.fetch })
  // The id is a name only: the computer runs the model the person confirmed there.
  return provider.chat('computer')
}

/** The step's live model. */
export function localStepSelection(local: LocalModel, proxy: LocalModelProxy) {
  return { model: localLanguageModel(proxy), modelContextWindowTokens: local.window }
}

/** This session's computer model, or null: durable session state (no credential), so step.started reads it after a process change. */
export const turnLocalModel = defineState<LocalModel | null>('local-model.model', () => null)

/**
 * Before each step on a computer's model, the app says where it runs:
 * 'local' (the computer is there), 'ours' (it isn't, and the job's rule
 * falls back: this step and the rest run on the session's own model), or a
 * refusal (it isn't, and the rule doesn't fall back: the turn fails with that
 * sentence).
 */
export type LocalReadiness = 'local' | 'ours' | { refused: string }

type Handler = (event: unknown, ctx: { session: { auth: SessionAuth } }) => Promise<unknown>
type ModelEvents = { 'session.started': Handler; 'turn.started': Handler; 'step.started': Handler }

export interface LocalAwareModel {
  runToken: (auth: SessionAuth) => string
  /** The spec's `localModel` (validLocalModel), or null when the job runs on the session's own model. */
  local: (runToken: string) => Promise<LocalModel | null>
  proxy: (runToken: string) => LocalModelProxy
  ready: (runToken: string) => Promise<LocalReadiness>
  isLaterTurn?: (runToken: string) => boolean
}

/**
 * An agent's model events with a computer's model in front: the inner events
 * (planAwareSessionModelEvents) still pick and keep the session's own model,
 * which is where a step goes when the computer is gone and the job's rule
 * falls back. A later turn reads the spec again (a run that fell back stays
 * on its own model).
 */
export function localAwareModelEvents<E extends ModelEvents>(inner: E, m: LocalAwareModel): E {
  const events: ModelEvents = {
    'session.started': async (event, ctx) => {
      const own = await inner['session.started'](event, ctx)
      const local = await m.local(m.runToken(ctx.session.auth))
      if (!local) return own
      turnLocalModel.update(() => local)
      return localTurnSelection(local)
    },
    'turn.started': async (event, ctx) => {
      const runToken = m.runToken(ctx.session.auth)
      // The inner events first: a later turn's spec read there is the one `local` reuses.
      const own = await inner['turn.started'](event, ctx)
      let local = turnLocalModel.get()
      if (local && m.isLaterTurn?.(runToken)) {
        const fresh = await m.local(runToken).catch(() => local)
        if (!fresh) {
          turnLocalModel.update(() => null)
          local = null
        }
      }
      return local ? localTurnSelection(local) : own
    },
    'step.started': async (event, ctx) => {
      const local = turnLocalModel.get()
      if (!local) return inner['step.started'](event, ctx)
      const runToken = m.runToken(ctx.session.auth)
      const ready = await m.ready(runToken)
      if (ready === 'local') return localStepSelection(local, m.proxy(runToken))
      if (ready === 'ours') {
        turnLocalModel.update(() => null)
        return inner['step.started'](event, ctx)
      }
      throw new Error(ready.refused)
    },
  }
  return events as E
}

/**
 * The fixed model of every AI surface other than the main chat's turns: what
 * a job runs on when nobody chose (Auto). A person's AI job setting
 * (docs/plans/models-and-jobs.md, src/lib/ai/jobs/resolve.ts) changes the
 * model of their own jobs; each catalog job's default is one of these, and
 * callers with no person behind them keep calling surfaceModel.
 *
 * Nobody picks a model any more (Liam, 2026-10-15): Settings → AI Models, the
 * composer's picker, the flow model pin and the live-agent recipe's model are
 * gone, and `workspace.settings.ai_models` is no longer read (the data stays,
 * inert). What used to be ten per-workspace choices is one constant per
 * surface:
 *
 *   - Flash (DEFAULT_MODEL) wherever a person waits or the work is routine:
 *     the live agent, the desktop quick ask, drafts and titles, the knowledge
 *     graph. Loops, flows and background helpers run Flash too, at the tier
 *     their run carries (src/lib/ai/model-route.ts: Think by default).
 *   - CALL_LISTENING_MODEL for one step of a customer's phone call, where a
 *     second of silence is heard.
 *   - STRONG_MODEL where the work needs it technically: coding runs (the
 *     coding agent runs Anthropic models) and document ingest (it sends the
 *     PDF itself, so the model must read PDFs).
 *
 * The main chat's model is the turn's tier (routeChatTurn), never a surface
 * constant: the home thread runs Fast or Think on Flash and never switches.
 *
 * The eve agents under /agents cannot import from src, so each keeps a literal
 * spec-fetch-failure fallback that mirrors its surface model here. When one
 * changes, update the matching agent constant too (the drift tests name them).
 */

import { DEFAULT_MODEL, STRONG_MODEL, gatewayModelSlug } from './models'

/**
 * What a caller said on a business's phone (src/lib/customer-calls), read while
 * they wait. Twenty played calls, 2026-12-30: this one read all of them right
 * in 1.2 s at the median; Flash took 2.9 s and lost four.
 */
const CALL_LISTENING_MODEL = 'gpt-5.6-luna'

export const SURFACE_MODELS = {
  live_agent: DEFAULT_MODEL,
  device_ask: DEFAULT_MODEL,
  skill_runs: DEFAULT_MODEL,
  work_agent: DEFAULT_MODEL,
  knowledge: DEFAULT_MODEL,
  drafting: DEFAULT_MODEL,
  customer_call: CALL_LISTENING_MODEL,
  document_ingest: STRONG_MODEL,
  coding_runs: STRONG_MODEL,
} as const

export type ModelSurface = keyof typeof SURFACE_MODELS

/** The bare app model id a surface runs on. */
export function surfaceModel(surface: ModelSurface): string {
  return SURFACE_MODELS[surface]
}

/** The Gateway catalog slug a surface runs on. */
export function surfaceModelSlug(surface: ModelSurface): string {
  return gatewayModelSlug(SURFACE_MODELS[surface])
}

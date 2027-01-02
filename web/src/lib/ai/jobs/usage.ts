/**
 * The usage ledger (docs/plans/models-and-jobs.md §6): what each model call
 * was (its job), what ran it (engine), where (place, device) and who paid.
 *
 * Every usage row goes through logUsage → runLogUsageRpc (src/lib/ai/auth.ts),
 * which puts these values into the row's `metadata` (usageLedgerMetadata).
 * Migration 730's trigger copies them into ai_usage_logs' own columns. The
 * code never names the columns in a write, so a usage row is written exactly
 * as before whether or not 730 is applied.
 *
 * A caller that knows its job (the spec it ran, the run it belongs to) passes
 * it; every other row gets its job from what the call site already says: its
 * `feature`, and for the main chat why the turn ran (jobKeyForUsage). The
 * readers (cost.ts, activity.ts) derive the job the same way for rows written
 * before the ledger existed, so the Models page shows real history at once.
 *
 * Pure: no I/O. Client-safe (the page may label rows with it).
 */
import { CHATGPT_PLAN_PROVIDER } from '@/lib/chatgpt/plan-models'
import { LOCAL_MODEL_PROVIDER } from '@/lib/local-agent/local-model-wire'
import type { UtilityKind } from '@/lib/eve/utility-run-token'
import type { HomeTurnReason } from '@/lib/chat/home-turn'
import type { ServerHelperKind } from '@/lib/chat/start-helper'
import {
  HOME_TURN_REASON_JOB,
  JOB_ENGINES,
  jobDefinition,
  SERVER_HELPER_JOB,
  SURFACE_JOB,
  UTILITY_KIND_JOB,
  isJobEngine,
  isJobKey,
  isOwnAgentEngine,
  ownAgentEngineOfWorker,
  mainChatTurnJob,
  type JobEngine,
  type JobKey,
  type JobPayer,
  type JobPlace,
} from './catalog'

// ── The job of a usage row ──────────────────────────────────────────────────

/**
 * The job of each `feature` a usage row is written under. A null is
 * deliberate: the work is no job a person can set (embeddings for search,
 * transcription, the quick decisions), shown in the catalog's Fixed services.
 * Each entry names the mapping it comes from where one exists, so a change
 * there follows here.
 */
export const FEATURE_JOB: Readonly<Record<string, JobKey | null>> = {
  // The main chat and a work run are AMBIGUOUS by their feature alone
  // (AMBIGUOUS_FEATURES): a chat turn may be the person's message, a
  // scheduled turn, a teammate's chat or a relay; a work run a helper, a
  // Dreamer's run, meeting prep or a loop's run. Their job comes from the
  // turn's or the run's own facts (the hints, the caller's job), never from
  // the feature: with none, the row has no job.
  ai_chat: null,
  work_run: null,
  // Agents on their own surface.
  flow_run_skill: SURFACE_JOB.skill_runs,
  live_agent: SURFACE_JOB.live_agent,
  device_ask: SURFACE_JOB.device_ask,
  local_agent: 'computer_coding',
  // Utility kinds, by the feature each logs under (src/lib/eve/utility/spec.ts UTILITY_KIND_SPECS).
  'browser.field_text': UTILITY_KIND_JOB.browser_field_text,
  'eval.judge': UTILITY_KIND_JOB.eval_judge,
  'web_research.plan': UTILITY_KIND_JOB.plan_web_search,
  generate_title: UTILITY_KIND_JOB.generate_title,
  skill_draft: UTILITY_KIND_JOB.skill_draft,
  claim_extraction: UTILITY_KIND_JOB.claim_extraction,
  draft_followup_email: UTILITY_KIND_JOB.draft_followup,
  email_draft_reply: UTILITY_KIND_JOB.email_draft_reply,
  outreach_draft: UTILITY_KIND_JOB.outreach_draft,
  knowledge_brief: UTILITY_KIND_JOB.knowledge_brief,
  knowledge_weaver_judge: UTILITY_KIND_JOB.knowledge_weaver_judge,
  knowledge_weaver_anchor_link: UTILITY_KIND_JOB.knowledge_weaver_anchor_link,
  reference_ingest: UTILITY_KIND_JOB.reference_ingest_outline,
  ai_complete: UTILITY_KIND_JOB.note_continuation,
  agent_memory_summary: UTILITY_KIND_JOB.agent_memory_summary,
  memory_learning: UTILITY_KIND_JOB.memory_learn_mail_tone,
  memory_capture: UTILITY_KIND_JOB.memory_capture,
  'look_ahead.extract': UTILITY_KIND_JOB.look_ahead_extract,
  'meeting_agent.reply': UTILITY_KIND_JOB.meeting_reply,
  'live_agent.condense': UTILITY_KIND_JOB.meeting_condense,
  draft_review: UTILITY_KIND_JOB.draft_review,
  coding_precheck: UTILITY_KIND_JOB.coding_precheck,
  code_review: UTILITY_KIND_JOB.code_review,
  lead_intake: UTILITY_KIND_JOB.lead_intake,
  mail_sort: UTILITY_KIND_JOB.mail_sort,
  mail_steps: UTILITY_KIND_JOB.mail_steps,
  mail_summary: UTILITY_KIND_JOB.mail_summary,
  lead_reply: UTILITY_KIND_JOB.lead_reply,
  form_questions: UTILITY_KIND_JOB.form_questions,
  site_chat_reply: UTILITY_KIND_JOB.site_chat_reply,
  seo_fix_words: UTILITY_KIND_JOB.seo_fix_words,
  seo_questions: UTILITY_KIND_JOB.seo_questions,
  // A team call's notes (src/lib/team-calls/notes-store.ts): notes from a recording.
  team_call_notes: 'recording_notes',
  // Fixed services, no job: transcription.
  live_transcription: null,
  transcription: null,
  // A marker row, not a model call (model-escalation-budget.ts: the Strong run bills its own tokens).
  'model.escalation': null,
}

/**
 * Features whose job the feature alone cannot say (see FEATURE_JOB). A row
 * under one of them with no job of its own is history the Models page cannot
 * split by job: it shows it as one line of its own (cost.ts `unsplit`).
 */
export const AMBIGUOUS_FEATURES: ReadonlySet<string> = new Set(['ai_chat', 'work_run'])

/** What a usage row can say about why its call ran. Every field is optional. */
export interface UsageJobHints {
  feature: string
  /** The utility kind of a one-shot call (UTILITY_KIND_JOB). */
  utilityKind?: UtilityKind | null
  /** A main-chat turn's kind (model-route.ts TurnKind). */
  turnKind?: 'person' | 'server' | 'relay' | 'device' | 'channel' | null
  /** Why a home-thread turn ran (home-turn.ts HOME_TURN_REASONS). */
  homeTurnReason?: HomeTurnReason | null
  /** A server-started helper's kind (start-helper.ts ServerHelperKind). */
  serverHelperKind?: ServerHelperKind | null
  /** The call ran on the person's own ChatGPT plan (a free account). */
  onChatGptPlan?: boolean
}

/**
 * The job of a usage row, from what its call site says. The most specific
 * hint wins: a home turn's reason, a server helper's kind, a chat turn's kind,
 * a utility kind; then the feature. Null when the work is no job (embeddings,
 * transcription, quick decisions) or the feature is unknown. Pure.
 */
export function jobKeyForUsage(hints: UsageJobHints): JobKey | null {
  if (hints.homeTurnReason && hints.homeTurnReason in HOME_TURN_REASON_JOB) return HOME_TURN_REASON_JOB[hints.homeTurnReason]
  if (hints.serverHelperKind && hints.serverHelperKind in SERVER_HELPER_JOB) return SERVER_HELPER_JOB[hints.serverHelperKind]
  if (hints.turnKind) return mainChatTurnJob(hints.turnKind)
  if (hints.utilityKind && hints.utilityKind in UTILITY_KIND_JOB) return UTILITY_KIND_JOB[hints.utilityKind]
  const feature = typeof hints.feature === 'string' ? hints.feature.trim() : ''
  if (!feature) return null
  if (Object.prototype.hasOwnProperty.call(FEATURE_JOB, feature)) return FEATURE_JOB[feature]
  // Search index: every embedding feature (embed_single, embed_batch, embed_attachment_*).
  if (feature.startsWith('embed')) return null
  // Quick decisions (`decision.<kind>`): a fixed service on our plans; on a
  // free account's own ChatGPT plan they run as the plan's research job.
  if (feature.startsWith('decision.')) return hints.onChatGptPlan ? UTILITY_KIND_JOB.plan_decision : null
  return null
}

/** The job of a usage row as stored: its own job_key when it holds a known one, else derived from its feature. */
export function jobKeyOfUsageRow(row: { job_key?: string | null; feature?: string | null; provider?: string | null }): JobKey | null {
  if (isJobKey(row.job_key)) return row.job_key
  return jobKeyForUsage({ feature: row.feature ?? '', onChatGptPlan: row.provider === CHATGPT_PLAN_PROVIDER })
}

/**
 * The job of an agent_run row: its job_key (migration 730) when set, else
 * from what the run is: a coding run is a cloud coding run; a server-started
 * helper by its kind; a loop's run is the skills job; every other workspace
 * run (a helper the agent started, a person's Start) a background helper.
 */
export function agentRunJobKey(run: { job_key?: string | null; kind?: string | null; origin?: string | null; server_helper?: string | null }): JobKey {
  if (isJobKey(run.job_key)) return run.job_key
  if (run.kind === 'coding') return 'cloud_coding'
  if (run.server_helper && run.server_helper in SERVER_HELPER_JOB) return SERVER_HELPER_JOB[run.server_helper as ServerHelperKind]
  if (run.origin === 'loop') return 'skills'
  return 'helpers'
}

/** A run's place on our models: a coding run works in a cloud sandbox, every other run on the server. */
export function agentRunPlace(run: { kind?: string | null }): JobPlace {
  return run.kind === 'coding' ? 'sandbox' : 'server'
}

/**
 * The engine of a job on one of the person's computers (local_agent_session):
 * its coding agent (`worker`, migration 658: the Mac app's registry ids
 * 'claude-code', 'codex' and 'copilot'), else a local model when the Mac ran one
 * (`local_model`, migration 418), else Native Intelligence's own agent on our
 * models. An unknown worker id is null (not guessed).
 */
export function localAgentEngine(row: { worker?: string | null; local_model?: boolean | null }): JobEngine | null {
  const worker = typeof row.worker === 'string' ? row.worker.trim() : ''
  if (worker) {
    if (worker === 'claude_code') return 'claude_code'
    return ownAgentEngineOfWorker(worker)
  }
  return row.local_model === true ? 'local' : 'ours'
}

/** Who pays for an engine that is not ours: the person's own agent, model or plan. Null for ours (the Gateway says). */
export function payerForEngine(engine: JobEngine | null): JobPayer | null {
  if (engine === 'chatgpt_plan') return 'chatgpt_plan'
  if (isOwnAgentEngine(engine)) return 'own_agent'
  if (engine === 'local') return 'local'
  return null
}

// ── What a row records ──────────────────────────────────────────────────────

export const JOB_PLACES: readonly JobPlace[] = ['server', 'sandbox', 'device']
export const JOB_PAYERS: readonly JobPayer[] = ['credits', 'own_key', 'chatgpt_plan', 'own_agent', 'local']

/** What a caller may say about its row. Absent fields are derived (usageLedgerMetadata). */
export interface UsageLedger {
  jobKey?: JobKey | null
  engine?: JobEngine | null
  place?: JobPlace | null
  deviceId?: string | null
  payer?: JobPayer | null
  fellBackFrom?: JobEngine | null
  /** Hints for the job when `jobKey` is absent (the feature is always known). */
  hints?: Omit<UsageJobHints, 'feature'>
}

/** The metadata keys the ledger writes (migration 730's trigger reads the same names). */
export const LEDGER_METADATA_KEYS = ['job_key', 'engine', 'place', 'device_id', 'payer', 'fell_back_from'] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Whether a job runs only on our models on the server (or the person's
 * ChatGPT plan, which its provider names): then a row of it that is not on
 * the plan ran on our models, on the server. Pure.
 */
function runsOnlyOnOurServer(jobKey: JobKey): boolean {
  const job = jobDefinition(jobKey)
  return job.place === 'server' && job.engines.every((e) => e === 'ours' || e === 'chatgpt_plan')
}

/**
 * The six ledger values for one usage row, as metadata keys: ONLY the ones
 * that are known. A value the caller gives is taken; otherwise:
 *   - job_key: jobKeyForUsage(feature + hints); none for an ambiguous feature
 *     with no hint;
 *   - engine: 'chatgpt_plan' for a call logged under the plan's provider;
 *     'ours' where the row's job runs only on our models on the server;
 *     else unset (a job that can run in a sandbox, on a computer or on the
 *     person's own agent says so itself, or says nothing);
 *   - place: 'server' on the same terms; else unset;
 *   - payer: the plan pays a plan call; on our models only the Gateway's
 *     answer says (own_key or credits), so it stays unset unless given.
 * A value outside the lists is dropped. Pure; never throws.
 */
export function usageLedgerMetadata(input: { provider: string; feature: string; ledger?: UsageLedger | null }): Record<string, string> {
  const ledger: UsageLedger = { ...(input.ledger ?? {}) }
  const onPlan = input.provider === CHATGPT_PLAN_PROVIDER
  // A call answered by the model on the person's computer (phase 4): its
  // engine, place and payer are the computer's, whatever the ledger left out.
  if (input.provider === LOCAL_MODEL_PROVIDER) {
    ledger.engine ??= 'local'
    ledger.place ??= 'device'
    ledger.payer ??= 'local'
  }
  const jobKey = isJobKey(ledger.jobKey) ? ledger.jobKey : jobKeyForUsage({ ...(ledger.hints ?? {}), feature: input.feature, onChatGptPlan: onPlan })
  const ourServer = jobKey !== null && runsOnlyOnOurServer(jobKey)
  const engine: JobEngine | null = isJobEngine(ledger.engine) ? ledger.engine : onPlan ? 'chatgpt_plan' : ourServer ? 'ours' : null
  const place: JobPlace | null = ledger.place && JOB_PLACES.includes(ledger.place) ? ledger.place : onPlan || ourServer ? 'server' : null
  const payer: JobPayer | null = ledger.payer && JOB_PAYERS.includes(ledger.payer) ? ledger.payer : onPlan ? 'chatgpt_plan' : payerForEngine(engine)
  const out: Record<string, string> = {}
  if (jobKey) out.job_key = jobKey
  if (engine) out.engine = engine
  if (place) out.place = place
  if (typeof ledger.deviceId === 'string' && UUID.test(ledger.deviceId)) out.device_id = ledger.deviceId
  if (payer) out.payer = payer
  if (ledger.fellBackFrom && (JOB_ENGINES as readonly string[]).includes(ledger.fellBackFrom)) out.fell_back_from = ledger.fellBackFrom
  return out
}

// ── Who paid, from the Gateway's answer ─────────────────────────────────────

/**
 * How a turn's token-spending model steps were billed by the Gateway, as eve
 * reports each step's cost (eve 0.79.1 harness/step-hooks.js: a step's
 * `usage.costUsd` is the Gateway's `providerMetadata.gateway.cost`, the
 * amount billed to the Gateway's credits; the Gateway does not bill a call
 * made on our own provider key, so that step's cost is 0).
 */
export interface GatewayStepBilling {
  /** Steps whose billed cost was above 0: billed to the Gateway's credits. */
  billed: number
  /** Steps whose billed cost was exactly 0: run on our own provider key. */
  zero: number
  /** Steps that spent tokens with no cost in their answer: unknown. */
  unreported: number
}

/**
 * Who paid for a turn of our models, from its steps' billing, or null when
 * the answer does not say:
 *   - every step billed 0 → 'own_key';
 *   - any step billed above 0 → 'credits' (at least part of the turn was
 *     billed to the Gateway's credits; with some steps at 0 too, part of it
 *     ran on our key and part did not, the Nov 20 signature);
 *   - a step with no cost → null; a turn that ran a web search → null (the
 *     search is billed on the step whatever key the tokens ran on);
 *   - no token-spending step → null.
 * Pure.
 */
export function payerFromStepBilling(billing: GatewayStepBilling | null | undefined, opts?: { webSearch?: boolean }): JobPayer | null {
  if (!billing) return null
  const steps = billing.billed + billing.zero + billing.unreported
  if (steps <= 0 || billing.unreported > 0) return null
  if (billing.billed === 0) return 'own_key'
  if (opts?.webSearch) return null
  return 'credits'
}

/**
 * Who paid for one Gateway call, from its routing trace
 * (`providerMetadata.gateway.routing.modelAttempts[].providerAttempts[]`, the
 * shape auth.ts detectGatewayCredentialFallback reads, recorded from a live
 * probe): the credential of the attempt that succeeded, 'byok' → 'own_key',
 * 'system' → 'credits'. Null with no trace or no succeeded attempt. Pure;
 * never throws.
 */
export function gatewayPayerFromRouting(gateway: unknown): JobPayer | null {
  try {
    const modelAttempts = (gateway as { routing?: { modelAttempts?: unknown } } | null | undefined)?.routing?.modelAttempts
    if (!Array.isArray(modelAttempts)) return null
    let payer: JobPayer | null = null
    for (const attempt of modelAttempts) {
      const providerAttempts = (attempt as { providerAttempts?: unknown } | null)?.providerAttempts
      if (!Array.isArray(providerAttempts)) continue
      for (const p of providerAttempts as Array<{ credentialType?: unknown; success?: unknown } | null>) {
        if (p?.success !== true) continue
        if (p.credentialType === 'byok') payer = 'own_key'
        else if (p.credentialType === 'system') payer = 'credits'
      }
    }
    return payer
  } catch {
    return null
  }
}

/** The vendor of a Gateway slug ('anthropic/claude-haiku-5.5' → 'anthropic'), or null. */
export function gatewayVendorOf(slug: string | null | undefined): string | null {
  if (typeof slug !== 'string') return null
  const s = slug.startsWith('gateway/') ? slug.slice('gateway/'.length) : slug
  const i = s.indexOf('/')
  return i > 0 ? s.slice(0, i).toLowerCase() : null
}

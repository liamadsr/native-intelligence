/**
 * The usage ledger's pure pieces (src/lib/ai/jobs/usage.ts): the job of a
 * usage row, the six values a row records, and who paid.
 */
import { describe, expect, it } from 'vitest'
import { UTILITY_KIND_SPECS } from '@/lib/eve/utility/spec'
import { HOME_TURN_REASONS } from '@/lib/chat/home-turn'
import { JOB_ENGINES, UTILITY_KIND_JOB, isJobKey, type JobKey } from '../catalog'
import {
  FEATURE_JOB,
  JOB_PAYERS,
  JOB_PLACES,
  agentRunJobKey,
  agentRunPlace,
  gatewayPayerFromRouting,
  gatewayVendorOf,
  jobKeyForUsage,
  jobKeyOfUsageRow,
  localAgentEngine,
  payerForEngine,
  payerFromStepBilling,
  usageLedgerMetadata,
} from '../usage'

describe('jobKeyForUsage', () => {
  it('maps every utility kind’s feature to that kind’s job (one rule for writers and readers)', () => {
    for (const [kind, spec] of Object.entries(UTILITY_KIND_SPECS)) {
      if (kind === 'plan_decision') continue // a quick decision: no job off the ChatGPT plan (below)
      expect([kind, jobKeyForUsage({ feature: spec.feature })]).toEqual([kind, UTILITY_KIND_JOB[kind as keyof typeof UTILITY_KIND_JOB]])
    }
  })

  it('maps every feature a usage writer logs under, each to a job or deliberately to none', () => {
    const expected: Record<string, JobKey | null> = {
      // Ambiguous by the feature alone (AMBIGUOUS_FEATURES): the turn's or run's own facts say.
      ai_chat: null,
      work_run: null,
      flow_run_skill: 'skills',
      live_agent: 'meetings',
      device_ask: 'quick_asks',
      local_agent: 'computer_coding',
      'meeting_agent.reply': 'meetings',
      team_call_notes: 'recording_notes',
      generate_title: 'recording_notes',
      'eval.judge': 'evals',
      'web_research.plan': 'plan_research',
      draft_review: 'draft_review',
      code_review: 'code_review',
      coding_precheck: 'coding_precheck',
      reference_ingest: 'document_reading',
      // Fixed services and markers: no job.
      transcription: null,
      live_transcription: null,
      embed_single: null,
      embed_batch: null,
      embed_attachment_image: null,
      embed_attachment_query: null,
      'decision.email.reply_required': null,
      'decision.browser.next_action': null,
      'model.escalation': null,
    }
    for (const [feature, job] of Object.entries(expected)) {
      expect([feature, jobKeyForUsage({ feature })]).toEqual([feature, job])
    }
    for (const [feature, job] of Object.entries(FEATURE_JOB)) {
      expect([feature, job === null || isJobKey(job)]).toEqual([feature, true])
    }
  })

  it('a quick decision on the person’s own ChatGPT plan is the plan’s research job', () => {
    expect(jobKeyForUsage({ feature: 'decision.plan', onChatGptPlan: true })).toBe(UTILITY_KIND_JOB.plan_decision)
    expect(jobKeyForUsage({ feature: 'decision.plan' })).toBeNull()
  })

  it('the most specific hint wins: home-turn reason, server helper, turn kind, utility kind, then the feature', () => {
    expect(jobKeyForUsage({ feature: 'ai_chat', homeTurnReason: 'digest' })).toBe('main_scheduled')
    expect(jobKeyForUsage({ feature: 'ai_chat', homeTurnReason: 'call' })).toBe('phone_calls')
    expect(jobKeyForUsage({ feature: 'work_run', serverHelperKind: 'meeting_prep' })).not.toBe('helpers')
    expect(jobKeyForUsage({ feature: 'ai_chat', turnKind: 'device' })).toBe('quick_asks')
    expect(jobKeyForUsage({ feature: 'ai_chat', turnKind: 'relay' })).toBe('main_scheduled')
    expect(jobKeyForUsage({ feature: 'anything', utilityKind: 'code_review' })).toBe('code_review')
    for (const reason of HOME_TURN_REASONS) expect(isJobKey(jobKeyForUsage({ feature: 'ai_chat', homeTurnReason: reason }))).toBe(true)
  })

  it('an unknown or empty feature is no job, never a guess', () => {
    expect(jobKeyForUsage({ feature: 'something_new' })).toBeNull()
    expect(jobKeyForUsage({ feature: '' })).toBeNull()
    expect(jobKeyForUsage({ feature: undefined as unknown as string })).toBeNull()
  })

  it('a stored row: its own job_key when known, else from its feature', () => {
    expect(jobKeyOfUsageRow({ job_key: 'skills', feature: 'ai_chat' })).toBe('skills')
    expect(jobKeyOfUsageRow({ job_key: 'not_a_job', feature: 'flow_run_skill' })).toBe('skills')
    // An ambiguous feature with no job of its own: no job, never a guess.
    expect(jobKeyOfUsageRow({ job_key: null, feature: 'ai_chat' })).toBeNull()
    expect(jobKeyOfUsageRow({ job_key: null, feature: 'work_run' })).toBeNull()
    expect(jobKeyOfUsageRow({ job_key: null, feature: 'embed_batch' })).toBeNull()
  })
})

describe('agent runs and computer jobs', () => {
  it('an agent run’s job: its job_key, else coding, server helper, loop, helpers', () => {
    expect(agentRunJobKey({ job_key: 'briefings', kind: 'workspace' })).toBe('briefings')
    expect(agentRunJobKey({ kind: 'coding' })).toBe('cloud_coding')
    expect(agentRunJobKey({ kind: 'workspace', server_helper: 'dreamer' })).toBe('dreamer')
    expect(agentRunJobKey({ kind: 'workspace', origin: 'loop' })).toBe('skills')
    expect(agentRunJobKey({ kind: 'workspace', origin: 'chat' })).toBe('helpers')
    expect(agentRunPlace({ kind: 'coding' })).toBe('sandbox')
    expect(agentRunPlace({ kind: 'workspace' })).toBe('server')
  })

  it('a computer job’s engine and payer', () => {
    expect(localAgentEngine({ worker: 'claude-code' })).toBe('claude_code')
    expect(localAgentEngine({ worker: 'codex' })).toBe('codex')
    expect(localAgentEngine({ worker: 'copilot' })).toBe('copilot')
    expect(payerForEngine('copilot')).toBe('own_agent')
    expect(localAgentEngine({ worker: 'someone-else' })).toBeNull()
    expect(localAgentEngine({ local_model: true })).toBe('local')
    expect(localAgentEngine({})).toBe('ours')
    expect(payerForEngine('claude_code')).toBe('own_agent')
    expect(payerForEngine('local')).toBe('local')
    expect(payerForEngine('chatgpt_plan')).toBe('chatgpt_plan')
    expect(payerForEngine('ours')).toBeNull()
  })
})

describe('usageLedgerMetadata', () => {
  it('derives only what is known: the job from the feature; our engine and the server only for a job that runs nowhere else', () => {
    // Draft review runs only on our models on the server.
    expect(usageLedgerMetadata({ provider: 'claude', feature: 'draft_review' })).toEqual({ job_key: 'draft_review', engine: 'ours', place: 'server' })
    // Recording notes may run on a computer later: the engine and place are not stamped by guess.
    expect(usageLedgerMetadata({ provider: 'claude', feature: 'generate_title' })).toEqual({ job_key: 'recording_notes' })
    // An unknown feature: nothing at all.
    expect(usageLedgerMetadata({ provider: 'claude', feature: 'something_new' })).toEqual({})
  })

  it('a call on the ChatGPT plan: the plan’s engine and payer, on the server', () => {
    expect(usageLedgerMetadata({ provider: 'chatgpt-plan', feature: 'ai_chat', ledger: { jobKey: 'main_messages' } })).toEqual({ job_key: 'main_messages', engine: 'chatgpt_plan', place: 'server', payer: 'chatgpt_plan' })
    expect(usageLedgerMetadata({ provider: 'chatgpt-plan', feature: 'ai_chat' })).toEqual({ engine: 'chatgpt_plan', place: 'server', payer: 'chatgpt_plan' })
  })

  it('keeps what the caller said, and drops a value outside the lists', () => {
    const device = '00000000-0000-4000-8000-000000000001'
    expect(
      usageLedgerMetadata({ provider: 'claude', feature: 'local_agent', ledger: { jobKey: 'computer_coding', place: 'device', deviceId: device, payer: 'own_key', fellBackFrom: 'local' } }),
    ).toEqual({ job_key: 'computer_coding', place: 'device', device_id: device, payer: 'own_key', fell_back_from: 'local' })
    const bad = usageLedgerMetadata({
      provider: 'claude',
      feature: 'ai_chat',
      ledger: { jobKey: 'nope' as JobKey, engine: 'rocket' as never, place: 'moon' as never, deviceId: 'not-a-uuid', payer: 'friend' as never, fellBackFrom: 'x' as never },
    })
    expect(bad).toEqual({})
  })

  it('uses the hints when no job key is given', () => {
    expect(usageLedgerMetadata({ provider: 'claude', feature: 'ai_chat', ledger: { hints: { homeTurnReason: 'event' } } }).job_key).toBe('main_scheduled')
  })

  it('a row of no job carries no job_key', () => {
    expect(usageLedgerMetadata({ provider: 'openai', feature: 'embed_batch' })).toEqual({})
  })

  it('its lists are the catalog’s and the migration’s', () => {
    expect([...JOB_PLACES]).toEqual(['server', 'sandbox', 'device'])
    expect([...JOB_PAYERS]).toEqual(['credits', 'own_key', 'chatgpt_plan', 'own_agent', 'local'])
    expect(JOB_ENGINES).toContain('ours')
  })
})

describe('who paid', () => {
  it('from a turn’s step billing', () => {
    expect(payerFromStepBilling({ billed: 0, zero: 3, unreported: 0 })).toBe('own_key')
    expect(payerFromStepBilling({ billed: 2, zero: 0, unreported: 0 })).toBe('credits')
    // Part of the turn on our key, part billed: the Gateway's credits paid for some of it.
    expect(payerFromStepBilling({ billed: 1, zero: 2, unreported: 0 })).toBe('credits')
    // A web search is billed on its step whatever key the tokens used.
    expect(payerFromStepBilling({ billed: 1, zero: 0, unreported: 0 }, { webSearch: true })).toBeNull()
    expect(payerFromStepBilling({ billed: 0, zero: 1, unreported: 0 }, { webSearch: true })).toBe('own_key')
    expect(payerFromStepBilling({ billed: 1, zero: 0, unreported: 1 })).toBeNull()
    expect(payerFromStepBilling({ billed: 0, zero: 0, unreported: 0 })).toBeNull()
    expect(payerFromStepBilling(undefined)).toBeNull()
  })

  it('from a Gateway routing trace (the succeeded attempt’s credential)', () => {
    const trace = (attempts: Array<{ credentialType: string; success: boolean }>) => ({
      routing: { modelAttempts: [{ providerAttempts: attempts.map((a) => ({ provider: 'anthropic', ...a })) }] },
    })
    expect(gatewayPayerFromRouting(trace([{ credentialType: 'byok', success: true }]))).toBe('own_key')
    expect(gatewayPayerFromRouting(trace([{ credentialType: 'byok', success: false }, { credentialType: 'system', success: true }]))).toBe('credits')
    expect(gatewayPayerFromRouting(trace([{ credentialType: 'byok', success: false }]))).toBeNull()
    expect(gatewayPayerFromRouting({ generationId: 'gen_1' })).toBeNull()
    expect(gatewayPayerFromRouting(undefined)).toBeNull()
    expect(gatewayPayerFromRouting({ routing: { modelAttempts: 'garbage' } })).toBeNull()
  })

  it('a model slug’s vendor', () => {
    expect(gatewayVendorOf('anthropic/claude-haiku-4.5')).toBe('anthropic')
    expect(gatewayVendorOf('gateway/openai/gpt-5')).toBe('openai')
    expect(gatewayVendorOf('claude-haiku')).toBeNull()
    expect(gatewayVendorOf(null)).toBeNull()
  })
})

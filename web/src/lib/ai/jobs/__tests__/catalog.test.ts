/**
 * The job catalog's invariants (docs/plans/models-and-jobs.md §1): keys are
 * unique, every default is one of its own models, every surface and utility
 * kind names a job, and every default is the model that job runs on today,
 * read from the constant the job's own code uses.
 */
import { describe, expect, it } from 'vitest'
import { AGENT_MODEL_IDS } from '@/lib/ai/agent-model'
import { SURFACE_MODELS, surfaceModel, type ModelSurface } from '@/lib/ai/model-defaults'
import { tierLevel, tierModel } from '@/lib/ai/model-route'
import { ALLOWED_MODELS, DEFAULT_MODEL, MAIN_MODEL, STRONG_MODEL, helperModelEntry } from '@/lib/ai/models'
import { pickCodeReviewerModel, pickReviewerModel, planReviewerModel } from '@/lib/ai/reviewer-model'
import { HOME_TURN_REASONS } from '@/lib/chat/home-turn'
import { DREAMER_HELPER_MODEL } from '@/lib/chat/start-helper'
import { CHATGPT_PLAN_NO_CODING_REASON, PLAN_HELPER_MODEL, PLAN_MAIN_MODEL, PLAN_MODELS } from '@/lib/chatgpt/plan-models'
import { DEFAULT_JUDGE_MODEL_ID } from '@/lib/evals/types'
import { UTILITY_KINDS } from '@/lib/eve/utility-run-token'
import { UTILITY_KIND_SPECS, utilityPlanModel } from '@/lib/eve/utility/spec'
import {
  ENABLED_ENGINES,
  PLAN_ENGINE_JOBS,
  LOCAL_ENGINE_JOBS,
  CONVERSATION_ENGINE_JOBS_WIRED,
  engineSelectableFor,
  OWN_AGENT_ENGINE_JOBS,
  FIXED_SERVICES,
  HOME_TURN_REASON_JOB,
  JOB_CATALOG,
  JOB_ENGINES,
  JOB_GROUPS,
  JOB_KEYS,
  SERVER_HELPER_JOB,
  SURFACE_JOB,
  UTILITY_KIND_JOB,
  defaultJobRule,
  isJobConfigurable,
  isJobKey,
  isPremiumModel,
  jobDefinition,
  jobModelEfforts,
  jobModelLabel,
  jobPlanModel,
  mainChatTurnJob,
  selectableEngines,
} from '../catalog'

describe('the catalog: shape', () => {
  it('has unique keys, one entry per key, in JOB_KEYS order', () => {
    expect(new Set(JOB_KEYS).size).toBe(JOB_KEYS.length)
    expect(JOB_CATALOG.map((j) => j.key)).toEqual([...JOB_KEYS])
    expect(new Set(JOB_CATALOG.map((j) => j.label)).size).toBe(JOB_CATALOG.length)
    for (const key of JOB_KEYS) expect(isJobKey(key)).toBe(true)
    expect(isJobKey('nope')).toBe(false)
    expect(new Set(FIXED_SERVICES.map((s) => s.key)).size).toBe(FIXED_SERVICES.length)
    for (const s of FIXED_SERVICES) expect(isJobKey(s.key), s.key).toBe(false)
  })

  it('every default is one of its own models, on one of its own engines, at one of its efforts', () => {
    for (const job of JOB_CATALOG) {
      expect(job.models, job.key).toContain(job.default.model)
      expect(job.engines, job.key).toContain(job.default.engine)
      if (job.default.effort) expect(job.efforts, job.key).toContain(job.default.effort)
      expect(new Set(job.models).size, job.key).toBe(job.models.length)
      expect(JOB_GROUPS).toContain(job.group)
      for (const e of job.engines) expect(JOB_ENGINES).toContain(e)
      expect(job.description.length, job.key).toBeGreaterThan(10)
    }
  })

  it('every model is one of ours (CHAT_MODELS), or a ChatGPT plan model on a plan-only job', () => {
    for (const job of JOB_CATALOG) {
      for (const m of job.models) {
        if (job.default.engine === 'chatgpt_plan') expect(PLAN_MODELS.has(m), `${job.key} ${m}`).toBe(true)
        else expect(ALLOWED_MODELS.has(m), `${job.key} ${m}`).toBe(true)
      }
    }
  })

  it('a workspace job and a locked row say why; a person may set only the rest: our models, and the ChatGPT plan only where it is wired (phase 2)', () => {
    expect(ENABLED_ENGINES).toEqual(['ours', 'chatgpt_plan', 'local', 'claude_code', 'codex', 'copilot'])
    for (const job of JOB_CATALOG) {
      if (job.owner === 'workspace') expect(job.lockedReason, job.key).toBeTruthy()
      if (isJobConfigurable(job)) {
        const plan = PLAN_ENGINE_JOBS.has(job.key) && jobPlanModel(job) !== null
        const local = LOCAL_ENGINE_JOBS.has(job.key)
        const own = OWN_AGENT_ENGINE_JOBS.has(job.key) && job.engines.includes('claude_code')
        const codex = OWN_AGENT_ENGINE_JOBS.has(job.key) && job.engines.includes('codex')
        const copilot = OWN_AGENT_ENGINE_JOBS.has(job.key) && job.engines.includes('copilot')
        expect(selectableEngines(job), job.key).toEqual(['ours', ...(plan ? ['chatgpt_plan'] : []), ...(local ? ['local'] : []), ...(own ? ['claude_code'] : []), ...(codex ? ['codex'] : []), ...(copilot ? ['copilot'] : [])])
      } else expect(selectableEngines(job), job.key).toEqual([])
    }
    // Phase 4, and the conversation jobs since: a computer's model runs the background server jobs, the main agent's two
    // jobs and meetings; never quick asks, skills, coding or the reviewers.
    expect([...LOCAL_ENGINE_JOBS].sort()).toEqual(['briefings', 'drafts', 'dreamer', 'helpers', 'main_messages', 'main_scheduled', 'meetings', 'memory', 'recording_notes'])
    // Phase 5, and every job that can since (the owner's word, 2026-12-28): the person's own Claude Code, Codex or
    // GitHub Copilot runs the same jobs a computer's model does.
    expect([...OWN_AGENT_ENGINE_JOBS].sort()).toEqual([...LOCAL_ENGINE_JOBS].sort())
    for (const key of OWN_AGENT_ENGINE_JOBS) {
      expect(selectableEngines(jobDefinition(key)), key).toContain('claude_code')
      expect(selectableEngines(jobDefinition(key)), key).toContain('codex')
      expect(selectableEngines(jobDefinition(key)), key).toContain('copilot')
    }
    for (const key of ['skills', 'quick_asks', 'cloud_coding', 'draft_review', 'knowledge'] as const) {
      expect(selectableEngines(jobDefinition(key)), key).not.toContain('claude_code')
      expect(selectableEngines(jobDefinition(key)), key).not.toContain('codex')
      expect(selectableEngines(jobDefinition(key)), key).not.toContain('copilot')
    }
    for (const key of ['main_messages', 'main_scheduled', 'meetings'] as const) expect(selectableEngines(jobDefinition(key)), key).toContain('local')
    for (const key of ['quick_asks', 'skills', 'cloud_coding', 'computer_coding', 'code_review'] as const) {
      expect(selectableEngines(jobDefinition(key)), key).not.toContain('local')
    }
    // Coding never runs on the plan, and the main agent's turns aren't wired to it yet.
    for (const key of ['cloud_coding', 'computer_coding', 'code_review', 'main_messages'] as const) {
      expect(selectableEngines(jobDefinition(key)), key).not.toContain('chatgpt_plan')
    }
    expect(jobDefinition('knowledge').owner).toBe('workspace')
    expect(jobDefinition('document_reading').owner).toBe('workspace')
  })

  it('the conversation jobs take a computer only while CONVERSATION_ENGINE_JOBS_WIRED says their runtime is there', () => {
    expect(CONVERSATION_ENGINE_JOBS_WIRED).toEqual({ local: ['main_messages', 'main_scheduled', 'meetings'], claude_code: ['main_messages', 'main_scheduled', 'meetings'], codex: ['main_messages', 'main_scheduled', 'meetings'], copilot: ['main_messages', 'main_scheduled', 'meetings'] })
    const wired = CONVERSATION_ENGINE_JOBS_WIRED as unknown as { local: string[]; claude_code: string[] }
    const saved = { local: [...wired.local], claude_code: [...wired.claude_code] }
    try {
      // One line takes a place off: the engine is no longer selectable for that job, and only that job.
      wired.local = ['main_messages', 'main_scheduled']
      wired.claude_code = ['main_messages']
      expect(engineSelectableFor(jobDefinition('meetings'), 'local')).toBe(false)
      expect(engineSelectableFor(jobDefinition('main_messages'), 'local')).toBe(true)
      expect(engineSelectableFor(jobDefinition('main_scheduled'), 'claude_code')).toBe(false)
      expect(engineSelectableFor(jobDefinition('main_messages'), 'claude_code')).toBe(true)
      // The background jobs never read it.
      expect(engineSelectableFor(jobDefinition('dreamer'), 'claude_code')).toBe(true)
      expect(engineSelectableFor(jobDefinition('drafts'), 'local')).toBe(true)
    } finally {
      wired.local = saved.local
      wired.claude_code = saved.claude_code
    }
  })

  it('every job a free account runs on its plan names Sol or Luna; the cloud coding jobs say they don\'t run there', () => {
    for (const job of JOB_CATALOG) {
      const m = jobPlanModel(job)
      if (m) expect([PLAN_MAIN_MODEL, PLAN_HELPER_MODEL]).toContain(m)
      // A job runs on the plan, or says why not; never neither for a person's job that runs on our models.
      expect([job.key, Boolean(m && job.chatgptPlanUnavailable)]).toEqual([job.key, false])
    }
    for (const key of ['cloud_coding', 'code_review', 'coding_precheck'] as const) {
      expect(jobPlanModel(jobDefinition(key)), key).toBeNull()
      expect(jobDefinition(key).chatgptPlanUnavailable, key).toBe(CHATGPT_PLAN_NO_CODING_REASON)
    }
    // The Mac body on the plan runs Sol (agents/local-agent/lib/model.ts localAgentPlanStep).
    expect(jobPlanModel(jobDefinition('computer_coding'))).toBe(PLAN_MAIN_MODEL)
    // Drafts on the plan are Luna, so their reviewer is the plan's other model (reviewer-model.ts planReviewerModel).
    expect(jobPlanModel(jobDefinition('draft_review'))).toBe(planReviewerModel(PLAN_HELPER_MODEL))
    expect(jobPlanModel(jobDefinition('main_messages'))).toBe(PLAN_MAIN_MODEL)
  })

  it('a roster job offers each model only the efforts it has an entry at', () => {
    expect(jobModelEfforts(jobDefinition('helpers'), 'deepseek-v4-flash')).toEqual(['light', 'standard'])
    expect(jobModelEfforts(jobDefinition('helpers'), 'claude-haiku-5-5')).toEqual(['light'])
    expect(jobModelEfforts(jobDefinition('dreamer'), 'claude-opus-5-5')).toEqual(['standard'])
    // Skills run any level (chatModelPolicy): the job's own list.
    expect(jobModelEfforts(jobDefinition('skills'), 'claude-haiku-5-5')).toEqual(['light', 'standard'])
    expect(jobModelEfforts(jobDefinition('main_messages'), 'claude-opus-5-5')).toEqual([])
  })

  it('premium is either gate of today: the plan clamp\'s and the roster\'s strong tier', () => {
    for (const m of [STRONG_MODEL, 'claude-opus-5-5', 'gpt-5.6-terra', 'claude-sonnet-4-5-20250929']) expect(isPremiumModel(m), m).toBe(true)
    for (const m of [MAIN_MODEL, DEFAULT_MODEL, 'gpt-5.6-luna', 'deepseek-v4-pro']) expect(isPremiumModel(m), m).toBe(false)
  })

  it('names models for people', () => {
    expect(jobModelLabel(MAIN_MODEL)).toBe('Claude Haiku 5.5')
    expect(jobModelLabel(DEFAULT_MODEL)).toBe('DeepSeek V4 Flash')
    expect(jobModelLabel(PLAN_HELPER_MODEL)).toBe('GPT-6 Luna')
    expect(jobModelLabel('made-up-model')).toBe('made-up-model')
  })

  it('the rule for an unreachable engine follows urgency; coding on a computer keeps today\'s 6 hours', () => {
    expect(defaultJobRule(jobDefinition('main_messages'))).toEqual({ ifUnavailable: 'fallback', waitMinutes: null, waitThen: null })
    expect(defaultJobRule(jobDefinition('drafts'))).toEqual({ ifUnavailable: 'wait', waitMinutes: 15, waitThen: 'fallback' })
    expect(defaultJobRule(jobDefinition('dreamer'))).toEqual({ ifUnavailable: 'wait', waitMinutes: 240, waitThen: 'skip' })
    expect(defaultJobRule(jobDefinition('computer_coding'))).toEqual({ ifUnavailable: 'wait', waitMinutes: 360, waitThen: 'skip' })
  })
})

describe('the catalog: every default is today\'s model', () => {
  it('the main agent: your messages and scheduled turns are two jobs, both on MAIN_MODEL, offering today\'s picks', () => {
    for (const key of ['main_messages', 'main_scheduled'] as const) {
      const job = jobDefinition(key)
      expect(job.default).toEqual({ engine: 'ours', model: MAIN_MODEL })
      for (const id of AGENT_MODEL_IDS) expect(job.models).toContain(id)
    }
  })

  it('each surface maps to a job whose default is the surface\'s model', () => {
    expect(Object.keys(SURFACE_JOB).sort()).toEqual(Object.keys(SURFACE_MODELS).sort())
    for (const surface of Object.keys(SURFACE_MODELS) as ModelSurface[]) {
      expect(jobDefinition(SURFACE_JOB[surface]).default.model, surface).toBe(surfaceModel(surface))
    }
  })

  it('each utility kind maps to a job, and runs that job\'s default today', () => {
    expect(Object.keys(UTILITY_KIND_JOB).sort()).toEqual([...UTILITY_KINDS].sort())
    expect(Object.keys(UTILITY_KIND_SPECS).sort()).toEqual([...UTILITY_KINDS].sort())
    for (const kind of UTILITY_KINDS) {
      const job = jobDefinition(UTILITY_KIND_JOB[kind])
      const spec = UTILITY_KIND_SPECS[kind]
      if (job.autoRule === 'plan_only') {
        // Only ever dispatched on the plan, on its helper model.
        expect(job.default.model, kind).toBe(utilityPlanModel(kind))
      } else if (kind === 'draft_review') {
        // The caller picks another vendor than the writer; the drafting writer's reviewer.
        expect(job.default.model).toBe(pickReviewerModel(surfaceModel(spec.surface)))
      } else if (kind === 'code_review') {
        expect(job.default.model).toBe(pickCodeReviewerModel(SURFACE_MODELS.coding_runs))
      } else if (kind === 'eval_judge') {
        // Its surface is nominal (only on the plan); the judge outside the plan is DEFAULT_JUDGE_MODEL_ID.
        expect(job.default.model).toBe(DEFAULT_JUDGE_MODEL_ID)
      } else {
        expect(job.default.model, kind).toBe(surfaceModel(spec.surface))
      }
    }
  })

  it('on the ChatGPT plan, each utility kind\'s job runs the plan model the kind runs today', () => {
    for (const kind of UTILITY_KINDS) {
      const job = jobDefinition(UTILITY_KIND_JOB[kind])
      const planModel = jobPlanModel(job)
      // The judge on the plan runs the main model (judges.ts judgeOnPlan); a reviewer is the writer's
      // other plan model (planReviewerModel), checked above; coding never routes here.
      if (!planModel || kind === 'eval_judge' || kind === 'draft_review') continue
      expect(planModel, kind).toBe(utilityPlanModel(kind))
    }
    expect(jobPlanModel(jobDefinition('evals'))).toBe(PLAN_MAIN_MODEL)
  })

  it('the Dreamer runs its helper model (Think on Flash); helpers and skills run Think by default', () => {
    const dreamer = helperModelEntry(DREAMER_HELPER_MODEL)
    expect(jobDefinition('dreamer').default).toEqual({ engine: 'ours', model: dreamer.model, effort: dreamer.level })
    expect(jobDefinition('helpers').default).toEqual({ engine: 'ours', model: tierModel('think'), effort: tierLevel('think') })
    expect(jobDefinition('helpers').default.model).toBe(SURFACE_MODELS.work_agent)
    expect(jobDefinition('skills').default).toEqual({ engine: 'ours', model: SURFACE_MODELS.skill_runs, effort: 'standard' })
  })

  it('quick asks and guests run the Fast tier; a phone call runs MAIN_MODEL; coding runs the coding surface', () => {
    expect(jobDefinition('quick_asks').default.model).toBe(tierModel('fast'))
    expect(jobDefinition('phone_calls').default.model).toBe(MAIN_MODEL)
    expect(jobDefinition('phone_calls').lockedReason).toBeTruthy()
    // The device ask and a guest's turn read no setting, so the row is locked (a picker would do nothing).
    expect(jobDefinition('quick_asks').lockedReason).toBe('Fixed on a fast model, so the answer comes back quickly.')
    expect(isJobConfigurable(jobDefinition('quick_asks'))).toBe(false)
    expect(jobDefinition('cloud_coding').default.model).toBe(SURFACE_MODELS.coding_runs)
    expect(jobDefinition('computer_coding').default.model).toBe(SURFACE_MODELS.coding_runs)
  })

  it('the daily digest is a scheduled turn of the main agent; meeting prep and the look-ahead are briefings', () => {
    expect(Object.keys(HOME_TURN_REASON_JOB).sort()).toEqual([...HOME_TURN_REASONS].sort())
    expect(HOME_TURN_REASON_JOB.digest).toBe('main_scheduled')
    expect(HOME_TURN_REASON_JOB.check_in).toBe('main_scheduled')
    expect(HOME_TURN_REASON_JOB.dreamer).toBe('main_scheduled')
    expect(HOME_TURN_REASON_JOB.slack).toBe('main_messages')
    expect(UTILITY_KIND_JOB.look_ahead_extract).toBe('briefings')
    expect(SERVER_HELPER_JOB.meeting_prep).toBe('briefings')
    expect(SERVER_HELPER_JOB.dreamer).toBe('dreamer')
  })

  it('a main-chat turn names its job by its kind', () => {
    expect(mainChatTurnJob('person')).toBe('main_messages')
    expect(mainChatTurnJob('channel')).toBe('main_messages')
    expect(mainChatTurnJob('server')).toBe('main_scheduled')
    expect(mainChatTurnJob('relay')).toBe('main_scheduled')
    expect(mainChatTurnJob('device')).toBe('quick_asks')
  })
})

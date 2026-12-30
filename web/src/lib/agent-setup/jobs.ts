import { OWN_AGENT_ENGINE_JOBS, defaultJobRule, jobDefinition, type JobKey, type JobRule } from '@/lib/ai/jobs/catalog'

/** The jobs the person's yes sets, all at once. */
export const SETUP_JOBS: readonly JobKey[] = [...OWN_AGENT_ENGINE_JOBS]

/** What a job does while the Mac is away: it waits as long as it would anyway, then is skipped; a job wanted at once is skipped. Never our models. Pure. */
export function setupRule(key: JobKey): JobRule {
  const rule = defaultJobRule(jobDefinition(key))
  return rule.ifUnavailable === 'wait' ? { ...rule, waitThen: 'skip' } : { ifUnavailable: 'skip', waitMinutes: null, waitThen: null }
}

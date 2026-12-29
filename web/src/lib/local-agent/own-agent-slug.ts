/**
 * How a usage row and a result name work done by the person's own coding
 * agent: `<agent>/<model>`, e.g. `claude-code/opus`, or `claude-code/default`
 * when the setting names no model (the agent then picks its own, and tells us
 * nothing of which). Never a model our servers can call. Pure, and no
 * imports: the model catalog reads it, which the job catalog imports (the
 * list is held to the job catalog's OWN_AGENT_WORKER by a test).
 */

export const OWN_AGENT_SLUG_WORKERS = ['claude-code', 'codex', 'copilot'] as const
export type OwnAgentSlugWorker = (typeof OWN_AGENT_SLUG_WORKERS)[number]

export function ownAgentSlug(worker: string, model: string | null): string {
  return `${worker}/${model ?? 'default'}`
}

/** The coding agent a slug names, or null for any model of ours, a plan's or a computer's. */
export function ownAgentWorkerOfSlug(slug: string | null | undefined): OwnAgentSlugWorker | null {
  if (typeof slug !== 'string') return null
  return OWN_AGENT_SLUG_WORKERS.find((w) => slug.startsWith(`${w}/`) && slug.length > w.length + 1) ?? null
}

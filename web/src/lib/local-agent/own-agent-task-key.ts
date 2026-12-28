/**
 * The key of a background session that does one short piece of work on the
 * person's own coding agent (store.ts createOwnAgentTaskSession; migration
 * 741's own_agent_task row). Its own small module, no imports: the Mac body's
 * checks and the store read it without loading each other.
 */

export const OWN_AGENT_TASK_KEY_PREFIX = 'own-agent-task:'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** own-agent-task:<own_agent_task row>. Pure. */
export function ownAgentTaskKey(taskId: string): string {
  return `${OWN_AGENT_TASK_KEY_PREFIX}${taskId}`
}

/** The task a key names, or null for any other key. Pure. */
export function ownAgentTaskOfKey(key: string | null | undefined): string | null {
  if (typeof key !== 'string' || !key.startsWith(OWN_AGENT_TASK_KEY_PREFIX)) return null
  const id = key.slice(OWN_AGENT_TASK_KEY_PREFIX.length)
  return UUID.test(id) ? id : null
}

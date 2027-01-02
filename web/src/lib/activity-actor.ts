/**
 * How a server request names an agent for the activity log (migration 488,
 * entity_activity_actor): a service-role request has no auth.uid(), so the
 * log would credit what it changes to "the system". A client built with
 * these headers (the eve tool routes, the MCP connector) says the change is
 * an agent's, working for `userId`. The log reads them only on a request
 * whose JWT role is service_role (migration 489): a signed-in request is
 * always its own member and an anonymous one the system, whatever they send,
 * so only server code (which holds the service key) can use them.
 */
export function agentActivityHeaders(userId: string): Record<string, string> {
  return { 'x-activity-actor': 'agent', 'x-activity-user': userId }
}

/**
 * The same, for a change that is the person's own, made by the server for them
 * without their session (the iPhone widget's check-off, src/lib/widget): the
 * log credits `userId` as it would from the app. Read since migration 765; a
 * database without it credits the system. Only for what that person pressed
 * themselves, never for anything an agent or a job does.
 */
export function memberActivityHeaders(userId: string): Record<string, string> {
  return { 'x-activity-actor': 'member', 'x-activity-user': userId }
}

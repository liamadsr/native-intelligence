/**
 * Checking a to-do off, and back on: which state that is, and what follows
 * when a to-do's state changes. One path for the app and the website (PATCH
 * /api/account/actions/[id]) and the iPhone widget (src/lib/widget/todo-done.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createNotification } from '@/lib/notifications'
import { emitStatusChange } from '@/lib/flows/emit-status-change'
import { trackServerEvent } from '@/lib/posthog'

/** The state a to-do of this team takes when it is checked off (its first completed one), or taken back (its default one). Null: the team has none. */
export async function completionStateId(supabase: SupabaseClient, teamId: string, done: boolean): Promise<string | null> {
  const states = supabase.from('workflow_state').select('id').eq('team_id', teamId)
  const { data } = done
    ? await states.eq('category', 'completed').order('sort_order', { ascending: true }).limit(1).single()
    : await states.eq('is_default', true).single()
  return (data as { id: string } | null)?.id ?? null
}

export interface StatusChange {
  workspaceId: string
  /** Who changed it. */
  actor: { userId: string; memberId: string; name?: string | null; email?: string | null }
  action: { id: string; identifier: string; title: string; teamId?: string; assigneeIds: readonly string[] }
  fromStatusId: string | null
  to: { id: string; name: string; category: string }
}

/**
 * What follows a to-do's change of state, once it is saved: the product
 * event, a notification to everyone else it is assigned to, and the flows
 * (and the linked Asana, Jira and Linear tasks) that listen for it. Call it
 * only when the state really changed. Fire-and-forget.
 */
export function announceStatusChange({ workspaceId, actor, action, fromStatusId, to }: StatusChange): void {
  // Track completion specifically — the launch dashboard's "actions
  // completed" metric and the create→complete throughput ratio depend on
  // this. Fires only on the transition INTO completed, not on every save of an
  // already-done action.
  if (to.category === 'completed') {
    trackServerEvent('action_completed', { userId: actor.userId, workspaceId, email: actor.email ?? undefined }, { action_id: action.id })
  }
  if (to.category === 'completed' || to.category === 'started') {
    const actorName = actor.name || 'Someone'
    for (const recipientId of action.assigneeIds) {
      if (recipientId === actor.memberId) continue
      createNotification({
        workspaceId,
        recipientId,
        type: 'action_status_changed',
        title: to.category === 'completed' ? `${actorName} completed ${action.identifier}` : `${actorName} reopened ${action.identifier}`,
        body: action.title,
        actorId: actor.memberId,
        targetType: 'action',
        targetId: action.id,
        metadata: { action_identifier: action.identifier, new_status: to.name, new_category: to.category },
      })
    }
  }

  // Fire any Flows tied to this entity status transition via the shared emit
  // helper (GEN-112) — the single place every status writer funnels through.
  // The Inngest function filters by entity_type + workspace + team + from/to,
  // performs the HTTP call, and writes a flow_run row per attempt.
  emitStatusChange({
    entityType: 'action',
    entityId: action.id,
    workspaceId,
    teamId: action.teamId,
    fromStatusId,
    toStatusId: to.id,
    actorUserId: actor.userId,
  })
}

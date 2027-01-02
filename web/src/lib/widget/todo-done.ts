/**
 * Checking a to-do off on the widget, and back on. The same states and the
 * same that follows as in the app (src/lib/actions/completion.ts), on the
 * service client, so the fence is here: the to-do is in the key's workspace,
 * and is the person's own (they made it, or it is assigned to them). Any
 * other is "not found". Its history credits the person (memberActivityHeaders).
 *
 * Idempotent: one already as asked is left alone and nothing follows. Two
 * presses at once: the write names the state it read, so one of them wins and
 * only that one is announced.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { announceStatusChange, completionStateId } from '@/lib/actions/completion'
import { memberActivityHeaders } from '@/lib/activity-actor'
import { createStatelessClient } from '@/lib/supabase/stateless'
import type { WidgetCaller } from './key'

export type TodoDone = 'ok' | 'not_found' | 'no_state'

interface TodoRow {
  id: string
  identifier: string
  title: string
  status_id: string
  team_id: string
  workflow_state: { category: string } | null
  assignees: { member_id: string }[] | null
}

/** The service client a person's own press is written through. */
function writerFor(userId: string): SupabaseClient {
  return createStatelessClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { headers: memberActivityHeaders(userId) },
  })
}

export async function setTodoDone(svc: SupabaseClient, caller: WidgetCaller, todoId: string, done: boolean, writer = writerFor): Promise<TodoDone> {
  const own = `user_id.eq.${caller.userId},assignee_id.eq.${caller.memberId}`
  const { data, error } = await svc
    .from('actions')
    .select('id, identifier, title, status_id, team_id, workflow_state:workflow_state!status_id(category), assignees:action_assignee(member_id)')
    .eq('id', todoId)
    .eq('workspace_id', caller.workspaceId)
    .or(own)
    .maybeSingle()
  if (error) throw new Error(`to-do not read: ${error.message}`)
  const todo = data as unknown as TodoRow | null
  if (!todo) return 'not_found'
  if ((todo.workflow_state?.category === 'completed') === done) return 'ok'

  const stateId = await completionStateId(svc, todo.team_id, done)
  if (!stateId) return 'no_state'
  const saved = await writer(caller.userId)
    .from('actions')
    .update({ status_id: stateId })
    .eq('id', todo.id)
    .eq('workspace_id', caller.workspaceId)
    .eq('status_id', todo.status_id)
    .or(own)
    .select('id, workflow_state:workflow_state!status_id(name, category)')
    .maybeSingle()
  if (saved.error) throw new Error(`to-do not saved: ${saved.error.message}`)
  const now = saved.data as unknown as { workflow_state: { name: string; category: string } | null } | null
  // Changed by somebody else in between: theirs stands.
  if (!now) return 'ok'

  announceStatusChange({
    workspaceId: caller.workspaceId,
    actor: { userId: caller.userId, memberId: caller.memberId, name: caller.memberName },
    action: {
      id: todo.id,
      identifier: todo.identifier,
      title: todo.title,
      teamId: todo.team_id,
      assigneeIds: (todo.assignees ?? []).map((a) => a.member_id),
    },
    fromStatusId: todo.status_id,
    to: { id: stateId, name: now.workflow_state?.name ?? '', category: now.workflow_state?.category ?? '' },
  })
  return 'ok'
}

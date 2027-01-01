/** A person's own press answers the approval it made, as their press on its card would. Server only. */
import { settleAttentionCard } from '@/lib/attention/settle-card'
import type { Db } from './store'

export async function answerApproval(db: Db, who: { userId: string; workspaceId: string }, approvalId: string): Promise<boolean> {
  const [{ data: row }, { data: member }] = await Promise.all([
    db.from('tool_approval').select('card_id').eq('id', approvalId).eq('workspace_id', who.workspaceId).eq('user_id', who.userId).eq('status', 'pending').maybeSingle(),
    db.from('member').select('id').eq('workspace_id', who.workspaceId).eq('user_id', who.userId).maybeSingle(),
  ])
  const card = (row as { card_id: string | null } | null)?.card_id
  const memberId = (member as { id: string } | null)?.id
  if (!card || !memberId) return false
  return (await settleAttentionCard(db, who.userId, { id: card, action: 'accept' }, { ownerMemberId: memberId, actor: 'person' })).ok
}

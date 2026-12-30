/**
 * Closes a "Put your website online?" card nobody needs to answer any more:
 * a newer version replaced it (`expired`), or its owner answered on the
 * Website page (`online` or `dropped`), and the card then says so. Never throws.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const CLOSED = {
  expired: { approval: 'expired', card: 'expired' },
  online: { approval: 'approved', card: 'accepted' },
  dropped: { approval: 'denied', card: 'dismissed' },
} as const

export async function closeSiteCard(db: SupabaseClient, approvalId: string, how: keyof typeof CLOSED = 'expired'): Promise<void> {
  try {
    const at = new Date().toISOString()
    const ran = how === 'online' ? { executed_at: at, result: { success: true, message: 'Put online from the Website page.' } } : {}
    const { data } = await db.from('tool_approval').update({ status: CLOSED[how].approval, decided_at: at, ...ran }).eq('id', approvalId).eq('status', 'pending').select('card_id')
    const cardId = (data as Array<{ card_id: string | null }> | null)?.[0]?.card_id
    if (cardId) await db.from('attention_item').update({ status: CLOSED[how].card, resolved_at: at }).eq('id', cardId).eq('status', 'pending')
  } catch (err) {
    console.warn('[sites] card not closed:', err instanceof Error ? err.message : err)
  }
}

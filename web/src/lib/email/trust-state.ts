/**
 * A thread's email.trust mark, only while it is about the thread's latest
 * message (the Mail chip's rule, currentTrustMark in email-thread-item.tsx):
 * a newer message is judged on its own, so a stale mark never silences a
 * genuine reply that came after it. Pure.
 */
export function currentThreadTrust(r: { trust?: unknown; trust_message_id?: unknown; provider_message_id?: unknown }): 'suspicious' | 'injection' | null {
  if (r.trust !== 'suspicious' && r.trust !== 'injection') return null
  if (typeof r.trust_message_id !== 'string' || !r.trust_message_id || r.trust_message_id !== r.provider_message_id) return null
  return r.trust
}

/**
 * The follow-up written for an email nobody answered (migration 752). The
 * clock (cron/flow-schedule) claims each one once, when it is due, and hands
 * it to Inngest (`email/follow-up.due`), which drafts it as any reply is
 * drafted. It waits in the thread as a draft: nothing here sends an email.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { inngest } from '@/lib/inngest/client'
import { generateEmailDrafts } from '@/lib/crm/email-drafts'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { mailLanesOn } from './mail-lanes-flag'
import { draftingBlocked } from './arrival-drafts'
import { ownMailAddresses } from './own-addresses'
import { dropOldSteps } from './step-store'
import { dropOldReturns, isPre752Error, readReturns, returnKey } from './return-store'
import { returnState } from './returns'

/** Follow-ups one tick of the clock starts. */
export const FOLLOW_UPS_PER_TICK = 40

/** The clock's pass: every follow-up that is due and not written, claimed once and handed on. */
export async function runFollowUpPass(
  db: SupabaseClient,
  now: Date,
  send: (events: Array<{ name: string; data: Record<string, unknown> }>) => Promise<unknown> = (events) => inngest.send(events),
): Promise<{ due: number }> {
  if (!mailLanesOn()) return { due: 0 }
  // Once an hour (the clock ticks every five minutes).
  if (now.getUTCMinutes() < 5) await Promise.all([dropOldReturns(db, now.getTime()), dropOldSteps(db, now.getTime())])
  const { data, error } = await db
    .from('mail_return')
    .select('user_id, account_id, provider_thread_id')
    .eq('kind', 'follow_up')
    .is('drafted_at', null)
    .lte('until', now.toISOString())
    .order('until')
    .limit(FOLLOW_UPS_PER_TICK)
  if (error) {
    if (!isPre752Error(error)) console.error('[flow-schedule cron] follow-ups not read:', error.message)
    return { due: 0 }
  }
  const claimed: Array<{ user_id: string; account_id: string; provider_thread_id: string }> = []
  for (const row of (data ?? []) as typeof claimed) {
    const mine = () => db.from('mail_return').update({ drafted_at: now.toISOString() }).eq('user_id', row.user_id).eq('account_id', row.account_id).eq('provider_thread_id', row.provider_thread_id)
    const { data: won } = await mine().is('drafted_at', null).lte('until', now.toISOString()).select('user_id')
    if ((won as unknown[] | null)?.length) claimed.push(row)
  }
  if (!claimed.length) return { due: 0 }
  try {
    await send(claimed.map((r) => ({ name: 'email/follow-up.due', data: { userId: r.user_id, accountId: r.account_id, threadId: r.provider_thread_id } })))
  } catch (err) {
    // Not handed on: the next tick takes them.
    console.error('[flow-schedule cron] follow-ups not started:', err instanceof Error ? err.message : err)
    for (const r of claimed) {
      await db.from('mail_return').update({ drafted_at: null }).eq('user_id', r.user_id).eq('account_id', r.account_id).eq('provider_thread_id', r.provider_thread_id).eq('drafted_at', now.toISOString())
    }
    return { due: 0 }
  }
  return { due: claimed.length }
}

export interface FollowUpDeps {
  own?: typeof ownMailAddresses
  paused?: typeof readAgentPausedState
  blocked?: typeof draftingBlocked
  draft?: typeof generateEmailDrafts
}

/** Write one follow-up, if nobody has answered. It waits in the thread as a draft. */
export async function writeFollowUp(
  db: SupabaseClient,
  args: { userId: string; accountId: string; threadId: string },
  deps: FollowUpDeps = {},
): Promise<'written' | 'answered' | 'held_back' | 'not_written'> {
  const row = (await readReturns(db, args.userId)).get(returnKey({ account_id: args.accountId, provider_thread_id: args.threadId }))
  const { data } = await db
    .from('email_thread_index')
    .select('workspace_id, from_email, provider_message_id, last_message_at')
    .eq('user_id', args.userId)
    .eq('account_id', args.accountId)
    .eq('provider_thread_id', args.threadId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
  const thread = (data as Array<{ workspace_id: string; from_email: string | null; provider_message_id: string | null; last_message_at: string | null }> | null)?.[0]
  if (!row || row.kind !== 'follow_up' || !thread) return 'answered'
  const own = await (deps.own ?? ownMailAddresses)(db, args.userId)
  // Only the person's own last word is followed up: theirs is answered as any email is.
  if (returnState(row, thread, own) !== 'back' || !own.has(thread.from_email?.trim().toLowerCase() ?? '')) return 'answered'
  if ((await (deps.paused ?? readAgentPausedState)(db, thread.workspace_id).catch(() => 'unknown' as const)) !== 'active') return 'held_back'
  if (await (deps.blocked ?? draftingBlocked)(db, args.userId, thread.workspace_id)) return 'held_back'
  const { count } = await (deps.draft ?? generateEmailDrafts)(args.userId, thread.workspace_id, {
    thread_ids: [args.threadId],
    replyIntent: 'explicit',
    origin: 'automatic',
    followUp: true,
    max_drafts: 1,
  })
  return count ? 'written' : 'not_written'
}

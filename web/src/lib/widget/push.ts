/**
 * Telling the widget to read again. Apple budgets a widget's pushes, so a
 * phone gets at most one every WIDGET_PUSH_GAP_MS, and the last change is
 * never lost: it waits for the next one.
 *
 * The database's triggers write a row to widget_change for each change
 * (migration 765). Every minute the sweep (src/lib/inngest/widget-push.ts):
 *
 *   1. marks the keys those changes are about (push_due) and deletes the rows
 *      it read, by id, in that order, so a change written meanwhile, or a
 *      run that stops halfway, is found next time;
 *   2. pushes each marked key whose last push is long enough ago. A key
 *      that isn't ready keeps its mark. A push that failed keeps it too, and
 *      is tried again after the gap; a token Apple says is gone is dropped.
 *
 * One sweep runs at a time (the function's concurrency), so nothing else
 * writes push_due between its steps. With the APNs settings unset nothing is
 * sent and the rows are thrown away. Only keys of the settings' app are
 * pushed, as with every other push (src/lib/push/send.ts).
 *
 * Privacy: logs carry counts and Apple's reasons, never a token.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { apnsConfig, type ApnsConfig, type ApnsEnvironment, type ApnsResult } from '@/lib/push/apns'
import { senderFor } from '@/lib/push/send'

export const WIDGET_PUSH_GAP_MS = 5 * 60_000
/** Changes read at once, and how many times in one sweep: the next minute takes the rest. */
export const WIDGET_CHANGES_READ = 500
const READS = 20
/** Keys pushed in one sweep, and at a time. */
const PUSHES = 500
const TOGETHER = 20

export interface WidgetPushDeps {
  config: ApnsConfig | null
  now: () => number
  send(config: ApnsConfig, input: { token: string; environment: ApnsEnvironment }): Promise<ApnsResult>
}

export function liveWidgetPushDeps(env: Record<string, string | undefined> = process.env): WidgetPushDeps {
  return { config: apnsConfig(env), now: Date.now, send: (config, input) => senderFor(config).sendWidget(input) }
}

function check(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/** Step 1: the changes since the last sweep become marks on the keys they are about. Returns how many there were. */
async function markChanges(svc: SupabaseClient): Promise<number> {
  let read = 0
  for (let i = 0; i < READS; i++) {
    const { data, error } = await svc.from('widget_change').select('id, user_id, workspace_id').order('id', { ascending: true }).limit(WIDGET_CHANGES_READ)
    check('widget_change not read', error)
    const rows = (data ?? []) as Array<{ id: number; user_id: string; workspace_id: string }>
    if (rows.length === 0) break
    const people = new Map(rows.map((r) => [`${r.user_id}:${r.workspace_id}`, r]))
    for (const { user_id, workspace_id } of people.values()) {
      const marked = await svc.from('widget_key').update({ push_due: true }).eq('user_id', user_id).eq('workspace_id', workspace_id).not('push_token', 'is', null)
      check('widget_key not marked', marked.error)
    }
    const gone = await svc.from('widget_change').delete().in('id', rows.map((r) => r.id))
    check('widget_change not cleared', gone.error)
    read += rows.length
    if (rows.length < WIDGET_CHANGES_READ) break
  }
  return read
}

export interface WidgetSweep {
  changes: number
  sent: number
  gone: number
  failed: number
}

export async function sweepWidgetPushes(svc: SupabaseClient, deps: WidgetPushDeps): Promise<WidgetSweep> {
  const { config } = deps
  const result: WidgetSweep = { changes: 0, sent: 0, gone: 0, failed: 0 }
  if (!config) {
    const { error } = await svc.from('widget_change').delete().gt('id', 0)
    check('widget_change not cleared', error)
    return result
  }
  result.changes = await markChanges(svc)

  const now = deps.now()
  const { data, error } = await svc
    .from('widget_key')
    .select('id, push_token, environment')
    .eq('push_due', true)
    .not('push_token', 'is', null)
    .eq('bundle_id', config.bundleId)
    .gt('expires_at', new Date(now).toISOString())
    .or(`pushed_at.is.null,pushed_at.lte.${new Date(now - WIDGET_PUSH_GAP_MS).toISOString()}`)
    .order('pushed_at', { ascending: true, nullsFirst: true })
    .limit(PUSHES)
  check('widget_key not read', error)
  const due = (data ?? []) as Array<{ id: string; push_token: string; environment: ApnsEnvironment }>

  const pushOne = async (key: (typeof due)[number]) => {
    const answer = await deps.send(config, { token: key.push_token, environment: key.environment })
    const pushedAt = new Date(now).toISOString()
    const after = answer.ok
      ? { push_due: false, pushed_at: pushedAt }
      : answer.gone
        ? { push_due: false, push_token: null }
        : { pushed_at: pushedAt }
    if (answer.ok) result.sent += 1
    else {
      result[answer.gone ? 'gone' : 'failed'] += 1
      console.warn(`[widget] key=${key.id} push ${answer.gone ? 'token gone' : 'failed'}: ${answer.status} ${answer.reason}`)
    }
    // Only while the row still has that token: the phone may have given a new one meanwhile.
    const saved = await svc.from('widget_key').update(after).eq('id', key.id).eq('push_token', key.push_token)
    if (saved.error) console.warn(`[widget] key=${key.id} push not noted:`, saved.error.message)
  }
  for (let i = 0; i < due.length; i += TOGETHER) await Promise.all(due.slice(i, i + TOGETHER).map(pushOne))
  return result
}

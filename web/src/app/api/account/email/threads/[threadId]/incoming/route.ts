import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { isImportantReason, isRuleKind, type IncomingAction, type RuleKind } from '@/lib/email/important'
import { importantExpired, incomingRules, writeImportant, writeRule, type ImportantMark } from '@/lib/email/important-store'

const ACTIONS = new Set<string>(['take_out', 'show', 'never', 'always'])

/** What Undo puts back: the email as it was, and the rule. */
interface Before {
  /** The newest message then: a newer one is another question, and stays as it is. */
  newest: string
  important: ImportantMark | null
  rule: { sender: string; kind: RuleKind; show: 'always' | 'never' | null; at: string | null } | null
}

type Rule = { sender: string; kind: RuleKind }

function ruleOf(value: unknown): Rule | null {
  const r = value as { sender?: unknown; kind?: unknown } | null
  const sender = typeof r?.sender === 'string' ? r.sender.trim().toLowerCase() : ''
  return sender.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(sender) && isRuleKind(r?.kind) ? { sender, kind: r.kind } : null
}

function beforeOf(value: unknown): Before | null {
  const b = value as { newest?: unknown; important?: unknown; rule?: unknown } | null
  if (!b || typeof b.newest !== 'string' || !b.newest) return null
  let important: ImportantMark | null = null
  if (b.important != null) {
    const m = b.important as { reason?: unknown; messageId?: unknown; at?: unknown }
    if (!isImportantReason(m.reason) || typeof m.at !== 'string' || !Number.isFinite(Date.parse(m.at))) return null
    important = { reason: m.reason, messageId: typeof m.messageId === 'string' ? m.messageId.slice(0, 1000) : null, at: new Date(m.at).toISOString() }
  }
  let rule: Before['rule'] = null
  if (b.rule != null) {
    const named = ruleOf(b.rule)
    const show = (b.rule as { show?: unknown }).show ?? null
    if (!named || (show !== null && show !== 'always' && show !== 'never')) return null
    const at = (b.rule as { at?: unknown }).at
    const said = typeof at === 'string' ? Date.parse(at) : NaN
    // When it was said decides which rule wins: never later than now.
    rule = { ...named, show, at: Number.isFinite(said) ? new Date(Math.min(said, Date.now())).toISOString() : null }
  }
  return { newest: b.newest, important, rule }
}

/**
 * POST /api/account/email/threads/[threadId]/incoming (migration 745)
 *   { action: take_out | show, account }           this email only
 *   { action: never | always, account, rule }      this email, and this kind
 *                                                  from this sender from now on
 *     → { before } what Undo sends back
 *   { undo: before, account }                      puts it back
 * The person's own email and rules only. Nothing is archived.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const { threadId } = await params
  const body = (await request.json().catch(() => null)) as { action?: unknown; undo?: unknown; account?: unknown; rule?: unknown } | null
  if (body?.account != null && typeof body.account !== 'string') return badRequest('account must be a mailbox id')

  const undo = body?.undo != null ? beforeOf(body.undo) : null
  const action = typeof body?.action === 'string' && ACTIONS.has(body.action) ? (body.action as IncomingAction) : null
  if (body?.undo != null ? !undo : !action) return badRequest('action is required')
  const rule = action === 'never' || action === 'always' ? ruleOf(body?.rule) : null
  if ((action === 'never' || action === 'always') && !rule) return badRequest('rule must name a sender and a kind')

  const admin = getServiceClient()
  let query = admin
    .from('email_thread_index')
    .select('account_id, provider_message_id, important_reason, important_message_id, important_at')
    .eq('user_id', user.id)
    .eq('workspace_id', workspaceId)
    .eq('provider_thread_id', threadId)
  if (body?.account) query = query.eq('account_id', body.account)
  const { data, error } = await query.limit(1)
  if (error) {
    console.error('[important-mail] email not read:', error.message)
    return serverError()
  }
  const row = (data as Array<Record<string, string | null>> | null)?.[0]
  if (!row?.provider_message_id) return notFound('Email not found')
  const ref = { userId: user.id, accountId: row.account_id, threadId }

  try {
    if (undo) {
      if (undo.rule) await writeRule(admin, user.id, undo.rule)
      await writeImportant(admin, ref, undo.newest, undo.important)
      return NextResponse.json({ ok: true })
    }
    const newest = row.provider_message_id
    const important: ImportantMark | null = isImportantReason(row.important_reason)
      ? { reason: row.important_reason, messageId: row.important_message_id, at: row.important_at ?? new Date().toISOString() }
      : null
    const before: Before = { newest, important, rule: null }
    if (rule) {
      const kept = (await incomingRules(admin, user.id, [rule.sender])).get(rule.sender)?.find((r) => r.kind === rule.kind)
      before.rule = { ...rule, show: kept?.show ?? null, at: kept?.updatedAt ?? null }
      await writeRule(admin, user.id, { ...rule, show: action as 'always' | 'never' })
    }
    const leaves = action === 'take_out' || action === 'never'
    // One that left after its seven days comes back as new.
    if (leaves || !important || importantExpired(important.at)) {
      await writeImportant(admin, ref, newest, leaves ? null : { reason: important?.reason ?? 'other', messageId: newest, at: new Date().toISOString() })
    }
    return NextResponse.json({ before })
  } catch (err) {
    console.error('[important-mail] change failed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

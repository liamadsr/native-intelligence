// Server-only: reads and writes with the service client. Client-safe parts: ./state.
import type { SupabaseClient } from '@supabase/supabase-js'
import { jobDefinition, isOwnAgentEngine } from '@/lib/ai/jobs/catalog'
import { readConversationJobSetting } from '@/lib/ai/jobs/conversation-setting'
import { saveJobSetting } from '@/lib/ai/jobs/save-setting'
import { readUsagePlan } from '@/lib/ai/jobs/store'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { AGENT_SETUP_PATH } from '@/lib/billing/free-account'
import { appMessageRowState, appMessageTurnEvent } from '@/lib/chat/app-message-hand-over'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import { sendEmail } from '@/lib/email'
import { appUrl } from '@/lib/app-url'
import { SETUP_JOBS, setupRule } from './jobs'
import { setupComputer, setupStep, type AgentHeld, type AgentSetup } from './state'

export interface SetupPerson {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

const firstNameOf = (user: SetupPerson): string => {
  const name = user.user_metadata?.full_name ?? user.user_metadata?.name
  return typeof name === 'string' ? (name.trim().split(/\s+/)[0] ?? '') : ''
}

interface HeldRow {
  id: string
  conversation_id: string
  status: string
  message_written: boolean | null
  error: string | null
  text_message_ids: string[] | null
}

/** The newest message the person typed in this workspace's chat that their own agent was to answer. */
async function newestTurn(svc: SupabaseClient, userId: string, workspaceId: string): Promise<HeldRow | null> {
  const { data, error } = await svc
    .from('home_turn')
    .select('id, conversation_id, status, message_written, error, text_message_ids')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .eq('reason', 'app_message')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`agent setup: turn read failed: ${error.message}`)
  return ((data ?? []) as HeldRow[])[0] ?? null
}

/** The message waiting for the person's Mac, or null. */
export async function readHeldMessage(svc: SupabaseClient, userId: string, workspaceId: string): Promise<AgentHeld | null> {
  const row = await newestTurn(svc, userId, workspaceId)
  const state = appMessageRowState(row)
  return row && state.state === 'held' ? { why: state.why, computer: state.computer, problem: state.problem ?? null } : null
}

export async function readAgentSetup(svc: SupabaseClient, user: SetupPerson, workspaceId: string | null): Promise<AgentSetup> {
  const base = { email: user.email ?? '', firstName: firstNameOf(user) }
  if (!(await onFreeAccount(user.id))) return { free: false, ...base, step: 'done', computer: null, allowed: false, held: null }
  const [devices, setting, held] = await Promise.all([
    readOwnAgentDevices(svc, user.id),
    readConversationJobSetting(svc, user.id, 'main_messages').catch(() => null),
    workspaceId ? readHeldMessage(svc, user.id, workspaceId).catch(() => null) : null,
  ])
  const jobDevice = setting && isOwnAgentEngine(setting.engine) ? setting.deviceId : null
  const mac = setupComputer(devices, jobDevice)
  return {
    free: true,
    ...base,
    step: setupStep(mac, jobDevice),
    computer: mac ? { deviceId: mac.deviceId, name: mac.name || 'Your Mac', online: mac.online } : null,
    allowed: mac?.backgroundAgents?.includes('claude-code') === true,
    held,
  }
}

/**
 * After the Mac's yes: every job the person's own agent can do runs in Claude
 * Code on that Mac, and waits or is skipped while it is away. Each goes
 * through the checks a save in Settings does (its own computer, its yes).
 * Only a free account's press sets them all: anyone else chooses per job.
 */
export async function setUpAgentJobs(svc: SupabaseClient, userId: string, deviceId: string): Promise<{ ok: true } | { ok: false; status: number; message: string; code: string }> {
  if (!(await onFreeAccount(userId))) return { ok: false, status: 409, code: 'NOT_FREE_ACCOUNT', message: 'Choose where each job runs in Settings.' }
  const plan = await readUsagePlan(svc, userId)
  // One after another, the chat last: the setup counts as done by it, so one that stops half way is pressed again.
  for (const key of [...SETUP_JOBS].sort((a, b) => Number(a === 'main_messages') - Number(b === 'main_messages'))) {
    const saved = await saveJobSetting(svc, userId, jobDefinition(key), { engine: 'claude_code', model: null, effort: null, deviceId, ...setupRule(key) }, plan)
    if (!saved.ok) return { ok: false, status: saved.status, message: saved.message, code: saved.code }
  }
  return { ok: true }
}

/** Try the waiting message again now. False: nothing waits. */
export async function retryHeldMessage(svc: SupabaseClient, userId: string, workspaceId: string, now = Date.now()): Promise<boolean> {
  const row = await newestTurn(svc, userId, workspaceId)
  const messageId = row?.text_message_ids?.[0]
  if (!row || !messageId || appMessageRowState(row).state !== 'held') return false
  const event = appMessageTurnEvent({ conversationId: row.conversation_id, userId, workspaceId }, messageId)
  const { inngest } = await import('@/lib/inngest/client')
  // Its own id: the first request's would be dropped as a repeat.
  await inngest.send({ ...event, id: `${event.id}:again:${Math.floor(now / 5000)}` })
  return true
}

/** The link to finish on a Mac, to the person's own address and no other. */
export async function emailSetupLink(to: string): Promise<boolean> {
  const link = `${appUrl()}${AGENT_SETUP_PATH}`
  const { error } = await sendEmail({
    to,
    subject: 'Set up your agent on your Mac',
    text: `Open this on your Mac to get the Native Intelligence app and set up your agent:\n\n${link}\n\nYour agent runs in your own Claude Code.`,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:16px;line-height:26px;color:#0a0a0a;max-width:520px;margin:0 auto;padding:32px 20px">
<p style="margin:0 0 20px">Open this on your Mac to get the Native Intelligence app and set up your agent. It runs in your own Claude Code.</p>
<p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:9999px;padding:10px 20px;font-size:14px;font-weight:500">Set up on this Mac</a></p>
<p style="margin:0;font-size:14px;line-height:20px;color:#737373">Or copy this address: ${link}</p>
</div>`,
  })
  if (error) console.error('[agent-setup] link email failed:', error.message)
  return !error
}

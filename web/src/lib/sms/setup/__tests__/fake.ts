/** A database for the setup's tests: memoryDb with the money function answering yes until told not to, and one person in it. */
import { vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import type { SetupFind, SetupStep } from '../store'

export const PHONE = '+18455550142'
export const LINKED = { userId: 'alex', workspaceId: 'ws', phone: PHONE } as never
export const ORIGIN = 'https://nativeintelligence.dev'
export const FIND: SetupFind = { accountId: 'mail-1', provider: 'google', threadId: 't1', messageId: 'm1', to: 'dana@example.com', subject: 'Arch for Saturday', who: 'Dana', reply: 'Hi Dana, yes, Saturday works.', shown: true, turn: 'SM1' }

export function setupDb(step: SetupStep, over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = { id: 's1', phone_e164: PHONE, source: 'home', user_id: 'alex', workspace_id: 'ws', step, step_at: new Date().toISOString(), owner_name: 'Alex', asked_again: false, reminded_at: null, find: null, ...over }
  const tables = {
    text_signup: [row],
    sms_message: [] as Record<string, unknown>[],
    workspace: [{ id: 'ws', name: null }] as Record<string, unknown>[],
    member: [{ user_id: 'alex', workspace_id: 'ws' }] as Record<string, unknown>[],
    connected_account: [{ id: 'mail-1', user_id: 'alex', capability: 'email', is_enabled: true, account_email: 'alex@fernhillflowers.example', created_at: '2026-12-31T00:00:00Z' }] as Record<string, unknown>[],
    one_time_link: [] as Record<string, unknown>[],
    user_phone: [] as Record<string, unknown>[],
  }
  const answers: Record<string, unknown> = { spend_text_signup: true }
  const rpc = vi.fn(async (name: string, _args?: unknown) => ({ data: answers[name] ?? null, error: null }))
  const admin = { getUserById: vi.fn(async () => ({ data: { user: { id: 'alex', email: null as string | null } }, error: null })), updateUserById: vi.fn(async () => ({ data: {}, error: null })) }
  const db = Object.assign(memoryDb(tables), { rpc, auth: { admin } }) as never
  return { db, tables, row, answers, rpc, admin }
}

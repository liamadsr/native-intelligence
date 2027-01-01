/**
 * Beside an open email: who it is with, and what the workspace has on them.
 * Read with the person's own client, so nothing shows that they couldn't open.
 * One part that can't be read leaves the others.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { findDeals } from '@/lib/crm/deals'
import { listTables } from '@/lib/tables/store'
import { TASK_ABOUT_RELATION } from '@/lib/entities/task-about'

export interface MailPerson {
  contact: { id: string; name: string; title: string | null; company: { id: string; name: string } | null } | null
  last_call: { id: string; title: string; at: string; minutes: number | null } | null
  deal: { id: string; name: string; value: number | null; currency: string } | null
  /** An open task about this email. */
  task: { id: string; title: string; due: string | null } | null
}

const quiet = async <T>(what: string, read: () => PromiseLike<T>): Promise<T | null> => {
  try {
    return await read()
  } catch (err) {
    console.warn(`[mail-person] ${what} not read:`, err instanceof Error ? err.message : err)
    return null
  }
}

export async function readMailPerson(db: SupabaseClient, { workspaceId, email, indexId }: { workspaceId: string; email: string | null; indexId: string }): Promise<MailPerson> {
  const [contact, task] = await Promise.all([email ? quiet('contact', () => contactOf(db, workspaceId, email)) : null, quiet('task', () => taskAbout(db, workspaceId, indexId))])
  if (!contact) return { contact: null, last_call: null, deal: null, task }
  const [last_call, deal] = await Promise.all([quiet('last call', () => lastCall(db, workspaceId, contact.id)), quiet('deal', () => openDeal(db, workspaceId, contact.id))])
  return { contact, last_call, deal, task }
}

async function contactOf(db: SupabaseClient, workspaceId: string, email: string): Promise<MailPerson['contact']> {
  const { data, error } = await db
    .from('contact')
    .select('id, full_name, job_title, company:company_id(id, name)')
    .eq('workspace_id', workspaceId)
    .eq('email', email)
    .is('merged_into_contact_id', null)
    .limit(1)
  if (error) throw new Error(error.message)
  const row = (data as unknown as Array<{ id: string; full_name: string; job_title: string | null; company: { id: string; name: string } | null }> | null)?.[0]
  return row ? { id: row.id, name: row.full_name, title: row.job_title, company: row.company } : null
}

async function lastCall(db: SupabaseClient, workspaceId: string, contactId: string): Promise<MailPerson['last_call']> {
  const { data, error } = await db
    .from('captures')
    .select('id, title, started_at, ended_at, cp:capture_participant!inner(contact_id)')
    .eq('workspace_id', workspaceId)
    .eq('cp.contact_id', contactId)
    .neq('is_eval', true)
    .neq('status', 'archived')
    .not('started_at', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  const row = (data as unknown as Array<{ id: string; title: string | null; started_at: string; ended_at: string | null }> | null)?.[0]
  if (!row) return null
  const minutes = row.ended_at ? Math.round((Date.parse(row.ended_at) - Date.parse(row.started_at)) / 60_000) : 0
  return { id: row.id, title: row.title ?? '', at: row.started_at, minutes: minutes > 0 ? minutes : null }
}

async function openDeal(db: SupabaseClient, workspaceId: string, contactId: string): Promise<MailPerson['deal']> {
  // findDeals makes the default pipeline on its first use: reading an email isn't one.
  if (!(await listTables(db, workspaceId, { kind: 'pipeline' })).length) return null
  const { deals } = await findDeals(db, workspaceId, { contact_id: contactId, status: 'open', limit: 1 })
  const deal = deals[0]
  return deal ? { id: deal.id, name: deal.name, value: deal.value, currency: deal.currency } : null
}

async function taskAbout(db: SupabaseClient, workspaceId: string, indexId: string): Promise<MailPerson['task']> {
  const { data: links, error } = await db
    .from('entity_link')
    .select('source_id')
    .eq('workspace_id', workspaceId)
    .eq('source_type', 'action')
    .eq('target_type', 'email_thread')
    .eq('target_id', indexId)
    .eq('relation', TASK_ABOUT_RELATION)
    .limit(20)
  if (error) throw new Error(error.message)
  const ids = ((links ?? []) as Array<{ source_id: string }>).map((l) => l.source_id)
  if (!ids.length) return null
  const { data, error: failed } = await db.from('actions').select('id, title, due_at').eq('workspace_id', workspaceId).in('id', ids).is('completed_at', null).order('created_at', { ascending: false }).limit(1)
  if (failed) throw new Error(failed.message)
  const row = (data as Array<{ id: string; title: string; due_at: string | null }> | null)?.[0]
  return row ? { id: row.id, title: row.title, due: row.due_at } : null
}

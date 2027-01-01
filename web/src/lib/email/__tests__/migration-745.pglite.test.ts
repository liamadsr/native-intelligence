/**
 * Migration 745 (important mail), RUN on PGlite twice: the three fields, the
 * one-time fill from the answers already given, and the private rules
 * (PGLITE_MODULE: see src/lib/ai/jobs/__tests__/pglite-migrations.ts).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, runFile, SUPABASE_BASE, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { agentEventKey } from '@/lib/agent-events/types'
import { EMAIL_KINDS } from '@/lib/ai/decisions/tasks/email-understand'
import { IMPORTANT_REASONS } from '../important'

const DIR = join(process.cwd(), 'supabase/migrations')
const SQL = readFileSync(join(DIR, '745_important_mail.sql'), 'utf8')
const FLAT = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ')

const ANA = '0a000000-0000-4000-8000-00000000000a'
const BEN = '0b000000-0000-4000-8000-00000000000b'
const BOX = 'b1000000-0000-4000-8000-0000000000b1'

describe('migration 745 (text checks)', () => {
  it('is the only 745, guarded, in its own transaction, and reloads the schema', () => {
    expect(readdirSync(DIR).filter((f) => Number(f.split('_')[0]) === 745)).toHaveLength(1)
    expect(FLAT).toMatch(/^\s*begin; SET LOCAL lock_timeout = '5s';/)
    expect(FLAT).toContain("notify pgrst, 'reload schema'; commit;")
    expect(FLAT).not.toMatch(/drop table|drop column/i)
  })

  it('names every reason and every kind the code has', () => {
    for (const reason of IMPORTANT_REASONS) expect(FLAT).toContain(`'${reason}'`)
    for (const kind of [...EMAIL_KINDS, 'any']) expect(FLAT).toContain(`'${kind}'`)
  })
})

const PGlite = await loadPglite()

describe.skipIf(!PGlite)('migration 745 on PGlite (applied twice)', () => {
  let db: Db
  const reasons = async () =>
    Object.fromEntries(((await db.query('select id, important_reason, important_message_id from public.email_thread_index order by id')).rows as Array<Record<string, string | null>>).map((r) => [r.id, r.important_reason && `${r.important_reason}:${r.important_message_id}`]))

  beforeAll(async () => {
    db = new PGlite!()
    await db.exec(SUPABASE_BASE)
    await db.exec(`
      create table public.email_thread_index (
        id text primary key, user_id uuid not null, workspace_id text not null, account_id uuid, provider_thread_id text not null, provider_message_id text,
        folder text, trust text, last_message_at timestamptz, local_archived_at timestamptz);
      create table public.agent_event (user_id uuid not null, workspace_id text not null, kind text not null, facts jsonb not null default '{}', dedupe_key text not null, occurs_at timestamptz not null);
      insert into auth.users (id) values ('${ANA}'), ('${BEN}');`)
    const mail = (id: string, over: { user?: string; ws?: string; box?: string | null; thread?: string; message?: string; folder?: string; trust?: string; archived?: boolean } = {}) =>
      db.query(`insert into public.email_thread_index values ($1,$2,$3,$4,$5,$6,$7,$8, now() - interval '1 day', $9::timestamptz)`,
        [id, over.user ?? ANA, over.ws ?? 'w1', over.box === undefined ? BOX : over.box, over.thread ?? id, over.message ?? 'm1', over.folder ?? 'inbox', over.trust ?? null, over.archived ? new Date().toISOString() : null])
    const told = (thread: string, over: { know?: boolean; days?: number; box?: string | null; ws?: string } = {}) =>
      db.query(`insert into public.agent_event values ($1,$2,'email.arrived',$3::jsonb,$4, now() - ($5 || ' days')::interval)`,
        [ANA, over.ws ?? 'w1', JSON.stringify({ shouldKnow: over.know ?? true }), agentEventKey.emailArrived(over.box === undefined ? BOX : over.box ?? 'mailbox', thread, 'm1'), String(over.days ?? 1)])
    await mail('alert'); await told('alert')
    await mail('alert-other-workspace', { ws: 'w2', thread: 'alert' })
    await mail('someone-elses', { user: BEN, thread: 'alert' })
    await mail('no-account', { box: null }); await told('no-account', { box: null })
    await mail('answered-since', { message: 'm2' }); await told('answered-since')
    await mail('can-wait'); await told('can-wait', { know: false })
    await mail('last-week'); await told('last-week', { days: 5 })
    await mail('archived', { folder: 'archive' }); await told('archived')
    await mail('archived-here', { archived: true }); await told('archived-here')
    await mail('phishing', { trust: 'suspicious' }); await told('phishing')
    await runFile(db, SQL)
  }, 60_000)
  afterAll(async () => db?.close())

  it('fills the last three days once: every copy, only while that message is the newest and the email is in the inbox', async () => {
    const filled = { alert: 'other:m1', 'alert-other-workspace': 'other:m1', 'no-account': 'other:m1' }
    const rest = Object.fromEntries(['someone-elses', 'answered-since', 'can-wait', 'last-week', 'archived', 'archived-here', 'phishing'].map((id) => [id, null]))
    expect(await reasons()).toEqual({ ...filled, ...rest })
    // Taken out by the person: a second run doesn't put it back.
    await db.exec(`update public.email_thread_index set important_reason = null, important_message_id = null, important_at = null where id = 'alert'`)
    await runFile(db, SQL)
    expect(await reasons()).toEqual({ ...filled, ...rest, alert: null })
  })

  it('takes the six reasons only, and one rule per person, sender and kind', async () => {
    expect(await attempt(db, `update public.email_thread_index set important_reason = 'urgent' where id = 'alert'`)).toMatch(/check constraint/)
    const rule = (sender: string, kind: string, show: string) => `insert into public.email_incoming_rule (user_id, sender, kind, show) values ('${ANA}', '${sender}', '${kind}', '${show}')`
    expect(await attempt(db, rule('alerts@harborline.example', 'any', 'never'))).toBeNull()
    expect(await attempt(db, rule('alerts@harborline.example', 'any', 'always'))).toMatch(/duplicate key/)
    expect(await attempt(db, rule('Alerts@harborline.example', 'delivery', 'never'))).toMatch(/check constraint/)
    expect(await attempt(db, rule('alerts@harborline.example', 'gossip', 'never'))).toMatch(/check constraint/)
    expect(await attempt(db, rule('alerts@harborline.example', 'delivery', 'maybe'))).toMatch(/check constraint/)
    await expect(asRole(db, 'authenticated', ANA, () => db.query('select * from public.email_incoming_rule'))).rejects.toThrow(/permission denied/)
  })
})

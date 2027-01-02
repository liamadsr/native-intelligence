/**
 * Website chat's rows (migration 766). Every read and write of a conversation
 * names its workspace or its website, so one business can never reach
 * another's. Service role; server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { draftingBlocked } from '@/lib/email/arrival-drafts'
import { DEFAULT_LOOK, type Extra, type Message, type Need, type Photo, type SiteChat, type SitePage, type Thread } from './types'

export type Db = SupabaseClient
type Row = Record<string, unknown>

export const PHOTO_BUCKET = 'site-chat-photos'

function fail(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what} failed: ${error.message}`)
}

const SITE = 'id, workspace_id, key, origins, state, answers, ask_contact, offer_times, waits, hours, time_zone, look, tell, agent_daily_cap, keep_days, pages_read_at, other_chat, put_on_at, seen_at, gone_at, told_gone_at, created_by, counting, counting_since, counting_stopped_at, counting_asked_at, visit_keep_days, visits_full_on'
const THREAD =
  'id, workspace_id, site_id, visitor_hash, connection_hash, state, trial, page_url, page_title, visitor_name, visitor_email, visitor_phone, is_returning, contact_id, person_id, need, need_since, reminded_at, emailed_at, summary, last_text, last_at, visitor_seen_at, visitor_left_at, visitor_typing_at, person_typing_at, answering_at, mail_user_id, mail_thread_id, booking_id, finished_at, finished_why, person_seen_at, created_at'
const MESSAGE = 'id, author, person_id, body, photos, extra, via, failed, created_at'

const site = (r: Row): SiteChat => ({
  id: r.id as string,
  workspaceId: r.workspace_id as string,
  key: r.key as string,
  origins: (r.origins as string[]) ?? [],
  state: r.state as SiteChat['state'],
  answers: r.answers as SiteChat['answers'],
  askContact: r.ask_contact as SiteChat['askContact'],
  offerTimes: r.offer_times !== false,
  waits: (r.waits as string[]) ?? [],
  hours: r.hours as SiteChat['hours'],
  timeZone: r.time_zone as string,
  look: { ...DEFAULT_LOOK, ...(r.look as object) },
  tell: (r.tell as string[]) ?? [],
  agentDailyCap: r.agent_daily_cap as number,
  keepDays: r.keep_days as number,
  pagesReadAt: (r.pages_read_at as string) ?? null,
  otherChat: (r.other_chat as string) ?? null,
  putOnAt: (r.put_on_at as string) ?? null,
  seenAt: (r.seen_at as string) ?? null,
  goneAt: (r.gone_at as string) ?? null,
  toldGoneAt: (r.told_gone_at as string) ?? null,
  createdBy: r.created_by as string,
  counting: r.counting === true,
  countingSince: (r.counting_since as string) ?? null,
  countingStoppedAt: (r.counting_stopped_at as string) ?? null,
  countingAskedAt: (r.counting_asked_at as string) ?? null,
  visitKeepDays: (r.visit_keep_days as number) ?? 90,
  visitsFullOn: (r.visits_full_on as string) ?? null,
})
const thread = (r: Row): Thread => ({
  id: r.id as string,
  workspaceId: r.workspace_id as string,
  siteId: r.site_id as string,
  visitorHash: r.visitor_hash as string,
  connectionHash: (r.connection_hash as string) ?? null,
  state: r.state as Thread['state'],
  trial: r.trial === true,
  pageUrl: (r.page_url as string) ?? null,
  pageTitle: (r.page_title as string) ?? null,
  name: (r.visitor_name as string) ?? null,
  email: (r.visitor_email as string) ?? null,
  phone: (r.visitor_phone as string) ?? null,
  returning: r.is_returning === true,
  contactId: (r.contact_id as string) ?? null,
  personId: (r.person_id as string) ?? null,
  need: (r.need as Need) ?? null,
  needSince: (r.need_since as string) ?? null,
  remindedAt: (r.reminded_at as string) ?? null,
  emailedAt: (r.emailed_at as string) ?? null,
  summary: (r.summary as string) ?? null,
  lastText: (r.last_text as string) ?? null,
  lastAt: r.last_at as string,
  visitorSeenAt: r.visitor_seen_at as string,
  visitorLeftAt: (r.visitor_left_at as string) ?? null,
  visitorTypingAt: (r.visitor_typing_at as string) ?? null,
  personTypingAt: (r.person_typing_at as string) ?? null,
  answeringAt: (r.answering_at as string) ?? null,
  mailUserId: (r.mail_user_id as string) ?? null,
  mailThreadId: (r.mail_thread_id as string) ?? null,
  bookingId: (r.booking_id as string) ?? null,
  finishedAt: (r.finished_at as string) ?? null,
  finishedWhy: (r.finished_why as Thread['finishedWhy']) ?? null,
  personSeenAt: (r.person_seen_at as string) ?? null,
  createdAt: r.created_at as string,
})
const message = (r: Row): Message => ({
  id: Number(r.id),
  author: r.author as Message['author'],
  personId: (r.person_id as string) ?? null,
  body: r.body as string,
  photos: (r.photos as Photo[]) ?? [],
  extra: (r.extra as Extra) ?? {},
  via: r.via as Message['via'],
  failed: r.failed === true,
  at: r.created_at as string,
})

// ── The website ──────────────────────────────────────────────────────────────

/** Who runs the workspace, when whoever set the chat up is gone. */
async function runsWorkspace(db: Db, workspaceId: string): Promise<string | null> {
  const { data, error } = await db.from('member').select('user_id, role').eq('workspace_id', workspaceId).in('role', ['owner', 'admin'])
  fail('member read', error)
  const found = (data ?? []) as Array<{ user_id: string; role: string }>
  return (found.find((m) => m.role === 'owner') ?? found[0])?.user_id ?? null
}
/** Its bookings, mail and allowance are somebody's: whoever set it up, until their account is gone. */
async function owned(db: Db, r: Row | null): Promise<SiteChat | null> {
  if (!r || r.created_by) return r ? site(r) : null
  const id = await runsWorkspace(db, r.workspace_id as string)
  if (!id) return null
  await updateSite(db, r.workspace_id as string, { created_by: id })
  return site({ ...r, created_by: id })
}
/** Whoever set it up has left the workspace: it goes to who runs it, and nothing more is sent to them. */
export async function withOwnerHere(db: Db, s: SiteChat): Promise<SiteChat> {
  const { data, error } = await db.from('member').select('id').eq('workspace_id', s.workspaceId).eq('user_id', s.createdBy).limit(1)
  fail('member read', error)
  if (((data ?? []) as unknown[]).length) return s
  const id = await runsWorkspace(db, s.workspaceId)
  if (!id) return s
  await updateSite(db, s.workspaceId, { created_by: id })
  return { ...s, createdBy: id }
}

export async function siteByKey(db: Db, key: string): Promise<SiteChat | null> {
  const { data, error } = await db.from('site_chat').select(SITE).eq('key', key).maybeSingle()
  fail('site_chat read', error)
  return owned(db, data as Row | null)
}
export async function siteOf(db: Db, workspaceId: string): Promise<SiteChat | null> {
  const { data, error } = await db.from('site_chat').select(SITE).eq('workspace_id', workspaceId).maybeSingle()
  fail('site_chat read', error)
  return owned(db, data as Row | null)
}
export async function siteById(db: Db, id: string): Promise<SiteChat | null> {
  const { data, error } = await db.from('site_chat').select(SITE).eq('id', id).maybeSingle()
  fail('site_chat read', error)
  return owned(db, data as Row | null)
}
export async function sitesWhere(db: Db, state: SiteChat['state']): Promise<SiteChat[]> {
  const { data, error } = await db.from('site_chat').select(SITE).eq('state', state).order('created_at').limit(1000)
  fail('site_chat read', error)
  return (await Promise.all(((data ?? []) as Row[]).map((r) => owned(db, r)))).filter((s): s is SiteChat => !!s)
}
export async function insertSite(db: Db, row: Row): Promise<SiteChat> {
  const { data, error } = await db.from('site_chat').insert(row).select(SITE).single()
  if (error?.code === '23505') {
    // Made a moment ago in another window.
    const have = await siteOf(db, row.workspace_id as string)
    if (have) return have
  }
  fail('site_chat insert', error)
  return site(data as Row)
}
export async function updateSite(db: Db, workspaceId: string, patch: Row): Promise<void> {
  const { error } = await db.from('site_chat').update({ ...patch, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId)
  fail('site_chat update', error)
}

export async function pagesOf(db: Db, siteId: string): Promise<SitePage[]> {
  const { data, error } = await db.from('site_chat_page').select('id, url, title, body, read_at').eq('site_id', siteId).order('url').limit(40)
  fail('site_chat_page read', error)
  return ((data ?? []) as Row[]).map((r) => ({ id: r.id as string, url: r.url as string, title: r.title as string, body: r.body as string, readAt: r.read_at as string }))
}
export async function savePages(db: Db, s: Pick<SiteChat, 'id' | 'workspaceId'>, pages: ReadonlyArray<Pick<SitePage, 'url' | 'title' | 'body'>>, at: string): Promise<void> {
  if (!pages.length) return
  const { error } = await db.from('site_chat_page').upsert(pages.map((p) => ({ workspace_id: s.workspaceId, site_id: s.id, url: p.url, title: p.title, body: p.body, read_at: at })), { onConflict: 'site_id,url' })
  fail('site_chat_page write', error)
  // A page that is gone from the website is gone from what the agent says.
  const { error: old } = await db.from('site_chat_page').delete().eq('site_id', s.id).lt('read_at', at)
  fail('site_chat_page delete', old)
  await updateSite(db, s.workspaceId, { pages_read_at: at })
}

// ── Conversations ────────────────────────────────────────────────────────────

export async function threadOfVisitor(db: Db, siteId: string, visitorHash: string, trial: boolean): Promise<Thread | null> {
  const { data, error } = await db.from('site_chat_thread').select(THREAD).eq('site_id', siteId).eq('visitor_hash', visitorHash).eq('trial', trial).order('created_at', { ascending: false }).limit(1)
  fail('site_chat_thread read', error)
  const r = ((data ?? []) as Row[])[0]
  return r ? thread(r) : null
}
export async function getThread(db: Db, workspaceId: string, id: string): Promise<Thread | null> {
  const { data, error } = await db.from('site_chat_thread').select(THREAD).eq('workspace_id', workspaceId).eq('id', id).maybeSingle()
  fail('site_chat_thread read', error)
  return data ? thread(data as Row) : null
}
export async function insertThread(db: Db, row: Row): Promise<Thread> {
  const { data, error } = await db.from('site_chat_thread').insert(row).select(THREAD).single()
  if (error?.code === '23505') {
    // Their first two requests came at once: one conversation.
    const have = await threadOfVisitor(db, row.site_id as string, row.visitor_hash as string, row.trial === true)
    if (have) return have
  }
  fail('site_chat_thread insert', error)
  return thread(data as Row)
}
/** `only`: the change is made when the conversation is still like this. Whether it was. */
export async function updateThread(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, patch: Row, only: Row = {}): Promise<boolean> {
  let q = db.from('site_chat_thread').update(patch).eq('workspace_id', t.workspaceId).eq('id', t.id)
  for (const [k, v] of Object.entries(only)) q = v === null ? q.is(k, null) : q.eq(k, v as string)
  const { data, error } = await q.select('id')
  fail('site_chat_thread update', error)
  return ((data ?? []) as unknown[]).length === 1
}
export async function listThreads(db: Db, workspaceId: string, opts: { finished: boolean; since?: string; limit: number }): Promise<Thread[]> {
  let q = db.from('site_chat_thread').select(THREAD).eq('workspace_id', workspaceId).eq('trial', false)
  q = opts.finished ? q.eq('state', 'finished') : q.in('state', ['agent', 'waiting', 'person'])
  if (opts.since) q = q.gte('last_at', opts.since)
  const { data, error } = await q.order('last_at', { ascending: false }).limit(opts.limit)
  fail('site_chat_thread read', error)
  return ((data ?? []) as Row[]).map(thread)
}
export async function threadsOfContact(db: Db, workspaceId: string, contactId: string): Promise<Thread[]> {
  const { data, error } = await db.from('site_chat_thread').select(THREAD).eq('workspace_id', workspaceId).eq('contact_id', contactId).order('last_at', { ascending: false }).limit(200)
  fail('site_chat_thread read', error)
  return ((data ?? []) as Row[]).map(thread)
}
export async function claimThread(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, userId: string): Promise<string | null> {
  const { data, error } = await db.rpc('site_chat_claim', { p_workspace_id: t.workspaceId, p_thread_id: t.id, p_user_id: userId })
  fail('site_chat_claim', error)
  return (data as string | null) ?? null
}

export interface NewMessage {
  author: Message['author']
  body: string
  personId?: string | null
  photos?: Photo[]
  extra?: Extra
  via?: Message['via']
  clientId?: string | null
  failed?: boolean
}
/** Null when it is there already: the same message sent twice is one. */
export async function addMessage(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, m: NewMessage): Promise<Message | null> {
  const { data, error } = await db
    .from('site_chat_message')
    .insert({
      workspace_id: t.workspaceId,
      thread_id: t.id,
      author: m.author,
      body: m.body,
      person_id: m.personId ?? null,
      photos: m.photos ?? [],
      extra: m.extra ?? {},
      via: m.via ?? 'chat',
      client_id: m.clientId ?? null,
      failed: m.failed ?? false,
    })
    .select(MESSAGE)
    .single()
  if (error?.code === '23505') return null
  fail('site_chat_message insert', error)
  return message(data as Row)
}
export async function messagesOf(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, opts: { after?: number; limit?: number } = {}): Promise<Message[]> {
  const { data, error } = await db
    .from('site_chat_message')
    .select(MESSAGE)
    .eq('workspace_id', t.workspaceId)
    .eq('thread_id', t.id)
    .gt('id', opts.after ?? 0)
    .order('id', { ascending: false })
    .limit(opts.limit ?? 200)
  fail('site_chat_message read', error)
  return ((data ?? []) as Row[]).map(message).reverse()
}
export async function dropPhotos(db: Db, threads: ReadonlyArray<Pick<Thread, 'id' | 'workspaceId'>>): Promise<void> {
  for (const t of threads) {
    const { data: rows, error: read } = await db.from('site_chat_message').select('photos').eq('workspace_id', t.workspaceId).eq('thread_id', t.id)
    fail('site_chat_message read', read)
    // A workspace that was merged into this one named the folder.
    const sent = ((rows ?? []) as Array<{ photos: Photo[] | null }>).flatMap((r) => (r.photos ?? []).map((p) => p.path.slice(0, p.path.lastIndexOf('/'))))
    for (const folder of new Set([`${t.workspaceId}/${t.id}`, ...sent])) {
      const { data, error } = await db.storage.from(PHOTO_BUCKET).list(folder, { limit: 1000 })
      fail('photo list', error)
      if (data?.length) fail('photo delete', (await db.storage.from(PHOTO_BUCKET).remove(data.map((f) => `${folder}/${f.name}`))).error)
    }
  }
}
/** Its photos first: a conversation that is gone leaves nothing behind. */
export async function deleteThreads(db: Db, threads: ReadonlyArray<Pick<Thread, 'id' | 'workspaceId'>>): Promise<void> {
  await dropPhotos(db, threads)
  for (const t of threads) {
    const { error } = await db.from('site_chat_thread').delete().eq('workspace_id', t.workspaceId).eq('id', t.id)
    fail('site_chat_thread delete', error)
  }
}

/** This month's AI allowance is used. Nobody having opened the app lately is no reason: a visitor still wants an answer. */
export const outOfAllowance = async (db: Db, site: Pick<SiteChat, 'createdBy' | 'workspaceId'>): Promise<boolean> => (await draftingBlocked(db, site.createdBy, site.workspaceId, { isDormant: async () => false })) !== null

// ── Limits and blocking ──────────────────────────────────────────────────────

/** One more against a limit; true while it is within it. */
export async function take(db: Db, bucket: string, seconds: number, limit: number): Promise<boolean> {
  const { data, error } = await db.rpc('site_chat_take', { p_bucket: bucket, p_window_seconds: seconds, p_limit: limit })
  fail('site_chat_take', error)
  return data === true
}
export async function isBlocked(db: Db, siteId: string, visitorHash: string, connectionHash: string, now: number): Promise<boolean> {
  const { data, error } = await db.from('site_chat_block').select('visitor_hash, connection_hash').eq('site_id', siteId).gt('until', new Date(now).toISOString()).limit(5000)
  fail('site_chat_block read', error)
  return ((data ?? []) as Array<{ visitor_hash: string; connection_hash: string | null }>).some((b) => b.visitor_hash === visitorHash || b.connection_hash === connectionHash)
}
export async function block(db: Db, t: Thread, by: string, until: string): Promise<void> {
  const { error } = await db.from('site_chat_block').insert({ workspace_id: t.workspaceId, site_id: t.siteId, visitor_hash: t.visitorHash, connection_hash: t.connectionHash, blocked_by: by, until })
  fail('site_chat_block insert', error)
}

/**
 * The five-minute pass: what a lost event or a restart left undone is done,
 * quiet chats finish, old ones are deleted, and once an hour the button is
 * looked for on each website. Every step is safe to repeat. Server only.
 */
import { sendEmail } from '@/lib/email'
import { emailHtml, emailText, type OwnerEmail } from '@/lib/email/owner-email'
import { appUrl } from '@/lib/app-url'
import { fetchPublic } from '@/lib/website/fetch'
import { answerThread, putToPeople } from './answer'
import { cut } from './guard'
import { readSite } from './pages'
import { deleteThreads, getThread, messagesOf, pagesOf, savePages, siteById, sitesWhere, updateSite, updateThread, withOwnerHere, type Db } from './store'
import { siteChatOn } from './switch'
import { dueIn, emailOwner, remind, settleNotices } from './tell'
import type { SiteChat } from './types'

const DAY = 86_400_000
type Ref = { id: string; workspace_id: string; site_id: string }
const ref = (r: Ref) => ({ id: r.id, workspaceId: r.workspace_id })

export interface SweepDeps {
  answer?: typeof answerThread
  remind?: typeof remind
  email?: typeof emailOwner
  now?: () => number
}

export async function sweep(db: Db, deps: SweepDeps = {}): Promise<Record<string, number>> {
  const now = (deps.now ?? Date.now)()
  const before = (ms: number) => new Date(now - ms).toISOString()
  const out = { answered: 0, reminded: 0, emailed: 0, quiet: 0, deleted: 0 }
  const rows = async <T = Ref>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => {
    const { data, error } = await q
    if (error) throw new Error(`site_chat_thread read failed: ${error.message}`)
    return (data ?? []) as T[]
  }
  const each = async <T extends Ref>(list: T[], work: (r: T) => Promise<unknown>) => {
    for (const r of list) await work(r).catch((err) => console.error(`[site-chat] thread=${r.id} the pass failed:`, err instanceof Error ? err.message : err))
  }

  // An answer whose server went away while it was being written.
  await each(await rows(db.from('site_chat_thread').select('id, workspace_id, site_id').not('answering_at', 'is', null).lt('answering_at', before(3 * 60_000)).limit(100)), (r) => updateThread(db, ref(r), { answering_at: null }))
  await each(await rows(db.from('site_chat_thread').select('id, workspace_id, site_id').in('state', ['agent', 'waiting']).is('answering_at', null).lt('last_at', before(2 * 60_000)).gt('last_at', before(DAY)).order('last_at', { ascending: false }).limit(200)), async (r) => {
    const { data } = await db.from('site_chat_message').select('author').eq('thread_id', r.id).neq('author', 'note').order('id', { ascending: false }).limit(1)
    if (((data ?? []) as Array<{ author: string }>)[0]?.author !== 'visitor') return
    const did = await (deps.answer ?? answerThread)(db, { siteId: r.site_id, workspaceId: r.workspace_id, threadId: r.id })
    if (did === 'answered' || did === 'asked') out.answered++
    if (did !== 'nothing') return
    // Where only people answer: a message that was kept, and then reached nobody.
    const [site, t] = [await siteById(db, r.site_id), await getThread(db, r.workspace_id, r.id)]
    const last = t && (await messagesOf(db, t, { limit: 1 }))[0]
    if (site?.answers === 'people' && t?.state === 'agent' && !t.trial && last?.author === 'visitor') await putToPeople(db, site, t, { question: cut(last.body.replace(/\s+/g, ' '), 200) || 'They sent a photo', note: null, options: [] })
  })

  const waiting = await rows<Ref & { need_since: string }>(db.from('site_chat_thread').select('id, workspace_id, site_id, need_since').eq('state', 'waiting').eq('trial', false).is('emailed_at', null).lt('need_since', before(dueIn.remind)).order('need_since').limit(200))
  await each(waiting, async (r) => {
    const who = { threadId: r.id, workspaceId: r.workspace_id, since: r.need_since }
    if (await (deps.remind ?? remind)(db, who)) out.reminded++
    if (r.need_since < before(dueIn.email) && (await (deps.email ?? emailOwner)(db, who))) out.emailed++
  })

  const quiet = async (state: string, ms: number) =>
    each(await rows(db.from('site_chat_thread').select('id, workspace_id, site_id').eq('state', state).lt('last_at', before(ms)).limit(500)), async (r) => {
      if (!(await updateThread(db, ref(r), { state: 'finished', finished_at: new Date(now).toISOString(), finished_why: 'quiet', need: null, need_since: null }, { state }))) return
      await settleNotices(db, ref(r))
      out.quiet++
    })
  await quiet('agent', DAY)
  await quiet('person', 7 * DAY)

  // Kept only as long as its owner said, unless they left their name.
  for (const site of [...(await sitesWhere(db, 'on')), ...(await sitesWhere(db, 'off')), ...(await sitesWhere(db, 'setup'))]) {
    const old = await rows(db.from('site_chat_thread').select('id, workspace_id, site_id').eq('site_id', site.id).is('contact_id', null).is('visitor_name', null).eq('trial', false).lt('last_at', before(site.keepDays * DAY)).limit(200))
    const tries = await rows(db.from('site_chat_thread').select('id, workspace_id, site_id').eq('site_id', site.id).eq('trial', true).lt('last_at', before(DAY)).limit(200))
    await each([...old, ...tries], async (r) => {
      await settleNotices(db, ref(r))
      await deleteThreads(db, [ref(r)])
      out.deleted++
    })
  }
  await db.from('site_chat_hit').delete().lt('window_start', before(2 * DAY))
  await db.from('site_chat_block').delete().lt('until', new Date(now).toISOString())
  return out
}

export function goneMail(site: Pick<SiteChat, 'look' | 'origins'>): OwnerEmail {
  return {
    subject: 'The chat is gone from your website',
    title: 'The chat is gone from your website',
    paragraphs: ['Your website’s pages don’t have its line any more, so nobody can write to you there. Most often a new version of the website left it out.', 'The chats you have are kept.'],
    button: { label: 'Put it back', url: `${appUrl()}/account?page=website&tab=chat` },
    also: { label: 'Show me the page', url: site.origins[0] ?? appUrl() },
    foot: ['You get this once.'],
  }
}

/** Once an hour: pages older than a day are read again, and a button nobody has asked for in a day is looked for. */
export async function lookPass(db: Db, deps: { read?: typeof readSite; fetchPage?: typeof fetchPublic; send?: typeof sendEmail; emailOf?: (id: string) => Promise<string | null>; on?: (ws: string) => boolean; now?: () => number } = {}): Promise<{ read: number; gone: number }> {
  const now = (deps.now ?? Date.now)()
  const at = new Date(now).toISOString()
  const out = { read: 0, gone: 0 }
  // A chat that isn’t on still has its line looked for, where that line counts the visitors.
  const counted = [...(await sitesWhere(db, 'off')), ...(await sitesWhere(db, 'setup'))].filter((s) => s.counting)
  for (const site of [...(await sitesWhere(db, 'on')), ...counted].filter((s) => (deps.on ?? siteChatOn)(s.workspaceId))) {
    try {
      const home = site.origins[0]
      if (!home) continue
      if (!site.pagesReadAt || now - Date.parse(site.pagesReadAt) > DAY) {
        const got = await (deps.read ?? readSite)(home)
        // Half a website is not a website: a page that fails to load today keeps what it said yesterday.
        if (got && got.pages.length * 2 >= (await pagesOf(db, site.id)).length) {
          await savePages(db, site, got.pages, at)
          await updateSite(db, site.workspaceId, { other_chat: got.otherChat })
          out.read++
        }
      }
      if (!site.seenAt || site.toldGoneAt || now - Date.parse(site.seenAt) < DAY) continue
      const page = await (deps.fetchPage ?? fetchPublic)(home)
      // A page that doesn't open says nothing; a script loaded by another script can't be seen here.
      if (!page?.text || page.text.includes(site.key) || /googletagmanager\.com|\/_next\/static\//.test(page.text)) continue
      if (!site.goneAt) await updateSite(db, site.workspaceId, { gone_at: at })
      else if (site.state === 'on' && now - Date.parse(site.goneAt) > 20 * 3_600_000) {
        await updateSite(db, site.workspaceId, { told_gone_at: at })
        const to = await (deps.emailOf ?? (async (id) => (await db.auth.admin.getUserById(id)).data.user?.email ?? null))((await withOwnerHere(db, site)).createdBy)
        const m = goneMail(site)
        if (to) await (deps.send ?? sendEmail)({ to, subject: m.subject, html: emailHtml(m), text: emailText(m) }, { idempotencyKey: `site-chat-gone:${site.id}:${site.goneAt}` })
        out.gone++
      }
    } catch (err) {
      console.error(`[site-chat] site=${site.id} was not looked at:`, err instanceof Error ? err.message : err)
    }
  }
  return out
}

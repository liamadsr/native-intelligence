/**
 * A form that stopped sending. After three times its usual gap its page is
 * looked at, and the owner hears of it only when the line that sends the copy
 * is really gone: a slow week is not a broken form. Under five entries there
 * is no usual gap, so nothing is checked. One email per time it goes quiet.
 *
 * Only a form whose copy is sent from the website's own page can be looked at
 * from outside. One in Typeform, Framer or Jotform can't, so nothing is said.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import { sendEmail } from '@/lib/email'
import { emailHtml, emailText, type OwnerEmail } from '@/lib/email/owner-email'
import { fetchPublic } from '@/lib/website/fetch'
import { hashCode, FORM_LINK_RE } from './link'
import { getKeep, updateForm } from './store'
import type { WebsiteForm } from './types'

const DAY = 86_400_000
export const QUIET_AFTER = 5
/** Looked at again no sooner than this. */
const AGAIN_MS = DAY

/** The usual time between entries, newest first; null under five. A day at least: a busy hour is not a pace. */
export function usualGap(times: readonly number[]): number | null {
  if (times.length < QUIET_AFTER) return null
  return Math.max(DAY, (Math.max(...times) - Math.min(...times)) / (times.length - 1))
}
export const isQuiet = (times: readonly number[], now: number): boolean => {
  const gap = usualGap(times)
  return gap !== null && now - Math.max(...times) > 3 * gap
}

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** "two a week", as a person would say it. */
export function usualWords(times: readonly number[]): string | null {
  const gap = usualGap(times)
  if (gap === null) return null
  const say = (n: number) => COUNT[Math.round(n)] ?? String(Math.round(n))
  const perWeek = (7 * DAY) / gap
  if (perWeek >= 6.5) return 'one a day or more'
  if (perWeek >= 0.75) return `${say(perWeek)} a week`
  return `${say(Math.max(1, (30 * DAY) / gap))} a month`
}

const SCRIPTS_READ = 40
/** Every script a page loads or preloads, from any address: a website may keep its own on another. Pure. */
export function allScripts(html: string, pageUrl: string): string[] {
  const out = new Set<string>()
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    if (/^<link/i.test(tag) && !/modulepreload|\bas\s*=\s*["']?script/i.test(tag)) continue
    const src = /\b(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (!src) continue
    try {
      const url = new URL(src, pageUrl)
      if (url.protocol === 'https:') out.add(url.toString())
    } catch {
      // Not a URL.
    }
  }
  return [...out]
}

export type LineLook = 'there' | 'gone' | 'unknown'
/**
 * Whether the page still sends copies to this form's link. `gone` only when the
 * page was read, still has a form, and so was every script it loads: one that couldn't be read says nothing.
 */
export async function lookForLine(pageUrl: string, isIts: (text: string) => boolean, deps: { fetchImpl?: typeof fetch } = {}): Promise<LineLook> {
  const page = await fetchPublic(pageUrl, { fetchImpl: deps.fetchImpl })
  if (!page?.text) return 'unknown'
  if (isIts(page.text)) return 'there'
  const scripts = allScripts(page.text, page.url)
  // Without a form it may be a notice shown for now; past the cap there is more than was read.
  let all = /<(?:form|input|textarea)\b/i.test(page.text) && scripts.length <= SCRIPTS_READ
  for (const src of scripts.slice(0, SCRIPTS_READ)) {
    const js = await fetchPublic(src, { fetchImpl: deps.fetchImpl, maxBytes: 3_000_000 })
    if (js?.text == null) all = false
    else if (isIts(js.text)) return 'there'
  }
  return all ? 'gone' : 'unknown'
}
export const carriesLink = (linkHash: string) => (text: string): boolean => [...text.matchAll(FORM_LINK_RE)].some((m) => hashCode(m[1]) === linkHash)

const date = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
/** "Find Us form": what the form is called, with "form" once. */
const called = (name: string) => (/\bform$/i.test(name) ? name : `${name} form`)

export function quietEmail(form: Pick<WebsiteForm, 'name' | 'lastEntryAt'>, usual: string, siteUrl: string): OwnerEmail {
  const since = form.lastEntryAt ? date(form.lastEntryAt) : null
  return {
    subject: `Nothing has come through your ${called(form.name)}${since ? ` since ${since}` : ''}`,
    title: `Your ${called(form.name)} went quiet`,
    paragraphs: [
      `You usually get ${usual}. Your agent looked, and the line that sends you a copy is gone from the page. That happens when somebody changes the page.`,
      `Visitors can still send the form.${since ? ` Look in your email for anything sent since ${since}.` : ''}`,
    ],
    button: { label: 'Put it back', url: `${appUrl()}/account?page=website` },
    also: { label: 'See your website', url: siteUrl },
    foot: ['Nothing on your website changes until you say yes.'],
  }
}

export interface QuietDeps {
  look?: typeof lookForLine
  send?: typeof sendEmail
  /** The person's sign-in address. */
  emailOf?: (userId: string) => Promise<string | null>
  now?: () => number
}

type Row = { id: string; workspace_id: string; created_by: string; name: string; page_url: string; link_hash: string; last_entry_at: string; looked_at: string | null; gone_at: string | null; told_at: string | null }

/** One pass over the forms that may have gone quiet. */
export async function quietPass(db: SupabaseClient, deps: QuietDeps = {}): Promise<{ looked: number; told: number }> {
  const now = (deps.now ?? Date.now)()
  const out = { looked: 0, told: 0 }
  const { data, error } = await db
    .from('website_form')
    .select('id, workspace_id, created_by, name, page_url, link_hash, last_entry_at, looked_at, gone_at, told_at')
    .eq('state', 'working')
    .in('maker', ['code', 'line'])
    .gte('entries', QUIET_AFTER)
    .not('page_url', 'is', null)
    .lt('last_entry_at', new Date(now - 3 * DAY).toISOString())
    .or(`looked_at.is.null,looked_at.lt.${new Date(now - AGAIN_MS).toISOString()}`)
    .order('looked_at', { ascending: true, nullsFirst: true })
    .limit(50)
  if (error) throw new Error(`website_form read failed: ${error.message}`)
  for (const form of (data ?? []) as Row[]) {
    try {
      const { data: rows, error: failed } = await db.from('website_form_entry').select('received_at').eq('form_id', form.id).eq('test', false).order('received_at', { ascending: false }).limit(50)
      if (failed) throw new Error(failed.message)
      const times = ((rows ?? []) as Array<{ received_at: string }>).map((r) => Date.parse(r.received_at))
      if (!isQuiet(times, now)) continue
      out.looked++
      const seen = await (deps.look ?? lookForLine)(form.page_url, carriesLink(form.link_hash))
      const at = new Date(now).toISOString()
      if (seen !== 'gone') {
        await updateForm(db, form.workspace_id, form.id, { looked_at: at, ...(seen === 'there' ? { gone_at: null, told_at: null } : {}) })
        continue
      }
      // Told already: looked at again only to see it is back.
      if (form.told_at) {
        await updateForm(db, form.workspace_id, form.id, { looked_at: at })
        continue
      }
      // Two looks a day apart: a page caught while it was being changed is not gone.
      if (!form.gone_at) {
        await updateForm(db, form.workspace_id, form.id, { looked_at: at, gone_at: at })
        continue
      }
      // Claimed before it is sent, so two passes never send two.
      const { data: mine } = await db.from('website_form').update({ told_at: at, looked_at: at }).eq('id', form.id).is('told_at', null).select('id')
      if (!((mine ?? []) as unknown[]).length) continue
      const to = await (deps.emailOf ?? (async (id) => (await db.auth.admin.getUserById(id)).data.user?.email ?? null))(form.created_by)
      const keep = await getKeep(db, form.workspace_id)
      const sent = to ? await (deps.send ?? sendEmail)({ to, ...message(quietEmail({ name: form.name, lastEntryAt: form.last_entry_at }, usualWords(times)!, keep?.url ?? form.page_url)) }, { idempotencyKey: `website-form-quiet:${form.id}:${form.last_entry_at}` }) : null
      if (sent && !sent.error) out.told++
      else await updateForm(db, form.workspace_id, form.id, { told_at: null })
    } catch (err) {
      console.error(`[website-forms] form=${form.id} was not looked at:`, err instanceof Error ? err.message : err)
    }
  }
  return out
}
const message = (m: OwnerEmail) => ({ subject: m.subject, html: emailHtml(m), text: emailText(m) })

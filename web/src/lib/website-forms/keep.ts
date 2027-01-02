/**
 * The Website page of a business that keeps its own website: what it shows
 * and what its buttons do. An owner or admin changes it; a change to the
 * website's own code is its connector's, and waits for their yes, exactly as
 * by text (src/lib/website). Server only.
 */
import { isPutOn, isTakeOff } from '@/lib/site-chat/code'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { linkUrl } from '@/lib/booking-links/links'
import { listLinks } from '@/lib/booking-links/store'
import type { BookingLink } from '@/lib/booking-links/types'
import { countWebQuotesSince } from '@/lib/customers/intake-key'
import { zonedTimeToUtc } from '@/lib/flows/schedule'
import { appOrigin } from '@/lib/twilio/config'
import { KIND_WORDS, SUBMIT_WORDS } from '@/lib/website/brief'
import { formPagePath } from '@/lib/website/deploy'
import { reconcileOpenChange } from '@/lib/website/reconcile'
import { CHANGES_SHOWN, MANAGES_SITE, roleOf, startEdit, startUndo, startWiring, type Outcome, type StartDeps } from '@/lib/website/start'
import { getLiveSite, getOpenChange, liveWirings, recentChanges } from '@/lib/website/store'
import { FRAMEWORK_LABEL, HOST_LABEL, type FormCandidate, type WebsiteChange, type WebsiteSite } from '@/lib/website/types'
import { disconnectForms, isTakeAllOff, TAKE_OFF } from './code'
import { formLink, hashCode } from './link'
import { lookAtWebsite } from './look'
import { readFormMail, pickFormMail, type MailDeps } from './mail'
import { readPerson } from './questions'
import { usualWords } from './quiet'
import { addForm, codeOf, countEntries, countLost, FORMS_MAX, getForm, getKeep, listForms, recentEntries, saveKeep, updateForm } from './store'
import { LINK_MAKERS, MAKER_LABEL, PARTS, type ChangeCard, type ChangedView, type CodeFormView, type CodeView, type FormView, type KeepAction, type KeepView, type LinkMaker, type OlderFormView, type WebsiteForm, type WebsiteLook } from './types'

type Svc = SupabaseClient
type Who = { userId: string; workspaceId: string }

/** The booking button's request, its first line how it is known again. */
const BUTTON = 'Add a “Book a time” button to my website.'
const buttonRequest = (url: string) => `${BUTTON}\nIt opens my booking page, ${url}. Put it in the header and on the front page, in the website’s own button style.`
const isButton = (c: Pick<WebsiteChange, 'kind' | 'request'>) => c.kind === 'edit' && c.request.startsWith(BUTTON)

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "The contact form", from the code's own guess of what it is. */
const formName = (f: Pick<FormCandidate, 'kind'>) => `The ${KIND_WORDS[f.kind]}`

// ── What the page shows ──────────────────────────────────────────────────────

async function monthStart(db: Svc, who: Who, now: number): Promise<string> {
  const { timeZone } = await readMemberTimeZone(db, who)
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number)
  return zonedTimeToUtc(y, m, 1, 0, 0, timeZone).toISOString()
}

async function formView(db: Svc, f: WebsiteForm, since: string, manages: boolean): Promise<FormView> {
  const [thisMonth, lost, times, tests] = await Promise.all([
    countEntries(db, f.id, since, { test: false }),
    countLost(db, f.id, since),
    recentEntries(db, f.workspaceId, f.id, { test: false, limit: 50 }),
    recentEntries(db, f.workspaceId, f.id, { test: true, limit: 1 }),
  ])
  // What the owner checks: their own test, else the first entry that came.
  const shown = tests[0] ?? times.find((e) => e.state !== 'new' && e.state !== 'reading')
  let test: FormView['test'] = null
  // Somebody's name and number: for whoever checks the reading.
  if (manages && shown && f.questions) {
    const person = readPerson(shown.answers, f.questions)
    test = {
      at: shown.receivedAt,
      mine: shown.test,
      read: PARTS.map((part) => ({ part, value: person[part], question: f.questions?.[part] || null })),
      // Every question the form was seen to ask: one entry may leave some empty.
      questions: [...new Set([shown, ...tests, ...times.slice(0, 20)].flatMap((e) => e.answers.map((a) => a.q)))].slice(0, 60),
    }
  }
  return {
    id: f.id,
    name: f.name,
    maker: f.maker,
    state: f.state as FormView['state'],
    // Two looks agreed (./quiet.ts): one alone may be a page caught half changed.
    gone: f.state === 'working' && !!f.goneAt && !!f.toldAt,
    lastEntryAt: f.lastEntryAt,
    thisMonth,
    lost,
    usual: usualWords(times.map((e) => Date.parse(e.receivedAt))),
    pageUrl: f.pageUrl,
    test,
    checked: !!f.questionsCheckedAt,
  }
}

/** The quote form connected the older way, whose key still works. */
async function olderForm(db: Svc, site: WebsiteSite | null, workspaceId: string, since: string): Promise<OlderFormView | null> {
  const { data, error } = await db.from('quote_intake_key').select('last_used_at').eq('workspace_id', workspaceId).is('revoked_at', null).limit(1)
  if (error) throw new Error(`quote_intake_key read failed: ${error.message}`)
  const key = ((data ?? []) as Array<{ last_used_at: string | null }>)[0]
  // A key nobody has used is a link that was made, not a form that works.
  if (!key?.last_used_at) return null
  const count = await countWebQuotesSince(db, workspaceId, since)
  const wired = site && liveWirings(site).find((w) => w.intake === 'quote')
  const found = wired?.formPath ? site?.inspection?.forms.find((f) => f.path === wired.formPath) : null
  return { name: found ? formName(found) : 'Your quote form', lastAt: key.last_used_at, thisMonth: count }
}

function codeView(site: WebsiteSite, who: Who, forms: readonly WebsiteForm[], open: WebsiteChange | null): CodeView {
  const inspection = site.inspection
  const wired = liveWirings(site)
  const mine = (path: string) => forms.find((f) => f.maker === 'code' && f.filePath === path)
  let waiting = open?.kind === 'wire_form'
  const rows: CodeFormView[] = (inspection?.forms ?? []).slice(0, 8).map((f) => {
    const connected = f.submits === 'dial8' || wired.some((w) => w.formPath === f.path) || (mine(f.path) && mine(f.path)?.state !== 'making')
    const inThis = !connected && open?.kind === 'wire_form' && open.formPath === f.path
    const base = { path: f.path, name: formName(f) }
    if (connected) return { ...base, line: 'Connected', state: 'connected' as const }
    if (inThis) return { ...base, line: `It ${SUBMIT_WORDS[f.submits]}. The change above adds Leads.`, state: 'open' as const }
    if (waiting) {
      // One change at a time: the first of the others is next.
      waiting = false
      return { ...base, line: 'Next, once the change above is online', state: 'next' as const }
    }
    return { ...base, line: `It ${SUBMIT_WORDS[f.submits]}.`, state: 'free' as const }
  })
  // Two of a kind are told apart by where they are.
  for (const r of rows) if (rows.filter((o) => o.name === r.name).length > 1) r.name = `${r.name} on ${formPagePath(site.framework, r.path) ?? r.path}`
  return {
    repo: site.repoFullName,
    about: inspection ? `Made with ${FRAMEWORK_LABEL[inspection.framework]}${inspection.host !== 'unknown' ? ` and hosted on ${HOST_LABEL[inspection.host]}` : ''}` : '',
    forms: rows,
    yours: site.connectedBy === who.userId,
  }
}

async function changeCard(db: Svc, who: Who, site: WebsiteSite, change: WebsiteChange): Promise<ChangeCard> {
  const form = change.formPath ? site.inspection?.forms.find((f) => f.path === change.formPath) : null
  const kind: ChangeCard['kind'] = change.kind === 'wire_form' ? 'form' : change.kind === 'revert' ? 'undo' : isButton(change) ? 'button' : isTakeAllOff(change.request) ? 'off' : isPutOn(change.request) ? 'chat' : isTakeOff(change.request) ? 'chat_off' : 'edit'
  let card: string | null = null
  let context: { outside?: string[]; unchecked?: boolean } | null = null
  if (change.approvalId) {
    const { data, error } = await db.from('tool_approval').select('card_id, user_id, status, context').eq('id', change.approvalId).eq('workspace_id', who.workspaceId).maybeSingle()
    if (error) throw new Error(`tool_approval read failed: ${error.message}`)
    const row = data as { card_id: string | null; user_id: string; status: string; context: { website?: { outside?: string[]; unchecked?: boolean } } | null } | null
    context = row?.context?.website ?? null
    if (row?.status === 'pending' && row.user_id === who.userId) card = row.card_id
  }
  const said = change.summary ?? null
  return {
    id: change.id,
    kind,
    form: change.wiringIntake?.kind === 'link' ? change.wiringIntake.formId : null,
    state: change.state as ChangeCard['state'],
    card,
    now: kind === 'form' && form ? `Your ${KIND_WORDS[form.kind]} ${SUBMIT_WORDS[form.submits]}` : kind === 'button' ? 'Your website has no way to book' : null,
    next: said ?? (kind === 'form' ? 'The same, and a copy lands in Leads' : kind === 'button' ? 'A “Book a time” button that opens your booking page' : kind === 'off' ? 'What your agent added is off' : kind === 'chat' ? 'A chat button on every page' : kind === 'chat_off' ? 'The chat button is gone' : change.request.split('\n')[0].slice(0, 200)),
    previewUrl: change.previewUrl,
    prUrl: change.prUrl,
    warn: [context?.outside?.length ? `It adds links to ${context.outside.join(', ')}.` : '', context?.unchecked ? 'It was too big to check every file for outside links.' : ''].filter(Boolean).join(' ') || null,
  }
}

function changedTitle(c: WebsiteChange, site: WebsiteSite): string {
  if (c.kind === 'wire_form') return `${formName(site.inspection?.forms.find((f) => f.path === c.formPath) ?? { kind: c.formKind ?? 'other' })} sends a copy here`
  if (isButton(c)) return 'The “Book a time” button'
  if (isPutOn(c.request)) return 'The chat is on your website'
  if (isTakeOff(c.request)) return 'The chat is off your website'
  return c.summary ?? c.request.split('\n')[0].slice(0, 160)
}

/** The booking page a website's button opens: the business's own link before a person's, the oldest first. */
function bookingLinkOf(links: readonly BookingLink[]): { link: BookingLink; url: string } | null {
  const usable = links.flatMap((link) => (linkUrl(appOrigin(), link) ? [{ link, url: linkUrl(appOrigin(), link)! }] : []))
  return usable.find(({ link }) => link.hostMode !== 'one') ?? usable[0] ?? null
}

/** The look a site connected by its code has before anyone looked at it. */
const lookOf = (site: WebsiteSite): WebsiteLook => ({ name: '', madeWith: site.framework && site.framework !== 'unknown' ? FRAMEWORK_LABEL[site.framework] : null, frame: false, shop: false, blog: false, forms: [] })

export async function keepView(db: Svc, who: Who, opts: { github: boolean; now?: number }): Promise<KeepView> {
  const now = opts.now ?? Date.now()
  const [keep, all, site, role, since, links] = await Promise.all([getKeep(db, who.workspaceId), listForms(db, who.workspaceId), getLiveSite(db, who.workspaceId), roleOf(db, who), monthStart(db, who, now), listLinks(db, { workspaceId: who.workspaceId, activeOnly: true })])
  const github = site && (!site.provider || site.provider === 'github') ? site : null
  const found = github ? await getOpenChange(db, who.workspaceId, github.id) : null
  const open = found ? await reconcileOpenChange(db, found).catch(() => found) : null
  const changes = github ? await recentChanges(db, who.workspaceId, github.id, CHANGES_SHOWN) : []
  // A form whose change came to nothing has no line on the website, and never had one.
  const making = open?.wiringIntake?.kind === 'link' ? open.wiringIntake.formId : null
  const lost = all.filter((f) => f.state === 'making' && f.id !== making && now - Date.parse(f.createdAt) > 86_400_000)
  await Promise.all(lost.map((f) => updateForm(db, who.workspaceId, f.id, { state: 'removed' }).catch(() => undefined)))
  const forms = all.filter((f) => f.state !== 'making')

  const undone = new Set(changes.filter((c) => c.kind === 'revert' && c.mergedAt).map((c) => c.revertsChangeId))
  const live = changes.filter((c) => c.mergedAt && c.kind !== 'revert' && !undone.has(c.id))
  const booking = bookingLinkOf(links)
  const url = keep?.url ?? github?.siteUrl ?? null
  const [views, older, change] = await Promise.all([Promise.all(forms.map((f) => formView(db, f, since, MANAGES_SITE.has(role ?? '')))), olderForm(db, github, who.workspaceId, since), open && github ? changeCard(db, who, github, open) : null])
  const last = !open ? changes[0] : null
  return {
    site: url ? { url, host: new URL(url).hostname, look: keep?.look ?? lookOf(github!), kept: !!keep } : null,
    canChange: MANAGES_SITE.has(role ?? ''),
    forms: views,
    older,
    github: opts.github,
    code: github ? codeView(github, who, all, open) : null,
    change,
    failed: last?.state === 'failed' ? (last.mergedAt ? 'The change was saved on GitHub, but your website’s host couldn’t put it online. Your website shows the version from before.' : 'The last change didn’t work, and nothing on your website changed. You can start it again.') : null,
    changed: live.map((c): ChangedView => ({ id: c.id, at: c.mergedAt!, title: github ? changedTitle(c, github) : '', undo: !open && github?.connectedBy === who.userId })),
    booking: booking ? { url: booking.url, title: booking.link.title, on: open && isButton(open) ? 'open' : live.some((c) => isButton(c) && c.state !== 'failed') ? 'site' : null } : null,
  }
}

// ── What its buttons do ──────────────────────────────────────────────────────

export interface KeepDeps extends MailDeps {
  start?: StartDeps
  look?: typeof lookAtWebsite
}
export type KeepOutcome = { ok: true; form?: string; link?: string } | { ok: false; status: number; words: string } | { ok: false; outcome: Outcome }

const no = (status: number, words: string): KeepOutcome => ({ ok: false, status, words })
const GONE = no(404, 'That form isn’t on the list any more.')
const started = (out: Outcome, form?: string): KeepOutcome => (out.success ? { ok: true, ...(form ? { form } : {}) } : { ok: false, outcome: out })
const words = (v: string, max: number) => v.replace(/\s+/g, ' ').trim().slice(0, max)

export async function keepAct(db: Svc, who: Who, action: KeepAction, deps: KeepDeps = {}): Promise<KeepOutcome> {
  if (!MANAGES_SITE.has((await roleOf(db, who)) ?? '')) return no(403, 'Only an owner or admin of the workspace connects its website.')
  const formOf = (id: string) => getForm(db, who.workspaceId, id)
  switch (action.do) {
    case 'look': {
      const got = await (deps.look ?? lookAtWebsite)(action.url)
      if (!got.ok) return got.why === 'address' ? no(400, 'That isn’t a website address (for example fernhillflowers.com).') : no(422, 'Your agent couldn’t open that website just now. Check the address, or try again in a minute.')
      // A front page behind a very long address is kept by its host.
      await saveKeep(db, who.workspaceId, who.userId, got.url.length > 300 ? new URL(got.url).origin : got.url, got.look)
      return { ok: true }
    }
    case 'connect_link': {
      if (!(LINK_MAKERS as readonly string[]).includes(action.maker)) return no(400, 'Pick the tool your form is made with.')
      if ((await listForms(db, who.workspaceId)).length >= FORMS_MAX) return no(409, `You have ${FORMS_MAX} forms connected, which is the most. Remove one first.`)
      const { form, code } = await addForm(db, { workspaceId: who.workspaceId, createdBy: who.userId, name: words(action.name ?? '', 120) || (action.maker === 'other' ? 'Your form' : `Your ${MAKER_LABEL[action.maker]} form`), maker: action.maker, pageUrl: action.page ?? null })
      return { ok: true, form: form.id, link: formLink(appOrigin(), code) }
    }
    case 'link': {
      const form = await formOf(action.form)
      if (!form || !(LINK_MAKERS as readonly string[]).includes(form.maker)) return GONE
      const code = await codeOf(db, who.workspaceId, form.id)
      return code ? { ok: true, form: form.id, link: formLink(appOrigin(), code) } : GONE
    }
    case 'maker': {
      const form = await formOf(action.form)
      if (!form || !(LINK_MAKERS as readonly string[]).includes(form.maker)) return GONE
      const given = (m: LinkMaker) => (m === 'other' ? 'Your form' : `Your ${MAKER_LABEL[m]} form`)
      await updateForm(db, who.workspaceId, form.id, { maker: action.maker, ...(form.name === given(form.maker as LinkMaker) ? { name: given(action.maker) } : {}) })
      return { ok: true, form: form.id }
    }
    case 'match': {
      const form = await formOf(action.form)
      if (!form) return GONE
      const asked = new Set((await recentEntries(db, who.workspaceId, form.id, { limit: 20 })).flatMap((e) => e.answers.map((a) => a.q)))
      if (!(PARTS as readonly string[]).includes(action.part) || (action.question !== null && !asked.has(action.question))) return no(400, 'Pick one of the form’s own questions.')
      const questions = { ...form.questions }
      // One question is one thing: picked for the phone, it is no longer the name.
      for (const p of PARTS) if (p === action.part || questions[p] === action.question) delete questions[p]
      questions[action.part] = action.question ?? ''
      await updateForm(db, who.workspaceId, form.id, { questions })
      return { ok: true, form: form.id }
    }
    case 'looks_right':
    case 'rename':
    case 'stop':
    case 'start':
    case 'remove': {
      const form = await formOf(action.form)
      if (!form) return GONE
      if (action.do === 'rename' && !words(action.name, 120)) return no(400, 'Give the form a name.')
      await updateForm(
        db,
        who.workspaceId,
        form.id,
        action.do === 'rename'
          ? { name: words(action.name, 120) }
          : action.do === 'looks_right'
            ? { questions_checked_at: new Date().toISOString() }
            : action.do === 'start'
              ? { state: form.lastEntryAt || form.lastTestAt ? 'working' : 'waiting' }
              : { state: action.do === 'stop' ? 'stopped' : 'removed' },
      )
      return { ok: true, form: form.id }
    }
    case 'connect_code': {
      const site = await getLiveSite(db, who.workspaceId)
      const found = site?.inspection?.forms.find((f) => f.path === action.path)
      if (!found) return no(404, 'That form isn’t in your website’s code any more. Pick the repository again to read it.')
      let made: string | undefined
      const out = await startWiring(
        db,
        who,
        {
          formPath: found.path,
          link: {
            make: async (form, origins) => {
              const { form: row, code } = await addForm(db, { workspaceId: who.workspaceId, createdBy: who.userId, name: formName(form), maker: 'code', state: 'making', filePath: form.path, allowedOrigins: origins })
              made = row.id
              return { formId: row.id, link: formLink(appOrigin(), code), hash: hashCode(code) }
            },
            drop: (id) => updateForm(db, who.workspaceId, id, { state: 'removed' }),
          },
        },
        deps.start,
      )
      return started(out, made)
    }
    case 'put_back': {
      const form = await formOf(action.form)
      const code = form && (await codeOf(db, who.workspaceId, form.id))
      if (!form || form.maker !== 'code' || !form.filePath || !code) return GONE
      // The same link again, so the form keeps its name, its count and its questions.
      const out = await startWiring(db, who, { formPath: form.filePath, link: { again: true, make: async () => ({ formId: form.id, link: formLink(appOrigin(), code), hash: hashCode(code) }), drop: async () => undefined } }, deps.start)
      return started(out, form.id)
    }
    case 'button': {
      const booking = bookingLinkOf(await listLinks(db, { workspaceId: who.workspaceId, activeOnly: true }))
      if (!booking) return no(409, 'You have no booking page yet. Make one in Calendar first.')
      return started(await startEdit(db, who, { request: buttonRequest(booking.url) }, deps.start))
    }
    case 'undo':
      return started(await startUndo(db, who, { changeId: action.change }, deps.start))
    case 'use_email': {
      const form = await pickFormMail(db, who, action.message, 'Your form, by email', deps)
      return form ? { ok: true, form: form.id } : no(422, 'Your agent can’t find a name with an email or phone number in that one. Pick another.')
    }
    case 'disconnect': {
      const site = await getLiveSite(db, who.workspaceId)
      const code = site && (!site.provider || site.provider === 'github') ? site : null
      const changes = code ? await recentChanges(db, who.workspaceId, code.id, CHANGES_SHOWN) : []
      const undone = new Set(changes.filter((c) => c.kind === 'revert' && c.mergedAt).map((c) => c.revertsChangeId))
      const added = (!!code && liveWirings(code).length > 0) || (await listForms(db, who.workspaceId)).some((f) => f.maker === 'code' && f.state !== 'making') || changes.some((c) => (isButton(c) || isPutOn(c.request)) && c.mergedAt && !undone.has(c.id))
      // What the agent put in the website's code comes off with a change of its own, on their yes.
      // Merged already, but the host couldn't put it online: there is nothing left to take out of the code.
      const off = isTakeAllOff(changes.find((c) => c.mergedAt)?.request ?? '')
      if (code && added && !off) {
        if (code.connectedBy !== who.userId) return no(409, 'Someone else connected your website’s code, so your agent can’t take its lines off for you. Open “Its code on GitHub”, pick the repository again to make it yours, then disconnect.')
        return started(await startEdit(db, who, { request: TAKE_OFF }, deps.start))
      }
      // A website of another kind keeps its own wiring, and so the older key.
      await disconnectForms(db, who.workspaceId, { key: !site || !!code })
      if (code) {
        const { error } = await db.from('website_site').update({ state: 'disconnected', updated_at: new Date().toISOString() }).eq('id', code.id).eq('workspace_id', who.workspaceId)
        if (error) throw new Error(`website_site disconnect failed: ${error.message}`)
      }
      return { ok: true }
    }
  }
}

/** The email they are about to pick, in the words the lead would have. */
export async function mailPreview(db: Svc, who: Who, rowId: string, deps: MailDeps = {}): Promise<string | null> {
  const read = await readFormMail(db, who, rowId, deps)
  if (!read) return null
  const { name, phone, email, message } = read.person
  return `${[name, phone ?? email].filter(Boolean).join(', ')}.${message ? ` ${capital(message.slice(0, 200))}` : ''}`
}

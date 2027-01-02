/**
 * Everything around the site audit's fix list, made up and in this process:
 * the database in memory, the website a real git repository (./git-site.ts),
 * and the coding run, the model and the yes card played by short functions.
 * The app's own code is what runs: the routes, the list, the website flow and
 * the audit's crawl. Import this file first: it sets the mocks.
 *
 * Background events wait in `events` until `settle()` runs them, in order, as
 * Inngest would.
 */
import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import type { runUtilityTask } from '@/lib/eve/utility/run-utility'
import { GitSite, ORIGIN, REPO } from './git-site'

type Row = Record<string, unknown>

const at = vi.hoisted(() => ({
  world: null as unknown as {
    db: unknown
    events: Array<{ name: string; data: Record<string, string> }>
    who: { userId: string; workspaceId: string }
    site: { visit: (...a: unknown[]) => Promise<unknown> }
    launch: (input: { changeId: string; request: string }) => Promise<unknown>
    approve: (a: unknown) => Promise<unknown>
    answer: (id: string, action: string) => Promise<unknown>
    model: (t: unknown) => Promise<unknown>
    github: boolean
    files: Array<{ attachmentId: string; fileName: string; snippet: string }>
  },
}))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => at.world.db }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => at.world.db }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspaceMember: async () => ({ user: { id: at.world.who.userId }, workspaceId: at.world.who.workspaceId, role: 'owner' }) }))
vi.mock('@/lib/inngest/client', async (original) => ({ ...(await original<object>()), inngest: { send: async (e: never) => void at.world.events.push(e), createFunction: () => ({}) } }))
vi.mock('@/lib/oauth/github-token', () => ({ storedGithubToken: async () => (at.world.github ? 'made-up-token' : null) }))
vi.mock('@/lib/chat/cloud-coding-tools', () => ({ startSiteCodingRun: async (_svc: unknown, _who: unknown, input: never) => at.world.launch(input) }))
vi.mock('@/lib/agent-run/request-run-cancel', () => ({ requestAgentRunCancel: async () => true }))
vi.mock('@/lib/safety/approvals', () => ({ createToolApproval: async (...a: unknown[]) => at.world.approve(a.at(-1)) }))
vi.mock('@/lib/attention/settle-card', () => ({ settleAttentionCard: async (_svc: unknown, _user: string, b: { id: string; action: string }) => Response.json(await at.world.answer(b.id, b.action)) }))
vi.mock('@/lib/chat/home-message-writer', () => ({ appendHomeMessage: async () => ({ written: true, conversationId: 'home' }) }))
vi.mock('@/lib/reach/route', () => ({ requestRoute: async () => undefined }))
vi.mock('@/lib/work/agent-paused', () => ({ isAgentPaused: async () => false }))
vi.mock('@/lib/environments/store', () => ({ listCloudEnvironments: async () => [], createCloudEnvironment: async () => ({ id: 'env-website', name: 'Website', shared: true }) }))
vi.mock('@/lib/eve/utility/run-utility', () => ({ runUtilityTask: async (t: unknown) => at.world.model(t) }))
vi.mock('@/lib/writing/review', () => ({ logRunUsage: async () => undefined }))
vi.mock('@/lib/drive/file-search', () => ({ searchUploadText: async (_svc: unknown, _who: unknown, word: string) => ({ hits: at.world.files.filter((f) => f.snippet.toLowerCase().includes(word)) }) }))
vi.mock('../../google/search-console', () => ({ getSearchConsolePerformance: async () => ({ rows: [] }) }))
vi.mock('../../audit/fetch', async (original) => ({ ...(await original<object>()), crawlFetch: (...a: unknown[]) => at.world.site.visit(...a) }))

export const OWNER = '00000000-0000-4000-8000-000000000001'
export const MATE = '00000000-0000-4000-8000-000000000002'
export const WS = '00000000-0000-4000-8000-0000000000aa'

export type Mode = 'github' | 'builder' | 'none' | 'other'

export class World {
  readonly site = new GitSite()
  readonly tables: Record<string, Row[]> = {}
  readonly events: Array<{ name: string; data: Record<string, string> }> = []
  readonly db
  who = { userId: OWNER, workspaceId: WS }
  github = true
  files: Array<{ attachmentId: string; fileName: string; snippet: string }> = []
  /** What was sent to the model, by kind. */
  readonly asked: Array<{ kind: string; message: string }> = []
  /** How the coding run goes: kinds it can't find, a stray commit, words of its own, something extra in each page it edits, or no pull request at all. */
  run: { cantFind?: string[]; stray?: boolean; ownWords?: boolean; fails?: boolean; extra?: string } = {}
  private waiting: string[] = []

  constructor(mode: Mode = 'github') {
    const open = (r: Row) => ['preparing', 'awaiting_yes', 'merging', 'deploying'].includes(String(r.state))
    const base = memoryDb(this.tables, {
      website_change: (a, b) => a.site_id === b.site_id && open(a) && open(b),
      seo_fix: (a, b) => !!a.change_id && a.change_id === b.change_id && a.kind === b.kind,
    })
    this.db = Object.assign(Object.create(base), { from: (table: string) => this.defaults(table, base.from(table)), rpc: (name: string, args: Row) => this.rpc(name, args) }) as typeof base
    this.tables.member = [{ id: 'm-owner', workspace_id: WS, user_id: OWNER, role: 'owner' }, { id: 'm-mate', workspace_id: WS, user_id: MATE, role: 'admin' }]
    this.tables.business_profile = [{ workspace_id: WS, owner_user_id: OWNER, business_name: 'Fernhill Flowers', customer_facts: null }]
    this.tables.website_site =
      mode === 'github' || mode === 'builder'
        ? [{ id: randomUUID(), workspace_id: WS, connected_by: OWNER, provider: mode === 'builder' ? 'wordpress' : 'github', repo_full_name: mode === 'builder' ? null : REPO, default_branch: 'main', site_url: ORIGIN, state: 'connected', framework: 'html', inspection: { host: 'vercel', framework: 'html', forms: [] }, created_at: new Date().toISOString() }]
        : []
    if (mode === 'other') this.tables.company = [{ workspace_id: WS, is_workspace_company: true, website: 'https://fernhill.example' }]
    at.world = this as never
    vi.stubGlobal('fetch', this.site.github)
  }

  end() {
    this.site.remove()
    vi.unstubAllGlobals()
  }

  /** The database's own defaults that the code reads back. */
  private defaults<Q>(table: string, q: Q): Q {
    if (table !== 'seo_fix') return q
    const insert = (q as { insert: (rows: Row[]) => unknown }).insert.bind(q)
    return Object.assign(q as object, { insert: (rows: Row[]) => insert(rows.map((f) => ({ misses: 0, diff: null, reason: null, commit_sha: null, look_again_at: null, moved_at: null, ...f }))) }) as Q
  }

  rows = (table: string) => (this.tables[table] ??= [])

  private async rpc(name: string, args: Row): Promise<{ data: Row[] | null; error: { message: string } | null }> {
    if (name === 'seo_audit_start') {
      const live = this.rows('seo_audit').find((a) => ['queued', 'running'].includes(String(a.status)))
      if (live) return { data: [{ outcome: 'live', audit_id: live.id }], error: null }
      const row = { id: randomUUID(), workspace_id: args.p_workspace, started_by: args.p_started_by, start_url: args.p_start_url, origin: args.p_origin, max_pages: args.p_max_pages, status: 'queued', phase: 'discovery', pages_crawled: 0, pages_queued: 0, critical_count: 0, warning_count: 0, info_count: 0, created_at: new Date().toISOString(), started_at: null, completed_at: null, error_code: null, error_detail: null }
      this.rows('seo_audit').push(row)
      return { data: [{ outcome: 'started', audit_id: row.id }], error: null }
    }
    if (name === 'seo_audit_issue_summary') {
      const by = new Map<string, Row[]>()
      for (const i of this.rows('seo_audit_issue')) if (i.audit_id === args.p_audit) by.set(String(i.issue_type), [...(by.get(String(i.issue_type)) ?? []), i])
      return { data: [...by].map(([issue_type, rows]) => ({ issue_type, issue_count: rows.length, page_count: new Set(rows.map((r) => r.page_url)).size })), error: null }
    }
    return { data: null, error: { message: `no function ${name} in these tests` } }
  }

  // ── The audit ──────────────────────────────────────────────────────────────

  /** Customers' messages, for the questions check. */
  say(person: string, ...texts: string[]) {
    const guest = { id: randomUUID(), workspace_id: WS, preset: 'customer', state: 'active', name: person, updated_at: new Date().toISOString() }
    const talk = { id: randomUUID(), agent_guest_id: guest.id }
    this.rows('agent_guest').push(guest)
    this.rows('chat_conversations').push(talk)
    for (const text of texts) this.rows('chat_messages').push({ id: randomUUID(), conversation_id: talk.id, role: 'user', ui_message: { parts: [{ type: 'text', text }] }, created_at: new Date().toISOString() })
  }

  /** Run a check of the website as its background lane does. `pace` waits between its steps. */
  async audit(id?: string, pace: () => Promise<void> = async () => undefined): Promise<string> {
    const { MemoryAuditStore } = await import('../../audit/__tests__/memory-store')
    const { runDiscovery, runCrawlChunk, finalizeAudit, AuditFailure } = await import('../../audit/engine')
    const { pageRow } = await import('../../audit/store')
    const { checkAuditQuestions, checkAuditReaders, countToFix } = await import('../audit-steps')
    const auditId = id ?? String((await this.rpc('seo_audit_start', { p_workspace: WS, p_started_by: this.who.userId, p_start_url: `${ORIGIN}/`, p_origin: ORIGIN, p_max_pages: 100 })).data![0]!.audit_id)
    const row = this.rows('seo_audit').find((a) => a.id === auditId)!
    Object.assign(row, { status: 'running', started_at: new Date().toISOString() })
    const store = new MemoryAuditStore()
    store.createAudit({ id: auditId, workspaceId: WS, startUrl: String(row.start_url), maxPages: Number(row.max_pages) })
    const copy = (phase: string) => {
      const m = store.audits.get(auditId)!
      Object.assign(row, { phase, start_url: m.startUrl, origin: m.origin, pages_crawled: store.pageList(auditId).length, pages_queued: store.frontierRows(auditId).length, critical_count: m.criticalCount, warning_count: m.warningCount, info_count: m.infoCount })
      this.tables.seo_audit_page = this.rows('seo_audit_page').filter((p) => p.audit_id !== auditId).concat(store.pageList(auditId).map((p) => pageRow({ id: auditId, workspaceId: WS }, p)))
      this.tables.seo_audit_issue = this.rows('seo_audit_issue').filter((p) => p.audit_id !== auditId).concat(store.issueList(auditId).map((i) => ({ id: i.id, audit_id: auditId, workspace_id: WS, page_id: i.pageId, page_url: i.pageUrl, issue_type: i.issueType, severity: i.severity, details: i.details })))
    }
    const stopped = () => row.status !== 'running'
    try {
      await runDiscovery(store, auditId)
      copy('crawl')
      for (let chunk = 0; !(await runCrawlChunk(store, auditId, chunk)).done; chunk++) copy('crawl')
      copy('crawl')
      await pace()
      if (stopped()) return auditId
      const args = { auditId, workspaceId: WS }
      await checkAuditReaders(this.db, args)
      await pace()
      if (stopped()) return auditId
      await checkAuditQuestions(this.db, args)
      await pace()
      if (stopped()) return auditId
      await finalizeAudit(store, auditId)
      copy('done')
      Object.assign(row, { status: 'completed', completed_at: new Date().toISOString() })
      await countToFix(this.db, args)
    } catch (err) {
      if (!(err instanceof AuditFailure)) throw err
      Object.assign(row, { status: 'failed', error_code: err.code, error_detail: err.message, completed_at: new Date().toISOString() })
    }
    return auditId
  }

  // ── The model ──────────────────────────────────────────────────────────────

  /** The questions the model makes of the messages: the question, and a word its messages hold. */
  questions: Array<{ question: string; word: string }> = []
  /** Say something else than usual for a kind, once per entry. */
  say_instead: Record<string, unknown[]> = {}

  private async model(t: Parameters<typeof runUtilityTask>[0]) {
    const message = String(t.message)
    this.asked.push({ kind: t.kind, message })
    const other = this.say_instead[t.kind]?.shift()
    if (other !== undefined) {
      if (other instanceof Error) throw other
      return { object: other }
    }
    if (t.kind === 'seo_fix_words') {
      const pages = message.split(/\nPage (?=\d+\. Task: )/).slice(1)
      const choices = [...message.matchAll(/^(\d+)\. (.+?) \((\/[^)]*)\)/gm)]
      return {
        object: {
          pages: pages.map((p) => {
            const number = Number(p.match(/^\d+/)![0])
            const task = p.match(/Task: (\w+)/)![1]
            const heading = p.match(/Main heading: (.*)/)![1]
            const says = p.match(/What it says: ([\s\S]*)/)![1].replace(/\s+/g, ' ')
            if (task.startsWith('link')) return { number, words: null, choice: Number(choices.find((c) => c[3] === (heading === 'Shop' ? '/find-us' : '/shop'))?.[1]) || null }
            if (task === 'title') return { number, words: `${heading} in Portland | Fernhill Flowers`, choice: null }
            return { number, words: says.split(/(?<=\.) /).reduce((a, s) => (a.length < 70 && /^Our|^Open|^Ring|^We|^Every/.test(s) ? `${a} ${s}`.trim() : a), ''), choice: null }
          }),
        },
      }
    }
    const params = (t as { params?: { task?: string } }).params
    if (params?.task === 'find') {
      const lines = [...message.matchAll(/^(\d+)\. (?:wrote|searched): (.*)$/gm)]
      return { object: { questions: this.questions.map((q) => ({ question: q.question, from: lines.filter((l) => l[2].toLowerCase().includes(q.word)).map((l) => Number(l[1])) })) } }
    }
    const asked = [...message.slice(0, message.indexOf('The pages:')).matchAll(/^(\d+)\. (.*)$/gm)]
    const pages = message.slice(message.indexOf('The pages:')).split(/\nPage (?=\d+: )/).slice(1)
    return {
      object: {
        questions: asked.map((a) => {
          const word = this.questions.find((q) => q.question === a[2])?.word ?? '\u0000'
          const on = pages.findIndex((p) => p.toLowerCase().includes(word))
          const quote = on < 0 ? null : (pages[on].split(/(?<=[.!])\s|\n/).find((s) => s.toLowerCase().includes(word)) ?? null)
          return { number: Number(a[1]), answered: quote ? 'yes' : 'no', page: on < 0 ? null : on + 1, quote }
        }),
      },
    }
  }

  // ── The coding run ─────────────────────────────────────────────────────────

  requests: string[] = []
  private async launch(input: { changeId: string; request: string }) {
    this.requests.push(input.request)
    this.waiting.push(input.changeId)
    return { status: 'started', agent_run_id: randomUUID(), action: { id: randomUUID() } }
  }

  private write(changeId: string): number | null {
    if (this.run.fails) return null
    const fixes = this.rows('seo_fix').filter((f) => f.change_id === changeId && f.state === 'preparing') as Array<{ kind: string; position: number; pages: Array<{ n: number; url: string; new: string; target?: string; question?: string; letIn?: boolean }> }>
    const name = `native-intelligence/fix-${changeId.slice(0, 8)}`
    this.site.branch(name)
    const fileOf = (url: string) => (new URL(url).pathname === '/' ? 'index.html' : `${new URL(url).pathname.slice(1)}.html`)
    const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const edit = (mark: string, file: string, change: (text: string) => string) => {
      const before = this.site.read(name, file)!
      const made = change(before)
      const after = this.run.extra && made !== before && file.endsWith('.html') ? made.replace('</main>', `${this.run.extra}\n</main>`) : made
      if (after !== before) this.site.commit(name, `${mark} A fix`, { [file]: after })
    }
    for (const f of fixes) {
      if (this.run.cantFind?.includes(f.kind)) continue
      if (f.kind === 'readers' || f.kind === 'training') {
        edit(`[fix:${f.position}]`, 'robots.txt', (text) => f.pages.reduce((t, p) => (p.letIn ? t.replace(new RegExp(`User-agent: ${p.target}\\n(Disallow: /\\n\\n)?`), '') : `${t}\nUser-agent: ${p.target}\nDisallow: /\n`), text))
        continue
      }
      for (const p of f.pages) {
        const mark = `[fix:${f.position}.${p.n}]`
        const words = html(this.run.ownWords ? 'Something else entirely' : p.new)
        if (f.kind === 'broken-internal-link') edit(mark, fileOf(p.url), (t) => t.replaceAll(`href="${new URL(p.target!).pathname}"`, `href="${words}"`))
        else if (f.kind === 'questions') edit(mark, fileOf(p.url), (t) => t.replace('</main>', `<h2>Questions people ask</h2>\n<h3>${html(p.question!)}</h3>\n<p>${words}</p>\n</main>`))
        else if (/title/.test(f.kind)) edit(mark, fileOf(p.url), (t) => (/<title>/.test(t) ? t.replace(/<title>.*<\/title>/, `<title>${words}</title>`) : t.replace('<head>', `<head>\n<title>${words}</title>`)))
        else if (/description/.test(f.kind)) edit(mark, fileOf(p.url), (t) => t.replace('</head>', `<meta name="description" content="${words}">\n</head>`))
        else throw new Error(`the made-up coding run can’t do ${f.kind}`)
      }
    }
    if (this.run.stray) this.site.commit(name, 'Tidy up', { 'notes.txt': 'hello' })
    return this.site.open(name, 'Website fixes', 'Owner summary: Small fixes to your website. Nothing else changes.').number
  }

  // ── The yes ────────────────────────────────────────────────────────────────

  private async approve(a: Row) {
    const id = randomUUID()
    const card = randomUUID()
    this.rows('tool_approval').push({ id, workspace_id: a.workspaceId, user_id: a.userId, tool: a.toolName, input: a.input, context: a.context, status: 'pending', card_id: card, expires_at: new Date(Date.now() + 86_400_000).toISOString(), announce: a.announce ?? true })
    this.rows('attention_item').push({ id: card, member_id: 'm-owner', member: { user_id: OWNER }, status: 'pending', approval: id })
    return { ok: true, approvalId: id, cardId: card }
  }

  /** Two presses on one card: only the first is taken, as the card's own claim does it. */
  private async answer(cardId: string, action: string) {
    const { mergeWebsiteChange, settleWebsiteApproval, websiteApprovalPermits } = await import('@/lib/website/approval')
    const row = this.rows('tool_approval').find((r) => r.card_id === cardId) as { id: string; workspace_id: string; user_id: string; tool: string; status: string; context: { website: { changeId: string; headSha: string } } }
    if (row?.status !== 'pending') return { success: false, error: 'already answered' }
    if (action === 'dismiss') {
      row.status = 'denied'
      await settleWebsiteApproval(this.db, row, 'denied')
      return { success: true }
    }
    if (!(await websiteApprovalPermits(this.db, row))) return { success: false, error: 'not allowed' }
    if (row.status !== 'pending') return { success: false, error: 'already answered' }
    row.status = 'approved'
    return mergeWebsiteChange(this.db, { userId: row.user_id, workspaceId: row.workspace_id, ...row.context.website })
  }

  // ── The background ─────────────────────────────────────────────────────────

  /** The coding runs that are waiting finish: a pull request each, then the card. */
  async finishRuns() {
    const { onWebsiteRunSettled } = await import('@/lib/website/deploy')
    for (const changeId of this.waiting.splice(0)) {
      const change = this.rows('website_change').find((c) => c.id === changeId)!
      if (change.state !== 'preparing') continue
      const number = this.write(changeId)
      await onWebsiteRunSettled(this.db, { workspaceId: WS, agentRunId: String(change.agent_run_id), result: number ? 'pr_open' : 'failed', prUrl: number ? `https://github.com/${REPO}/pull/${number}` : null, summary: null, error: number ? null : 'the run failed' })
    }
  }

  /** Run one background event, each wait inside it skipped. */
  async handle(e: { name: string; data: Record<string, string> }, opts: { hour?: boolean; looks?: number } = {}) {
    const data = e.data as { workspaceId: string; changeId: string; head?: string; auditId?: string }
    const work = await import('../work')
    switch (e.name) {
      case 'seo/fix.requested':
        return void (await work.prepareFixes(this.db, data))
      case 'website/change.pr_opened': {
        const { changePreview } = await import('@/lib/website/deploy')
        const { raiseMergeCard } = await import('@/lib/website/approval')
        const found = await changePreview(this.db, data)
        return void (await raiseMergeCard(this.db, { ...data, previewUrl: found.url, previewHead: found.head }))
      }
      case 'website/change.merged': {
        const { pollDeploy } = await import('@/lib/website/deploy')
        this.site.deploy()
        return void (await pollDeploy(this.db, { ...data, poll: 0 }))
      }
      case 'seo/fix.live': {
        const looks = opts.looks ?? 3
        for (let i = 0; i < looks; i++) if ((await work.secondRead(this.db, { ...data, last: i === looks - 1 })).done) return
        if (opts.hour) await work.secondRead(this.db, { ...data, last: true })
        return
      }
      case 'seo/fix.preview':
        return void (await work.attachPreview(this.db, { ...data, head: data.head! }))
      case 'seo/audit.requested':
        return void (await this.audit(data.auditId))
    }
  }

  /** Everything in the background, until nothing waits. */
  async settle(opts: { hour?: boolean; looks?: number } = {}) {
    while (this.events.length || this.waiting.length) {
      for (const e of this.events.splice(0)) await this.handle(e, opts)
      await this.finishRuns()
    }
  }

  // ── The page's own calls ───────────────────────────────────────────────────

  /** What the page reads. */
  async list(auditId: string) {
    const { GET } = await import('@/app/api/account/seo/audits/[id]/fixes/route')
    const res = await GET(new Request('http://localhost'), { params: Promise.resolve({ id: auditId }) })
    return ((await res.json()) as { list: import('../types').FixListView }).list
  }

  /** One press, as the page sends it. */
  async press(auditId: string, body: Row, what: 'fixes' | 'questions' = 'fixes'): Promise<Row & { status: number }> {
    const { POST } = what === 'fixes' ? await import('@/app/api/account/seo/audits/[id]/fixes/route') : await import('@/app/api/account/seo/audits/[id]/questions/route')
    const res = await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id: auditId }) })
    return { status: res.status, ...((await res.json()) as Row) }
  }
}

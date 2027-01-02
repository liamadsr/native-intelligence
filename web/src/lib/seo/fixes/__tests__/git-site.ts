/**
 * A made-up business's website for the fix list's tests: a real git
 * repository in a throwaway folder, GitHub's API answered from it, and the
 * live site served from whichever commit its "host" last built. Nothing here
 * touches the network.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CrawlFetch, CrawlResponse } from '../../audit/fetch'

export const REPO = 'fernhill/site'
export const ORIGIN = 'https://www.fernhillflowers.example'

const page = (o: { title?: string; description?: string; h1?: string; body: string }) =>
  ['<!doctype html>', '<html lang="en">', '<head>', ...(o.title ? [`<title>${o.title}</title>`] : []), ...(o.description ? [`<meta name="description" content="${o.description}">`] : []), '</head>', '<body>', '<nav><a href="/">Home</a> <a href="/shop">Shop</a> <a href="/weddings">Weddings</a> <a href="/find-us">Find us</a></nav>', '<main>', ...(o.h1 ? [`<h1>${o.h1}</h1>`] : []), o.body, '</main>', '</body>', '</html>', ''].join('\n')

const MORE = Array.from({ length: 24 }, (_, i) => `<p>Every bunch is cut the same morning and tied by hand in our Portland studio, number ${i + 1} on the bench.</p>`).join('\n')

export const FILES: Record<string, string> = {
  'index.html': page({ title: 'Fresh Flowers in Portland | Fernhill Flowers', description: 'Fernhill Flowers is a small Portland studio. Fresh bunches every morning, wedding flowers, and delivery around town.', h1: 'Flowers, cut this morning', body: `<p><a href="/shop/market-bunch">Order a market bunch</a></p>\n${MORE}` }),
  'shop.html': page({ title: 'Shop Flowers Online | Fernhill Flowers', description: 'Order a hand-tied bunch from Fernhill Flowers for pickup or delivery in Portland. New flowers go up every morning.', h1: 'Shop', body: `<p>Market bunches are back.</p>\n<p><a href="/shop/market-bunch">See the market bunch</a></p>\n${MORE}` }),
  'weddings.html': page({ description: 'Wedding flowers by Fernhill Flowers in Portland: bouquets, arches and tables, planned with you from the first sketch.', h1: 'Wedding Flowers', body: `<p>We do wedding flowers in Portland: bouquets, arches and tables.</p>\n${MORE}` }),
  'find-us.html': page({ title: 'Find Our Portland Studio | Fernhill Flowers', h1: 'Find Us', body: `<p>Our studio is at 12 Alder Street in Portland. Open Tuesday to Saturday from nine to five. Ring the bell by the green door.</p>\n${MORE}` }),
  'robots.txt': ['User-agent: *', 'Allow: /', '', 'User-agent: OAI-SearchBot', 'Disallow: /', '', 'User-agent: Claude-SearchBot', 'Disallow: /', '', 'User-agent: GPTBot', 'User-agent: ClaudeBot', 'User-agent: Google-Extended', 'User-agent: CCBot', 'User-agent: meta-externalagent', 'Disallow: /', '', `Sitemap: ${ORIGIN}/sitemap.xml`, ''].join('\n'),
  'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/shop', '/weddings', '/find-us'].map((p) => `<url><loc>${ORIGIN}${p}</loc></url>`).join('\n')}\n</urlset>\n`,
}

interface Pull {
  number: number
  title: string
  body: string
  branch: string
  state: 'open' | 'closed'
  draft: boolean
  merge: string | null
}

export type Build = 'success' | 'failure' | 'pending'

export class GitSite {
  readonly dir = mkdtempSync(join(tmpdir(), 'seo-fix-site-'))
  readonly pulls: Pull[] = []
  readonly calls: string[] = []
  /** The commit visitors see. */
  served: string
  /** What the host says about the next build of the site's own branch. */
  build: Build = 'success'
  /** Online, and visitors are still handed the old page. */
  cached = false
  /** Names the host itself turns away. */
  hostRefuses: string[] = []
  down = false
  readonly visits: Array<{ url: string; as: string | undefined }> = []
  private clock = Date.parse('2027-01-01T09:00:00Z')

  constructor(files: Record<string, string> = FILES) {
    this.git(['init', '-q', '-b', 'main'])
    this.commit('main', 'The website', files)
    this.served = this.head('main')
  }

  remove() {
    rmSync(this.dir, { recursive: true, force: true })
  }

  git(args: string[], input?: string, env: Record<string, string> = {}): string {
    const at = new Date((this.clock += 1000)).toISOString()
    return execFileSync('git', args, {
      cwd: this.dir,
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 20_000_000,
      env: { PATH: process.env.PATH!, HOME: this.dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Jane', GIT_AUTHOR_EMAIL: 'jane@fernhillflowers.example', GIT_COMMITTER_NAME: 'Jane', GIT_COMMITTER_EMAIL: 'jane@fernhillflowers.example', GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at, ...env } as unknown as NodeJS.ProcessEnv,
    })
  }

  head = (branch: string) => this.git(['rev-parse', `refs/heads/${branch}`]).trim()
  branch = (name: string, from = 'main') => void this.git(['branch', name, from])
  read(ref: string, path: string): string | null {
    try {
      return this.git(['show', `${ref}:${path}`])
    } catch {
      return null
    }
  }

  /** Write files on a branch as one commit (null takes one away). */
  commit(branch: string, message: string, files: Record<string, string | null>): string {
    let parent: string | null = null
    try {
      parent = this.head(branch)
    } catch {
      // The first one.
    }
    const items = Object.entries(files).map(([path, text]) => ({ path, mode: '100644', sha: text === null ? null : this.blob(text) }))
    const tree = this.tree(parent ? `${parent}^{tree}` : null, items)
    const sha = this.git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], message).trim()
    this.git(['update-ref', `refs/heads/${branch}`, sha])
    return sha
  }

  private blob = (text: string) => this.git(['hash-object', '-w', '--stdin'], text).trim()
  private tree(base: string | null, items: Array<{ path: string; mode: string; sha: string | null }>): string {
    const env = { GIT_INDEX_FILE: join(this.dir, '.git', `index-${Math.random().toString(36).slice(2)}`) }
    if (base) this.git(['read-tree', base], undefined, env)
    for (const i of items) this.git(i.sha ? ['update-index', '--add', '--cacheinfo', `${i.mode},${i.sha},${i.path}`] : ['update-index', '--force-remove', i.path], undefined, env)
    return this.git(['write-tree'], undefined, env).trim()
  }

  open(branch: string, title: string, body: string, draft = true): Pull {
    const pull: Pull = { number: this.pulls.length + 1, title, body, branch, state: 'open', draft, merge: null }
    this.pulls.push(pull)
    return pull
  }

  /** What a merge of `b` into `a` would hold, or null when they clash. */
  private merged(a: string, b: string, base?: string): string | null {
    try {
      return this.git(['merge-tree', '--write-tree', ...(base ? [`--merge-base=${base}`] : []), a, b]).split('\n')[0].trim()
    } catch {
      return null
    }
  }

  private files(from: string, to: string) {
    const list = this.git(['diff', '--name-status', '-M', from, to]).split('\n').filter(Boolean)
    return list.map((line) => {
      const [status, a, b] = line.split('\t')
      const path = b ?? a
      const diff = this.git(['diff', '-M', from, to, '--', ...(b ? [a, b] : [a])])
      const at = diff.indexOf('\n@@')
      return { filename: path, ...(b ? { previous_filename: a } : {}), status: { A: 'added', D: 'removed', M: 'modified' }[status[0]] ?? 'renamed', sha: status === 'D' ? null : this.git(['rev-parse', `${to}:${path}`]).trim(), patch: at < 0 ? '' : diff.slice(at + 1).replace(/\n$/, '') }
    })
  }

  /** The host finished with the site's own branch: what it built is what visitors get, when it could. */
  deploy() {
    if (this.build === 'success' && !this.cached) this.served = this.head('main')
  }

  // ── GitHub ─────────────────────────────────────────────────────────────────

  readonly github = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    this.calls.push(`${method} ${url.pathname}`)
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status })
    if (url.host !== 'api.github.com') throw new Error(`no network in tests: ${url.href}`)
    if (url.pathname === '/graphql') {
      const vars = body.variables as Record<string, string>
      const pull = this.pulls[Number(vars.id.slice(3)) - 1]
      if (String(body.query).includes('markPullRequestReadyForReview')) {
        pull.draft = false
        return json(200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } })
      }
      const tree = this.merged('main', `${pull.merge}^1`, pull.merge!)
      if (!tree) return json(200, { data: {}, errors: [{ message: 'Pull request could not be reverted' }] })
      const sha = this.git(['commit-tree', tree, '-p', this.head('main'), '-F', '-'], vars.title).trim()
      const name = `revert-${pull.number}-${this.pulls.length}`
      this.git(['update-ref', `refs/heads/${name}`, sha])
      const made = this.open(name, vars.title, vars.body, false)
      return json(200, { data: { revertPullRequest: { revertPullRequest: { number: made.number, url: `https://github.com/${REPO}/pull/${made.number}` } } } })
    }
    const at = url.pathname.replace(`/repos/${REPO}`, '')
    const is = (re: RegExp) => re.exec(at)
    let m: RegExpExecArray | null
    if (at === '') return json(200, { full_name: REPO, default_branch: 'main', permissions: { push: true }, homepage: ORIGIN })
    if ((m = is(/^\/pulls\/(\d+)$/))) {
      const pull = this.pulls[Number(m[1]) - 1]
      if (!pull) return json(404, {})
      if (method === 'PATCH') pull.state = body.state as Pull['state']
      const sha = this.head(pull.branch)
      return json(200, { number: pull.number, node_id: `PR_${pull.number}`, html_url: `https://github.com/${REPO}/pull/${pull.number}`, title: pull.title, body: pull.body, state: pull.state, draft: pull.draft, merged: !!pull.merge, merge_commit_sha: pull.merge, mergeable: pull.merge ? null : this.merged('main', sha) !== null, head: { sha, ref: pull.branch, repo: { full_name: REPO } }, base: { ref: 'main' }, changed_files: 1 })
    }
    if ((m = is(/^\/pulls\/(\d+)\/(commits|files)$/))) {
      const pull = this.pulls[Number(m[1]) - 1]
      const base = pull.merge ? `${pull.merge}^1` : this.git(['merge-base', 'main', pull.branch]).trim()
      if (m[2] === 'files') return json(200, this.files(base, pull.branch))
      const list = this.git(['rev-list', '--reverse', '--parents', `${base}..${pull.branch}`]).split('\n').filter(Boolean)
      return json(200, list.map((l) => ({ sha: l.split(' ')[0], parents: l.split(' ').slice(1).map((sha) => ({ sha })) })))
    }
    if ((m = is(/^\/pulls\/(\d+)\/merge$/))) {
      const pull = this.pulls[Number(m[1]) - 1]
      const head = this.head(pull.branch)
      if (head !== body.sha) return json(409, { message: 'Head branch was modified' })
      const tree = this.merged('main', head)
      if (!tree) return json(405, { message: 'Pull Request is not mergeable' })
      pull.merge = this.git(['commit-tree', tree, '-p', this.head('main'), '-F', '-'], String(body.commit_title)).trim()
      pull.state = 'closed'
      this.git(['update-ref', 'refs/heads/main', pull.merge])
      return json(200, { sha: pull.merge, merged: true })
    }
    if (at === '/pulls' && method === 'POST') {
      const made = this.open(String(body.head), String(body.title), String(body.body), false)
      return json(201, { number: made.number, html_url: `https://github.com/${REPO}/pull/${made.number}` })
    }
    if (is(/^\/issues\/\d+\/comments$/)) return json(201, {})
    if ((m = is(/^\/commits\/([0-9a-f]{40})$/))) {
      const parents = this.git(['rev-list', '--parents', '-n1', m[1]]).trim().split(' ').slice(1)
      return json(200, { sha: m[1], commit: { message: this.git(['log', '-1', '--format=%B', m[1]]).trim() }, parents: parents.map((sha) => ({ sha })), files: this.files(parents[0], m[1]) })
    }
    if (is(/^\/commits\/[0-9a-f]{40}\/status$/)) return json(200, { statuses: [] })
    if ((m = is(/^\/git\/commits\/([0-9a-f]{40})$/))) return json(200, { sha: m[1], tree: { sha: this.git(['rev-parse', `${m[1]}^{tree}`]).trim() } })
    if ((m = is(/^\/git\/trees\/([0-9a-f]{40})$/))) {
      const rows = this.git(['ls-tree', '-r', m[1]]).split('\n').filter(Boolean)
      return json(200, { truncated: false, tree: rows.map((r) => ({ mode: r.slice(0, 6), type: 'blob', sha: r.slice(12, 52), path: r.slice(53) })) })
    }
    if ((m = is(/^\/git\/blobs\/([0-9a-f]{40})$/))) return json(200, { encoding: 'base64', content: Buffer.from(this.git(['cat-file', 'blob', m[1]])).toString('base64') })
    if (at === '/git/trees') return json(201, { sha: this.tree(String(body.base_tree), (body.tree as Array<{ path: string; mode: string; sha?: string | null; content?: string }>).map((t) => ({ path: t.path, mode: t.mode, sha: t.content !== undefined ? this.blob(t.content) : (t.sha ?? null) }))) })
    if (at === '/git/commits') return json(201, { sha: this.git(['commit-tree', String(body.tree), ...(body.parents as string[]).flatMap((p) => ['-p', p]), '-F', '-'], String(body.message)).trim() })
    if (at === '/git/refs') {
      this.git(['update-ref', String(body.ref), String(body.sha)])
      return json(201, {})
    }
    if ((m = is(/^\/git\/refs?\/heads\/(.+)$/))) {
      const ref = decodeURIComponent(m[1])
      if (method === 'PATCH') this.git(['update-ref', `refs/heads/${ref}`, String(body.sha)])
      return json(200, { object: { sha: this.head(ref) } })
    }
    if ((m = is(/^\/compare\/([0-9a-f]{40})\.\.\.(.+)$/))) {
      const to = decodeURIComponent(m[2])
      const log = this.git(['log', '--reverse', '--format=%H %cI', `${m[1]}..${to}`]).split('\n').filter(Boolean)
      return json(200, { commits: log.map((l) => ({ sha: l.slice(0, 40), commit: { committer: { date: l.slice(41) } } })), files: this.files(m[1], to) })
    }
    if (at === '/deployments') {
      const sha = url.searchParams.get('sha')
      if (!sha) return json(200, [])
      const mine = this.pulls.find((p) => p.merge === sha)
      return json(200, mine ? [{ id: 2, environment: 'Production', production_environment: true, creator: { type: 'Bot', login: 'vercel[bot]' } }] : [{ id: 1, environment: 'Preview', creator: { type: 'Bot', login: 'vercel[bot]' } }])
    }
    if (at === '/deployments/1/statuses') return json(200, [{ state: 'success', environment_url: 'https://fernhill-site-git-fixes.vercel.app' }])
    if (at === '/deployments/2/statuses') return json(200, [{ state: this.build, environment_url: ORIGIN }])
    throw new Error(`GitHub isn't asked this in the tests: ${method} ${at}`)
  }) as typeof fetch

  // ── The live site ──────────────────────────────────────────────────────────

  readonly visit: CrawlFetch = async (input, opts = {}) => {
    const url = new URL(input)
    this.visits.push({ url: input, as: opts.userAgent })
    if (this.down || url.origin !== ORIGIN) throw new Error('connect ECONNREFUSED')
    const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    const file = this.read(this.served, path) !== null ? path : `${path}.html`
    const text = this.read(this.served, file)
    const refused = this.hostRefuses.some((n) => opts.userAgent?.includes(n))
    const status = refused ? 403 : text === null ? 404 : 200
    const type = refused || text === null || file.endsWith('.html') ? 'text/html' : file.endsWith('.xml') ? 'application/xml' : 'text/plain'
    const wants = (opts.wantBody ?? (() => true))(status, type)
    const answer: CrawlResponse = {
      url: input,
      status,
      header: (name) => (name.toLowerCase() === 'content-type' ? `${type}; charset=utf-8` : null),
      contentType: type,
      body: wants ? (refused ? '<h1>Forbidden</h1>' : (text ?? '<!doctype html><title>Not found</title><h1>Not found</h1>')) : '',
      truncated: false,
      responseTimeMs: 40,
    }
    return answer
  }
}

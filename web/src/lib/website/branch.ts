/**
 * A website change's branch, commit by commit (the site audit's fixes,
 * src/lib/seo/fixes): each fix is its own commit, marked "[fix:2]" in its
 * message, so one can be left out or reworded without touching the others.
 *
 *   read      {@link changeCommits}: the pull request's commits, each with the
 *             files it changes and which fix it belongs to.
 *   rebuild   {@link rebuildBranch}: the same branch again from where it
 *             started, without some fixes, or with a fix's words changed.
 *             GitHub's own git calls: no checkout, no coding run. A commit
 *             that can't stand without the one left out is a refusal, and the
 *             branch stays as it was.
 *   again     {@link buildAgainPull}: a pull request that changes no file, so
 *             the host builds the site once more after a build of its failed.
 *   moved     {@link movedFiles}: files the site's own branch changed since
 *             this one started.
 *
 * The branch is one a coding run made for this change, in the owner's repo,
 * written as the owner (their GitHub token). It is never the site's own
 * branch: rebuildBranch refuses that name.
 */
import { applyPatch, codeHolds, rewordPatch } from './patch'
import { addedHostsOf, call, getPull, isRepoName, SAFE_REF, type Answer, type GithubDeps, type PullFacts } from './github'

const SHA = /^[0-9a-f]{40}$/i
/** Commits a change's branch may have: more is no list of fixes. */
const COMMITS_MAX = 100
/** Files one commit may change: GitHub shows no more at once, and a fix that touches this many is no small fix. */
const FILES_MAX = 100
/** A commit's mark: its fix, and the place in it when the fix has several ([fix:2.3]). */
export const FIX_MARK = /^\s*\[fix:(\d{1,2})(?:\.(\d{1,2}))?\]/

export interface CommitFile {
  path: string
  /** Its path before a rename. */
  from: string | null
  status: string
  blob: string | null
  patch: string | null
}

export interface ChangeCommit {
  sha: string
  message: string
  parents: number
  /** The fix it belongs to, from its message; null when it names none. */
  fix: number | null
  /** Which of the fix's places; null when the commit is the whole fix's. */
  place: number | null
  files: CommitFile[]
}

const refused = (error: string, status = 422): { ok: false; status: number; error: string } => ({ ok: false, status, error })

/** The commits of a pull request, oldest first, with their files. */
export async function changeCommits(deps: GithubDeps, repo: string, number: number): Promise<Answer<{ pull: PullFacts; commits: ChangeCommit[]; base: string }>> {
  const pull = await getPull(deps, repo, number)
  if (!pull.ok) return pull
  const listed = await call<Array<{ sha?: unknown; parents?: Array<{ sha?: unknown }> }>>(deps, `/repos/${repo}/pulls/${number}/commits?per_page=100`)
  if (!listed.ok) return listed
  const rows = Array.isArray(listed.value) ? listed.value : []
  if (!rows.length || rows.length >= COMMITS_MAX) return refused(rows.length ? 'too many commits' : 'no commits')
  const base = rows[0].parents?.[0]?.sha
  if (typeof base !== 'string' || !SHA.test(base)) return refused('GitHub did not say where the change starts')
  const commits: ChangeCommit[] = []
  for (const row of rows) {
    if (typeof row.sha !== 'string' || !SHA.test(row.sha)) return refused('GitHub sent a commit we could not read')
    const got = await call<{
      commit?: { message?: unknown }
      parents?: unknown[]
      files?: Array<{ filename?: unknown; previous_filename?: unknown; status?: unknown; sha?: unknown; patch?: unknown }>
    }>(deps, `/repos/${repo}/commits/${row.sha}?per_page=100`)
    if (!got.ok) return got
    // The rest would be missing from what is shown, and from a branch made again.
    if ((got.value?.files?.length ?? 0) >= FILES_MAX) return refused('a commit changes too many files')
    const message = typeof got.value?.commit?.message === 'string' ? got.value.commit.message : ''
    const mark = FIX_MARK.exec(message)
    commits.push({
      sha: row.sha,
      message,
      parents: got.value?.parents?.length ?? 1,
      fix: mark ? Number(mark[1]) : null,
      place: mark?.[2] ? Number(mark[2]) : null,
      files: (got.value?.files ?? []).flatMap((f) =>
        typeof f.filename === 'string'
          ? [{ path: f.filename, from: typeof f.previous_filename === 'string' ? f.previous_filename : null, status: typeof f.status === 'string' ? f.status : 'modified', blob: typeof f.sha === 'string' ? f.sha : null, patch: typeof f.patch === 'string' ? f.patch : null }]
          : [],
      ),
    })
  }
  return { ok: true, value: { pull: pull.value, commits, base } }
}

/** The lines a fix's commits take out and put in, for a person to read. Pure. */
export function diffOf(commits: readonly ChangeCommit[], max = 8_000): string {
  const out: string[] = []
  for (const c of commits) {
    for (const f of c.files) {
      const lines = (f.patch ?? '').split('\n').filter((l) => /^[+-]/.test(l))
      out.push(f.path, ...(f.patch === null ? ['(GitHub doesn’t show this file’s lines)'] : lines))
    }
  }
  const text = out.join('\n')
  const cut = '\n… and more: see the pull request on GitHub'
  return text.length > max ? `${text.slice(0, max - cut.length)}${cut}` : text
}

/** What a small fix has no business touching: what the site is built from and with, and its secrets. */
const NOT_A_PAGE = /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|\.npmrc|\.env[^/]*)$|^\.(?:github|husky|circleci)\//i
const CODE = /<script\b|<iframe\b|<object\b|<embed\b|\bon(?:click|load|error|mouseover)\s*=|javascript:|\beval\s*\(/gi

/**
 * Whether commits bring in more than words and links: a script or a frame, an
 * address outside the site that the person wasn't told of, a file that isn't a
 * page's, or a file whose lines nobody can see. Pure.
 */
export function addsMore(commits: readonly ChangeCommit[], known: ReadonlySet<string>): boolean {
  const files = commits.flatMap((c) => c.files)
  if (files.some((f) => f.patch === null || NOT_A_PAGE.test(f.path))) return true
  const patches = files.map((f) => f.patch ?? '')
  if (addedHostsOf(patches).some((h) => !known.has(h))) return true
  return patches.some((p) => {
    const count = (sign: string) => p.split('\n').reduce((n, l) => n + (l.startsWith(sign) ? (l.slice(1).match(CODE)?.length ?? 0) : 0), 0)
    return count('+') > count('-')
  })
}

/** Whether the lines a fix's commits add hold these words, however the code spells them. Pure. */
export function addsWords(commits: readonly ChangeCommit[], words: string): boolean {
  const added = commits
    .flatMap((c) => c.files.flatMap((f) => (f.patch ?? '').split('\n')))
    .filter((l) => l.startsWith('+'))
    .map((l) => l.slice(1))
    .join('\n')
  return codeHolds(added, words)
}

interface TreeItem {
  path: string
  mode: string
  sha: string
}

async function treeOf(deps: GithubDeps, repo: string, commit: string): Promise<Answer<{ tree: string; items: Map<string, TreeItem> }>> {
  const got = await call<{ tree?: { sha?: unknown } }>(deps, `/repos/${repo}/git/commits/${commit}`)
  if (!got.ok) return got
  const tree = got.value?.tree?.sha
  if (typeof tree !== 'string') return refused('GitHub sent a commit with no tree')
  const listed = await call<{ tree?: Array<{ path?: unknown; mode?: unknown; type?: unknown; sha?: unknown }>; truncated?: unknown }>(deps, `/repos/${repo}/git/trees/${tree}?recursive=1`)
  if (!listed.ok) return listed
  if (listed.value?.truncated === true) return refused('the website is too large to change this way')
  const items = new Map<string, TreeItem>()
  for (const e of listed.value?.tree ?? []) {
    if (e.type === 'blob' && typeof e.path === 'string' && typeof e.mode === 'string' && typeof e.sha === 'string') items.set(e.path, { path: e.path, mode: e.mode, sha: e.sha })
  }
  return { ok: true, value: { tree, items } }
}

async function blobText(deps: GithubDeps, repo: string, sha: string): Promise<string | null> {
  const got = await call<{ content?: unknown; encoding?: unknown }>(deps, `/repos/${repo}/git/blobs/${sha}`)
  if (!got.ok || got.value?.encoding !== 'base64' || typeof got.value.content !== 'string') return null
  const text = Buffer.from(got.value.content, 'base64').toString('utf8')
  return text.includes('\u0000') || text.includes('\uFFFD') ? null : text
}

export interface Rebuild {
  /** The commits to leave out. */
  without?: (commit: ChangeCommit) => boolean
  /** New words in the commits it picks. The old ones must be there, or nothing changes. */
  words?: { at: (commit: ChangeCommit) => boolean; from: string; to: string } | null
}

/**
 * The change's branch again, from where it started (see the header). Returns
 * the new head. The branch moves only once every commit stands, and only from
 * the head the caller saw (`expect`).
 */
export async function rebuildBranch(deps: GithubDeps, repo: string, number: number, how: Rebuild, expect: string): Promise<Answer<{ headSha: string }>> {
  const read = await changeCommits(deps, repo, number)
  if (!read.ok) return read
  const { pull, commits, base } = read.value
  if (pull.headSha !== expect) return refused('the change moved on', 409)
  if (!pull.headRef || !SAFE_REF.test(pull.headRef) || pull.headRef.includes('..') || pull.headRef === pull.baseRef) return refused('not a branch of this website')
  if (commits.some((c) => c.parents !== 1)) return refused('the change has a merge in it')
  const drops = (c: ChangeCommit) => c.fix === null || how.without?.(c) === true
  const kept = commits.filter((c) => !drops(c))
  if (!kept.length) return refused('nothing would be left')
  const start = await treeOf(deps, repo, base)
  if (!start.ok) return start
  const end = await treeOf(deps, repo, pull.headSha)
  if (!end.ok) return end

  // A file only kept, unchanged commits touch takes each commit's own version of it, whole.
  const touched = new Set<string>()
  for (const c of commits) {
    if (drops(c) || how.words?.at(c)) for (const f of c.files) for (const p of [f.path, f.from]) if (p) touched.add(p)
  }
  const now = new Map<string, { mode: string; sha?: string; text?: string }>([...start.value.items].map(([p, i]) => [p, { mode: i.mode, sha: i.sha }]))
  const textOf = async (path: string): Promise<string | null> => {
    const item = now.get(path)
    if (!item) return ''
    if (item.text !== undefined) return item.text
    return item.sha ? blobText(deps, repo, item.sha) : null
  }
  let found = false
  let parent = base
  let tree = start.value.tree
  for (const commit of kept) {
    const writes: Array<{ path: string; mode: string; type: 'blob'; sha?: string | null; content?: string }> = []
    for (const file of commit.files) {
      const mode = end.value.items.get(file.path)?.mode ?? now.get(file.from ?? file.path)?.mode ?? '100644'
      if (file.status === 'removed') {
        now.delete(file.path)
        writes.push({ path: file.path, mode, type: 'blob', sha: null })
        continue
      }
      const source = file.from ?? file.path
      if (!touched.has(file.path) && !(file.from && touched.has(file.from)) && file.blob) {
        now.set(file.path, { mode, sha: file.blob })
        writes.push({ path: file.path, mode, type: 'blob', sha: file.blob })
      } else {
        if (file.patch === null) return refused(`${file.path} can’t be changed on its own`)
        const before = await textOf(source)
        // New words go only into the lines this commit adds: the same words elsewhere in the file are the website's own.
        const reworded = how.words?.at(commit) ? rewordPatch(file.patch, how.words.from, how.words.to) : null
        if (reworded !== null) found = true
        const text = before === null ? null : applyPatch(before, reworded ?? file.patch)
        if (text === null) return refused(`${file.path} is part of another fix too`)
        now.set(file.path, { mode, text })
        writes.push({ path: file.path, mode, type: 'blob', content: text })
      }
      if (file.from && file.from !== file.path && file.status === 'renamed') {
        now.delete(file.from)
        writes.push({ path: file.from, mode, type: 'blob', sha: null })
      }
    }
    const made = await call<{ sha?: unknown }>(deps, `/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: tree, tree: writes }) })
    if (!made.ok) return made
    if (typeof made.value?.sha !== 'string') return refused('GitHub made no tree')
    tree = made.value.sha
    const committed = await call<{ sha?: unknown }>(deps, `/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message: commit.message, tree, parents: [parent] }) })
    if (!committed.ok) return committed
    if (typeof committed.value?.sha !== 'string' || !SHA.test(committed.value.sha)) return refused('GitHub made no commit')
    parent = committed.value.sha
  }
  if (how.words && !found) return refused('those words aren’t in the website’s code as they are')
  const ref = `heads/${pull.headRef.split('/').map(encodeURIComponent).join('/')}`
  // Somebody pushed meanwhile: their commit is not overwritten.
  const live = await call<{ object?: { sha?: unknown } }>(deps, `/repos/${repo}/git/ref/${ref}`)
  if (!live.ok) return live
  if (live.value?.object?.sha !== expect) return refused('the change moved on', 409)
  const moved = await call(deps, `/repos/${repo}/git/refs/${ref}`, { method: 'PATCH', body: JSON.stringify({ sha: parent, force: true }) })
  return moved.ok ? { ok: true, value: { headSha: parent } } : moved
}

/** Files the site's own branch changed since the change started, and when the last of them was. */
export async function movedFiles(deps: GithubDeps, repo: string, base: string, branch: string): Promise<Answer<Map<string, string>>> {
  if (!isRepoName(repo) || !SHA.test(base) || !SAFE_REF.test(branch)) return refused('bad comparison', 400)
  const got = await call<{
    commits?: Array<{ sha?: unknown; commit?: { committer?: { date?: unknown } } }>
    files?: Array<{ filename?: unknown }>
  }>(deps, `/repos/${repo}/compare/${base}...${encodeURIComponent(branch)}?per_page=100`)
  if (!got.ok) return got
  const last = got.value?.commits?.at(-1)?.commit?.committer?.date
  const at = typeof last === 'string' && Number.isFinite(Date.parse(last)) ? new Date(last).toISOString() : new Date().toISOString()
  return { ok: true, value: new Map((got.value?.files ?? []).flatMap((f) => (typeof f.filename === 'string' ? [[f.filename, at] as const] : []))) }
}

/** A pull request with one commit and no changed file, on the site's own branch as it is now: merged, the host builds again. */
export async function buildAgainPull(deps: GithubDeps, repo: string, args: { branch: string; name: string; title: string; body: string }): Promise<Answer<{ number: number; url: string }>> {
  if (!isRepoName(repo) || !SAFE_REF.test(args.branch) || !SAFE_REF.test(args.name) || args.name === args.branch) return refused('bad branch', 400)
  const head = await call<{ object?: { sha?: unknown } }>(deps, `/repos/${repo}/git/ref/heads/${args.branch.split('/').map(encodeURIComponent).join('/')}`)
  if (!head.ok) return head
  const sha = head.value?.object?.sha
  if (typeof sha !== 'string') return refused('no such branch')
  const commit = await call<{ tree?: { sha?: unknown } }>(deps, `/repos/${repo}/git/commits/${sha}`)
  if (!commit.ok) return commit
  const made = await call<{ sha?: unknown }>(deps, `/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message: args.title, tree: commit.value?.tree?.sha, parents: [sha] }) })
  if (!made.ok) return made
  const ref = await call(deps, `/repos/${repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${args.name}`, sha: made.value?.sha }) })
  if (!ref.ok) return ref
  const pull = await call<{ number?: unknown; html_url?: unknown }>(deps, `/repos/${repo}/pulls`, { method: 'POST', body: JSON.stringify({ title: args.title, body: args.body, head: args.name, base: args.branch }) })
  if (!pull.ok) return pull
  return typeof pull.value?.number === 'number' && typeof pull.value.html_url === 'string' ? { ok: true, value: { number: pull.value.number, url: pull.value.html_url } } : refused('GitHub made no pull request')
}

/** Whether the pull request can merge at `head`, once GitHub has worked it out (it takes a few seconds after a push); null when it doesn't say in time. */
export async function mergeableSoon(deps: GithubDeps, repo: string, number: number, head: string, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<boolean | null> {
  for (let i = 0; i < 10; i++) {
    if (i) await wait(1_000)
    const got = await call<{ head?: { sha?: unknown }; mergeable?: unknown }>(deps, `/repos/${repo}/pulls/${number}`)
    if (got.ok && got.value?.head?.sha === head && typeof got.value.mergeable === 'boolean') return got.value.mergeable
  }
  return null
}

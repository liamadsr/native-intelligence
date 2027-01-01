// Puts this build's static files (web/.next/static: the page's scripts, stylesheets
// and fonts) into the folder every web container shares, beside earlier builds' files.
//
//   node keep-static.mjs [<from> <to>]
//
// entrypoint.sh runs it before web starts listening. While deploy.sh swaps web, the
// old and the new container both answer, and each has only its own build's files: a
// page from one that asked the other for its stylesheet got a 404 and stayed without
// styling (Liam's Mac app, 2026-12-28). The proxy answers such a miss from this
// folder (proxy/Caddyfile), so a page finds its files whichever container is asked,
// and a page left open over a roll-out still finds the ones it loads later.
//
// - The names carry a hash of the content, so builds never disagree about a file.
// - Each file is written under another name and then moved into place: the proxy
//   never reads half a file, and one cut off is not taken for whole.
// - A file no web container has brought in KEEP_DAYS is deleted. A container brings
//   its files again each time it starts.
import { copyFile, mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

const KEEP_DAYS = 14
const PARTIAL = '.partial-'

const [from = '/app/web/.next/static', to = '/app/next-static/_next/static'] = process.argv.slice(2)

async function files(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
}

const now = new Date()
let added = 0
let kept = 0
let deleted = 0

for (const source of await files(from)) {
  const target = join(to, relative(from, source))
  const [mine, there] = await Promise.all([stat(source), stat(target).catch(() => null)])
  if (there?.size === mine.size) {
    await utimes(target, now, now)
    kept++
    continue
  }
  await mkdir(dirname(target), { recursive: true })
  const partial = `${target}${PARTIAL}${process.pid}-${now.getTime()}`
  await copyFile(source, partial)
  await rename(partial, target)
  await utimes(target, now, now)
  added++
}

const oldest = now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000
for (const file of await files(to)) {
  const there = await stat(file).catch(() => null)
  if (there && there.mtimeMs < oldest) {
    await rm(file, { force: true })
    deleted++
  }
}

console.log(`keep-static: ${added} files added, ${kept} already there, ${deleted} older than ${KEEP_DAYS} days deleted`)

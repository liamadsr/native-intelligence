/**
 * Customers' websites as files on this machine's disk (the default):
 *
 *   files/<site>/<version>/<path>   one version, never changed once there
 *   live/<address>.json             the one line: which version visitors get
 *   names/<host>.json               a customer's own name, or a free one that sends on
 *   held/<site>/<post>.json         form posts waiting for the app
 *   visits/<site>.json              pages opened per day
 *
 * The app writes here; scripts/site-host.ts, a process of its own, serves it,
 * so the sites stay up while the app is down. Server only.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { FileKey, FormPost, HostStatus, LiveLine, NameLine, SiteHosting, SiteStore } from './types'

const SAFE = /^[a-z0-9-]+$/i
const safe = (part: string) => {
  if (!SAFE.test(part)) throw new Error('not a name this host uses')
  return part
}
const safeHost = (host: string) => {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) throw new Error('not a name this host uses')
  return host
}
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}
/** Whole or not at all: a reader never sees half a file. */
async function writeWhole(file: string, body: string | Uint8Array): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const part = `${file}.${randomUUID()}.part`
  await writeFile(part, body)
  await rename(part, file)
}

export function localStore(root: string): SiteStore {
  const fileOf = (k: FileKey) => path.join(root, 'files', safe(k.siteId), safe(k.versionId), encodeURIComponent(k.path))
  const liveOf = (address: string) => path.join(root, 'live', `${safe(address)}.json`)
  const nameFile = (host: string) => path.join(root, 'names', `${safeHost(host)}.json`)
  const heldIn = (siteId: string) => path.join(root, 'held', safe(siteId))
  const list = async (dir: string) => (await readdir(dir).catch(() => [])).filter((f) => !f.endsWith('.part'))
  let counting: Promise<unknown> = Promise.resolve()
  return {
    live: (address) => readJson<LiveLine>(liveOf(address)),
    setLive: (address, line) => writeWhole(liveOf(address), JSON.stringify(line)),
    name: (host) => readJson<NameLine>(nameFile(host)),
    setName: (host, line) => (line ? writeWhole(nameFile(host), JSON.stringify(line)) : rm(nameFile(host), { force: true })),
    async file(key) {
      try {
        const body = await readFile(fileOf(key))
        const type = await readFile(`${fileOf(key)}.type`, 'utf8')
        return { type, body: new Uint8Array(body) }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
    },
    async putFile(key, file) {
      await writeWhole(fileOf(key), file.body)
      await writeWhole(`${fileOf(key)}.type`, file.type)
    },
    hasFile: (key) => stat(`${fileOf(key)}.type`).then(() => true, () => false),
    hold: (post) => writeWhole(path.join(heldIn(post.siteId), `${safe(post.id)}.json`), JSON.stringify(post)),
    async held() {
      const out: FormPost[] = []
      for (const site of await list(path.join(root, 'held')))
        for (const f of await list(heldIn(site))) {
          const post = await readJson<FormPost>(path.join(heldIn(site), f)).catch(() => null)
          if (post) out.push(post)
        }
      return out
    },
    heldCount: async (siteId) => (await list(heldIn(siteId))).length,
    drop: (post) => rm(path.join(heldIn(post.siteId), `${safe(post.id)}.json`), { force: true }),
    count(siteId, day) {
      const file = path.join(root, 'visits', `${safe(siteId)}.json`)
      const next = counting.then(async () => {
        const all = (await readJson<Record<string, number>>(file).catch(() => null)) ?? {}
        await writeWhole(file, JSON.stringify({ ...all, [day]: (all[day] ?? 0) + 1 }))
      })
      counting = next.catch(() => undefined)
      return next
    },
    visits: async (siteId) => (await readJson<Record<string, number>>(path.join(root, 'visits', `${safe(siteId)}.json`)).catch(() => null)) ?? {},
  }
}

/** The app's calls over a store the app can reach itself. */
export function hostingOver(store: SiteStore): SiteHosting {
  return {
    async putVersion({ siteId, versionId, files }) {
      for (const f of files) await store.putFile({ siteId, versionId, path: f.path }, { type: f.type, body: typeof f.body === 'string' ? new TextEncoder().encode(f.body) : f.body })
      for (const f of files) if (!(await store.hasFile({ siteId, versionId, path: f.path }))) throw new Error('A file of the website did not arrive')
    },
    setOnline: ({ address, siteId, versionId }) => store.setLive(address, { siteId, versionId, state: 'online', at: new Date().toISOString() }),
    async takeOffline({ address, siteId }) {
      const line = await store.live(address)
      if (line?.siteId === siteId && line.state !== 'closed') await store.setLive(address, { ...line, state: 'closed', at: new Date().toISOString() })
    },
    keepClosed: ({ address, siteId, versionId }) => store.setLive(address, { siteId, versionId, state: 'closed', at: new Date().toISOString() }),
    waiting: async () => (await store.held()).length,
    setName: ({ host, line }) => store.setName(host, line),
    async dropName({ host, siteId }) {
      if ((await store.name(host))?.siteId === siteId) await store.setName(host, null)
    },
    async status({ address }): Promise<HostStatus> {
      const line = await store.live(address)
      return { line, visits: line ? await store.visits(line.siteId) : {}, held: line ? await store.heldCount(line.siteId) : 0 }
    },
  }
}

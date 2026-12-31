/**
 * A host somewhere else, used when SITES_HOST_URL is set. The app holds one
 * key and makes the calls ./serve.ts answers (hostApi). It can't tell who is
 * there: the Cloudflare Worker (deploy/sites/worker.ts) and our own server
 * (scripts/site-host.ts) answer with the same code.
 */
import type { HostStatus, SiteHosting } from './types'

const TIMEOUT_MS = 20_000

export function remoteHosting(opts: { url: string; key: string; fetch?: typeof fetch }): SiteHosting {
  const base = opts.url.replace(/\/+$/, '')
  const call = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const res = await (opts.fetch ?? fetch)(`${base}/__host/${path}`, { ...init, headers: { authorization: `Bearer ${opts.key}`, ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`The website host answered ${res.status}`)
    return res.json()
  }
  const line = (address: string, body: unknown) => call(`live/${address}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const status = (address: string) => call(`live/${address}`) as Promise<HostStatus>
  return {
    async putVersion({ siteId, versionId, files }) {
      const at = (path: string) => `files/${siteId}/${versionId}?path=${encodeURIComponent(path)}`
      for (const f of files) await call(at(f.path), { method: 'PUT', body: f.body as BodyInit, headers: { 'content-type': f.type } })
      for (const f of files) if (!((await call(at(f.path))) as { there?: boolean }).there) throw new Error('A file of the website did not arrive')
    },
    setOnline: async ({ address, siteId, versionId }) => void (await line(address, { siteId, versionId, state: 'online', at: new Date().toISOString() })),
    async takeOffline({ address, siteId }) {
      const now = await status(address)
      if (now.line?.siteId === siteId && now.line.state !== 'closed') await line(address, { ...now.line, state: 'closed', at: new Date().toISOString() })
    },
    keepClosed: async ({ address, siteId, versionId }) => void (await line(address, { siteId, versionId, state: 'closed', at: new Date().toISOString() })),
    status: ({ address }) => status(address),
    setName: async ({ host, line }) => void (await call(`names/${host}`, { method: 'PUT', body: JSON.stringify(line), headers: { 'content-type': 'application/json' } })),
    dropName: async ({ host, siteId }) => void (await call(`names/${host}?site=${siteId}`, { method: 'DELETE' })),
    waiting: async () => Number(((await call('waiting')) as { count: number }).count),
  }
}

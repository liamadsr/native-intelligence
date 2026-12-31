/**
 * Customers' websites on Cloudflare: one Worker, one R2 bucket (README.md).
 * It answers visitors with the same code as the host on a person's own
 * machine (web/src/lib/sites/hosting/serve.ts), so the two can't differ.
 *
 * Everything is in the bucket, whose reads always see the last write: going
 * online, going back and closing a site show at the next visit.
 *
 *   files/<site>/<version>/<path>   one version, never changed
 *   live/<address>                  the one line: which version visitors get
 *   names/<host>                    a customer's own name, or a free one that sends on
 *   held/<site>/<post>              form posts waiting for the app
 *   visits/<site>                   pages opened per day
 */
import { deliverHeld, hostApi, serveSite, type ServeContext } from '../../web/src/lib/sites/hosting/serve'
import type { FileKey, FormPost, LiveLine, NameLine, SiteStore } from '../../web/src/lib/sites/hosting/types'

interface R2Object {
  key: string
  etag: string
  httpMetadata?: { contentType?: string }
}
interface R2Body extends R2Object {
  json<T>(): Promise<T>
  arrayBuffer(): Promise<ArrayBuffer>
}
export interface Bucket {
  get(key: string): Promise<R2Body | null>
  head(key: string): Promise<R2Object | null>
  put(key: string, value: string | Uint8Array, options?: { httpMetadata?: { contentType?: string }; onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }): Promise<R2Object | null>
  delete(key: string): Promise<void>
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: R2Object[]; truncated: boolean; cursor?: string }>
}
export interface Env {
  SITES: Bucket
  SITES_DOMAIN: string
  APP_URL: string
  SITES_HOST_KEY: string
}
interface Later {
  waitUntil(work: Promise<unknown>): void
}

export function bucketStore(bucket: Bucket): SiteStore {
  const fileOf = (k: FileKey) => `files/${k.siteId}/${k.versionId}${k.path}`
  const read = async <T>(key: string): Promise<T | null> => (await bucket.get(key))?.json<T>() ?? null
  const list = async (prefix: string) => {
    const keys: string[] = []
    let cursor: string | undefined
    do {
      const page = await bucket.list({ prefix, cursor })
      keys.push(...page.objects.map((o) => o.key))
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
    return keys
  }
  return {
    live: (address) => read<LiveLine>(`live/${address}`),
    setLive: async (address, line) => void (await bucket.put(`live/${address}`, JSON.stringify(line))),
    name: (host) => read<NameLine>(`names/${host}`),
    setName: async (host, line) => void (await (line ? bucket.put(`names/${host}`, JSON.stringify(line)) : bucket.delete(`names/${host}`))),
    async file(key) {
      const found = await bucket.get(fileOf(key))
      return found && { type: found.httpMetadata?.contentType ?? 'application/octet-stream', body: new Uint8Array(await found.arrayBuffer()) }
    },
    putFile: async (key, file) => void (await bucket.put(fileOf(key), file.body, { httpMetadata: { contentType: file.type } })),
    hasFile: async (key) => !!(await bucket.head(fileOf(key))),
    hold: async (post) => void (await bucket.put(`held/${post.siteId}/${post.id}`, JSON.stringify(post))),
    async held() {
      const out: FormPost[] = []
      for (const key of await list('held/')) {
        const post = await read<FormPost>(key).catch(() => null)
        if (post) out.push(post)
      }
      return out
    },
    heldCount: async (siteId) => (await list(`held/${siteId}/`)).length,
    drop: (post) => bucket.delete(`held/${post.siteId}/${post.id}`),
    // Two visits at once: the later writer reads again. After three tries one visit goes uncounted.
    async count(siteId, day) {
      const key = `visits/${siteId}`
      for (let i = 0; i < 3; i++) {
        const now = await bucket.get(key)
        const all = now ? await now.json<Record<string, number>>() : {}
        if (await bucket.put(key, JSON.stringify({ ...all, [day]: (all[day] ?? 0) + 1 }), { onlyIf: now ? { etagMatches: now.etag } : { etagDoesNotMatch: '*' } })) return
      }
    },
    visits: async (siteId) => (await read<Record<string, number>>(`visits/${siteId}`)) ?? {},
  }
}

const contextOf = (env: Env, later?: Later): ServeContext => ({
  store: bucketStore(env.SITES),
  domain: env.SITES_DOMAIN.toLowerCase(),
  app: env.APP_URL.replace(/\/+$/, ''),
  key: env.SITES_HOST_KEY,
  later: later && ((work) => later.waitUntil(work)),
})

const worker = {
  async fetch(request: Request, env: Env, later: Later): Promise<Response> {
    // Never a form sent in the open. What a certificate is asked with has to stay as it is.
    const url = new URL(request.url)
    if (url.protocol === 'http:' && !url.pathname.startsWith('/.well-known/')) return Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 308)
    const ctx = contextOf(env, later)
    return (await hostApi(request, ctx)) ?? (await serveSite(request, { ...ctx, visitor: request.headers.get('cf-connecting-ip') }))
  },
  /** Every minute: forms the app didn't take are handed over again. */
  async scheduled(_: unknown, env: Env, later: Later): Promise<void> {
    later.waitUntil(deliverHeld(contextOf(env)))
  },
}
export default worker

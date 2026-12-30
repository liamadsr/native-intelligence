/** The Cloudflare bucket, in memory. */
import type { Bucket } from '../../../../../deploy/sites/worker'

export function fakeBucket(): Bucket {
  const all = new Map<string, { body: Uint8Array; etag: string; type?: string }>()
  let n = 0
  const out = (key: string) => {
    const o = all.get(key)
    return o ? { key, etag: o.etag, httpMetadata: { contentType: o.type }, json: async <T,>() => JSON.parse(new TextDecoder().decode(o.body)) as T, arrayBuffer: async () => new Uint8Array(o.body).buffer } : null
  }
  return {
    get: async (k) => out(k),
    head: async (k) => out(k),
    async put(k, v, o) {
      const now = all.get(k)
      if (o?.onlyIf?.etagMatches && now?.etag !== o.onlyIf.etagMatches) return null
      if (o?.onlyIf?.etagDoesNotMatch && now) return null
      all.set(k, { body: typeof v === 'string' ? new TextEncoder().encode(v) : v, etag: String(++n), type: o?.httpMetadata?.contentType })
      return out(k)
    },
    delete: async (k) => void all.delete(k),
    // Two at a time, so paging is walked.
    async list({ prefix, cursor }) {
      const keys = [...all.keys()].filter((k) => k.startsWith(prefix)).sort()
      const from = Number(cursor ?? 0)
      return { objects: keys.slice(from, from + 2).map((k) => out(k)!), truncated: from + 2 < keys.length, cursor: String(from + 2) }
    },
  }
}

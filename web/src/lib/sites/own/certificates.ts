/**
 * The padlock for a customer's own address. On Cloudflare each such name is
 * registered with the zone ("custom hostnames"), which then gets and renews
 * its certificate. On our own server there is nothing to register: Caddy asks
 * the host whether a name is ours and gets the certificate at the first visit
 * (deploy/sites/server). Only this file knows about Cloudflare's part, and
 * what it keeps can be made again from customer_site_domain.
 */
export interface Certificates {
  /** Registers a name, or finds it registered; its id there. */
  add(host: string): Promise<string>
  /** Null: it isn't registered there any more. */
  ready(id: string): Promise<boolean | null>
  remove(id: string): Promise<void>
}

const env = (name: string) => process.env[name]?.trim() || null
type Named = { id: string; hostname?: string; status?: string; ssl?: { status?: string } | null }

export function cloudflareNames(opts: { zone: string; token: string; fetch?: typeof fetch }): Certificates {
  const base = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(opts.zone)}/custom_hostnames`
  const call = async <T>(path: string, init: RequestInit = {}): Promise<{ status: number; result: T | null }> => {
    const res = await (opts.fetch ?? fetch)(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000) })
    const json = (await res.json().catch(() => null)) as { result?: T } | null
    return { status: res.status, result: res.ok ? (json?.result ?? null) : null }
  }
  return {
    async add(host) {
      const have = await call<Named[]>(`?hostname=${encodeURIComponent(host)}`)
      const same = have.result?.find((n) => n.hostname === host)
      if (same) return same.id
      const made = await call<Named>('', { method: 'POST', body: JSON.stringify({ hostname: host, ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } } }) })
      if (!made.result) throw new Error(`The certificate service answered ${made.status}`)
      return made.result.id
    },
    async ready(id) {
      const { result, status } = await call<Named>(`/${encodeURIComponent(id)}`)
      if (status === 404) return null
      if (!result) throw new Error(`The certificate service answered ${status}`)
      return result.status === 'active' && result.ssl?.status === 'active'
    },
    async remove(id) {
      const { status } = await call(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (status !== 404 && status >= 300) throw new Error(`The certificate service answered ${status}`)
    },
  }
}

/** Null: the host gets certificates by itself. */
export function certificates(): Certificates | null {
  const [zone, token] = [env('SITES_CLOUDFLARE_ZONE'), env('SITES_CLOUDFLARE_TOKEN')]
  return zone && token ? cloudflareNames({ zone, token }) : null
}

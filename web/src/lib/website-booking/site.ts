/**
 * Calling a business's website: only the host its owner typed, only https, no
 * redirect followed, never a private address, and every call signed with the
 * connection's own secret. Nothing of a call is logged. Server only.
 */
import { decryptCredential } from '@/lib/crypto/credentials'
import { ensurePublicMcpUrl, type AddressLookup } from '@/lib/mcp-client/url-guard-dns'
import { signature } from './keys'
import type { Connection } from './store'

const TIMEOUT_MS = 10_000
const ANSWER_MAX = 2_000_000

export interface SiteDeps {
  fetchImpl?: typeof fetch
  lookup?: AddressLookup
  now?: () => number
  secretOf?: (encrypted: string) => string
  /** How long this call may take: the practice booking calls back here three times before it answers. */
  timeoutMs?: number
}

export type SiteAnswer = { ok: true; data: unknown } | { ok: false; why: string }

/** What a website sent, up to a size; null past it. */
async function textOf(res: Response): Promise<string | null> {
  if (Number(res.headers.get('content-length') ?? '0') > ANSWER_MAX) return null
  const reader = res.body?.getReader()
  if (!reader) return ''
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > ANSWER_MAX) {
      await reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  return Buffer.concat(parts).toString('utf8')
}

/** One signed call. Never throws: `why` is plain words, without anything of the call. */
export async function callSite(c: Pick<Connection, 'host' | 'secret_encrypted'>, path: 'check' | 'changed', body: Record<string, unknown>, deps: SiteDeps = {}): Promise<SiteAnswer> {
  const url = `https://${c.host}/api/calendar/${path}`
  try {
    await ensurePublicMcpUrl(url, deps.lookup)
  } catch {
    return { ok: false, why: 'Its address can’t be used' }
  }
  const text = JSON.stringify(body)
  const time = String(Math.floor((deps.now ?? Date.now)() / 1000))
  let res: Response
  try {
    res = await (deps.fetchImpl ?? fetch)(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', 'X-NI-Time': time, 'X-NI-Signature': signature((deps.secretOf ?? decryptCredential)(c.secret_encrypted), time, text) },
      body: text,
    })
    if (res.status >= 300 && res.status < 400) {
      const to = hostIn(res.headers.get('location'), url)
      return { ok: false, why: to && to !== c.host ? `It sends calls on to ${to}. Connect that address instead` : 'It sends calls on to another page' }
    }
    if (res.status === 401) return { ok: false, why: 'It didn’t accept our signature. Check its signing secret' }
    if (res.status === 404) return { ok: false, why: 'It isn’t set up for this yet' }
    if (!res.ok) return { ok: false, why: `It answered with an error (${res.status})` }
    const answer = await textOf(res)
    if (answer === null) return { ok: false, why: 'Its answer was too long' }
    return { ok: true, data: JSON.parse(answer) }
  } catch (err) {
    return { ok: false, why: err instanceof SyntaxError ? 'Its answer made no sense' : 'It didn’t answer' }
  }
}

function hostIn(location: string | null, base: string): string | null {
  try {
    return location ? new URL(location, base).hostname : null
  } catch {
    return null
  }
}

/** name.com's Core API (docs.name.com), as a Seller. The only file that knows it. */
import type { Answer, Seller } from './seller'
import type { Found, Owner } from './types'

type Json = Record<string, unknown>
const cents = (v: unknown) => Math.round(Number(v) * 100)
const at = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)

export const contactOf = (o: Owner) => ({ firstName: o.first, lastName: o.last, ...(o.company ? { companyName: o.company } : {}), address1: o.street, city: o.city, state: o.state, zip: o.zip, country: o.country, email: o.email, phone: o.phone })
const everyContact = (o: Owner) => ({ registrant: contactOf(o), admin: contactOf(o), tech: contactOf(o), billing: contactOf(o) })

/** A username ending in "-test" is name.com's own test system: nothing there is real. */
export function nameComSeller(opts: { user: string; token: string; fetch?: typeof fetch }): Seller {
  const base = `https://${opts.user.endsWith('-test') ? 'api.dev.name.com' : 'api.name.com'}/core/v1/`
  const auth = `Basic ${Buffer.from(`${opts.user}:${opts.token}`).toString('base64')}`
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Json }> => {
    const res = await (opts.fetch ?? fetch)(base + path, { method, headers: { authorization: auth, 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000), redirect: 'error' })
    return { status: res.status, json: ((await res.json().catch(() => null)) as Json | null) ?? {} }
  }
  /** A read or a change that costs nothing: it works, or it throws. The message never holds what was sent. */
  const must = async (method: string, path: string, body?: unknown): Promise<Json> => {
    const { status, json } = await call(method, path, body)
    if (status >= 300) throw new Error(`name.com answered ${status} to ${method} ${path.replace(/^domains\/[^:/]+/, 'domains/…')}`)
    return json
  }
  /** One that costs money. */
  const buy = async (path: string, body: unknown, headers?: Record<string, string>): Promise<Answer> => {
    let got: { status: number; json: Json }
    try {
      got = await call('POST', path, body, headers)
    } catch {
      return { did: 'unsure' }
    }
    if (got.status < 300) return { did: 'done' }
    // 409: this very press is being worked on. 429 and 5xx say nothing about the name.
    if (got.status === 409 || got.status === 408 || got.status === 429 || got.status >= 500) return { did: 'unsure' }
    const said = `${String(got.json.message ?? '')} ${String(got.json.details ?? '')}`
    if (got.status === 402) console.error('[domains] name.com: our balance there doesn’t cover this order. Nothing can be bought until it does.')
    else console.warn(`[domains] name.com refused with ${got.status}`)
    return { did: 'no', why: /price/i.test(said) ? 'price' : /not available|unavailable|already registered|taken/i.test(said) ? 'taken' : 'refused' }
  }
  const path = (name: string) => `domains/${name}`
  return {
    id: 'name.com',
    async look(names) {
      const json = await must('POST', 'domains:checkAvailability', { domainNames: names, purchaseType: 'registration' })
      const got = new Map((Array.isArray(json.results) ? (json.results as Json[]) : []).map((r) => [String(r.domainName).toLowerCase(), r]))
      return names.map((name): Found => {
        const r = got.get(name)
        const [first, renew] = [cents(r?.purchasePrice), cents(r?.renewalPrice)]
        // Without both prices there is nothing honest to offer.
        if (!r?.purchasable || !(first > 0) || !(renew > 0)) return { name, first: 0, renew: 0, state: 'taken' }
        return { name, first, renew, state: r.premium || (r.purchaseType && r.purchaseType !== 'registration') ? 'special' : 'free' }
      })
    },
    async restorePrices(endings) {
      const json = await must('GET', `tldpricing?duration=1&perPage=25&${endings.map((e) => `tlds=${e}`).join('&')}`)
      const got = new Map((Array.isArray(json.pricing) ? (json.pricing as Json[]) : []).map((p) => [String(p.tld).replace(/^\./, '').toLowerCase(), cents(p.domainRestorationPrice)]))
      return Object.fromEntries(endings.map((e) => [e, (got.get(e) ?? 0) > 0 ? got.get(e)! : null]))
    },
    async renewPrice(name) {
      const price = cents((await must('GET', `${path(name)}:getPricing?years=1`)).renewalPrice)
      if (!(price > 0)) throw new Error('name.com gave no renewal price')
      return price
    },
    register: ({ name, owner, cents: price, key }) =>
      buy('domains', { domain: { domainName: name, contacts: everyContact(owner), privacyEnabled: true, autorenewEnabled: false, locked: true }, purchasePrice: price / 100, purchaseType: 'registration', years: 1 }, { 'X-Idempotency-Key': key }),
    async order(name, since) {
      const json = await must('GET', `orders?domainName=${encodeURIComponent(name)}`)
      const orders = (Array.isArray(json.orders) ? (json.orders as Json[]) : [])
        // One from before is another purchase of the same name. Ten minutes, for clocks that differ.
        .filter((o) => !at(o.createDate) || Date.parse(at(o.createDate)!) > Date.parse(since) - 10 * 60_000)
        .sort((a, b) => Number(b.id) - Number(a.id))
      if (!orders.length) return 'none'
      const status = String(orders[0].status ?? orders[0].orderStatus)
      return status === 'success' ? 'done' : status === 'failed' ? 'failed' : 'open'
    },
    renew: ({ name, cents: price }) => buy(`${path(name)}:renew`, { years: 1, purchasePrice: price / 100 }),
    async held(name) {
      const { status, json } = await call('GET', path(name))
      if (status === 404) return null
      const expiresAt = at(json.expireDate)
      if (status >= 300 || !expiresAt) throw new Error(`name.com answered ${status} to a look at a name`)
      // Country endings (.co) have no email to confirm, says docs.name.com.
      const owner = ((json.contacts as Json | undefined)?.registrant ?? {}) as Json
      return { expiresAt, locked: json.locked !== false, lockedUntil: at(json.transferLockExpiresAt), confirmed: owner.isVerified === true || /\.[a-z]{2}$/.test(name) }
    },
    async setOwner(name, owner) {
      await must('POST', `${path(name)}:setContacts`, { contacts: everyContact(owner) })
    },
    async setLocked(name, locked) {
      await must('PATCH', path(name), { locked })
    },
    async code(name) {
      const code = (await must('GET', `${path(name)}:getAuthCode`)).authCode
      if (typeof code !== 'string' || !code) throw new Error('name.com gave no code')
      return code
    },
    async sendAgain(name) {
      const { contacts } = await must('GET', path(name))
      const id = ((contacts as Json | undefined)?.registrant as Json | undefined)?.verificationId
      if (!id) return 'no'
      const { status, json } = await call('POST', `contacts/verify/${encodeURIComponent(String(id))}:resend`, {})
      if (status === 429) return 'recent'
      if (status >= 300) throw new Error(`name.com answered ${status} to sending an email again`)
      return json.sent === false ? 'recent' : 'sent'
    },
    async setLines(name, lines) {
      const json = await must('GET', `${path(name)}/records`)
      const have = (Array.isArray(json.records) ? (json.records as Json[]) : []).map((r) => ({ id: r.id, type: String(r.type), host: String(r.host ?? '').replace(/^@$/, ''), value: String(r.answer).replace(/\.$/, '') }))
      for (const l of lines) {
        const same = have.filter((r) => r.host === l.host && ['A', 'AAAA', 'CNAME', 'ANAME'].includes(r.type))
        // Only what stands in the way of our line goes; email and everything else stays.
        for (const r of same) if (r.type !== l.type || r.value !== l.value) await must('DELETE', `${path(name)}/records/${String(r.id)}`)
        if (!same.some((r) => r.type === l.type && r.value === l.value)) await must('POST', `${path(name)}/records`, { type: l.type, host: l.host, answer: l.value, ttl: 300 })
      }
    },
  }
}

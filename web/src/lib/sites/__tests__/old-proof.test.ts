import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkCode, CODES_PER_DAY, domainOf, googleShows, isTheirs, proveWithBuilder, proveWithGoogle, sendCode, type ProofDeps } from '../old/proof'
import { getOld, proofOf } from '../old/store'
import { linkAllowed, linkOf } from '../outside-links'
import type { CustomerSite } from '../types'
import { ANA, sitesDb, WS } from './fixtures'

vi.mock('@/lib/seo/google/source', () => ({ listSearchConsoleSites: vi.fn() }))
vi.mock('@/lib/website/store', () => ({ getLiveSite: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))

const site = { id: 's', workspaceId: WS } as CustomerSite
let { db } = sitesDb()
let code = ''
const mail = vi.fn(async (m: { text?: string; to: unknown }) => ((code = /\d{6}/.exec(m.text ?? '')![0]), { data: { id: 'x' }, error: null }))
const deps = (over: ProofDeps = {}): ProofDeps => ({ mail: mail as never, ...over })
const old = async () => (await getOld(db, 'o'))!
const HOST = 'www.fernhill.example'

beforeEach(() => {
  ;({ db } = sitesDb({ customer_site_import: [{ id: 'o', site_id: 's', url: `https://${HOST}/`, host: HOST, state: 'found', look: {}, found: null, chosen: null, code: null, tries: 0, created_at: '', updated_at: 'u' }] }))
  mail.mockClear()
})

describe('a code by email', () => {
  it('shows it is theirs when they read it, once', async () => {
    expect(await sendCode(db, site, await old(), 'Ana@fernhill.example', ANA, deps())).toEqual({ ok: true })
    expect(await isTheirs(db, 's', HOST)).toBe(false)
    expect(JSON.stringify(await old())).not.toContain(code)
    expect(await checkCode(db, site, 'o', code, ANA)).toEqual({ ok: true })
    expect(await isTheirs(db, 's', HOST)).toBe(true)
    expect(await checkCode(db, site, 'o', code, ANA)).toMatchObject({ ok: false })
  })
  it('goes only to an address at that very domain', async () => {
    for (const to of ['ana@mail.example', 'ana@fernhill.example.evil.example', 'ana@evil.example', 'a@fernhill.example, b@evil.example', 'fernhill.example', 'ana@sub.fernhill.example']) expect(await sendCode(db, site, await old(), to, ANA, deps())).toMatchObject({ ok: false })
    expect(mail).not.toHaveBeenCalled()
  })
  it('allows five guesses, then none', async () => {
    await sendCode(db, site, await old(), 'ana@fernhill.example', ANA, deps())
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) expect(await checkCode(db, site, 'o', wrong, ANA)).toMatchObject({ ok: false })
    expect(await checkCode(db, site, 'o', code, ANA)).toMatchObject({ ok: false, error: expect.stringContaining('no longer works') })
  })
  it('ends after 15 minutes, and there are a few a day', async () => {
    await sendCode(db, site, await old(), 'ana@fernhill.example', ANA, deps())
    expect(await checkCode(db, site, 'o', code, ANA, { now: () => Date.now() + 16 * 60_000 })).toMatchObject({ ok: false })
    for (let i = 1; i < CODES_PER_DAY; i++) await sendCode(db, site, await old(), 'ana@fernhill.example', ANA, deps())
    expect(await sendCode(db, site, await old(), 'ana@fernhill.example', ANA, deps())).toMatchObject({ ok: false, error: expect.stringContaining('today') })
  })
  it('is not for a host many people share', async () => {
    for (const host of ['sites.google.com', 'www.facebook.com', 'gmail.com']) expect(await sendCode(db, site, { ...(await old()), host }, `ana@${domainOf(host)}`, ANA, deps())).toMatchObject({ ok: false })
  })
})

describe('Google and the builder', () => {
  it('counts an owner of the whole site, not of a folder, nor a reader', () => {
    const p = (site_url: string, permission_level = 'siteOwner') => googleShows({ site_url, permission_level }, HOST)
    expect(p('sc-domain:fernhill.example')).toBe('fernhill.example')
    expect(p('https://fernhill.example/')).toBe('fernhill.example')
    expect(p('https://www.fernhill.example/shop/')).toBeNull()
    expect(p('https://other.example/')).toBeNull()
    expect(p('sc-domain:hill.example')).toBeNull()
    expect(p('sc-domain:fernhill.example', 'siteRestrictedUser')).toBeNull()
    expect(p('sc-domain:fernhill.example', 'siteUnverifiedUser')).toBeNull()
  })
  it('says what to do when Google isn’t connected', async () => {
    expect(await proveWithGoogle(db, site, HOST, ANA, { google: async () => ({ accounts: [], options: [] }) })).toMatchObject({ ok: false, error: expect.stringContaining('Connect Google') })
  })
  it('takes the address WordPress answered at, never one it only names', async () => {
    const as = (live: object) => ({ builder: async () => live as never })
    expect(await proveWithBuilder(db, site, HOST, ANA, as({ provider: 'wordpress', providerSiteId: 'https://evil.example/wp-json/', siteUrl: `https://${HOST}` }))).toMatchObject({ ok: false })
    expect(await proveWithBuilder(db, site, HOST, ANA, as({ provider: 'github', siteUrl: `https://${HOST}` }))).toMatchObject({ ok: false })
    expect(await proveWithBuilder(db, site, HOST, ANA, as({ provider: 'webflow', siteUrl: `https://${HOST}` }))).toMatchObject({ ok: false })
    expect(await proveWithBuilder(db, site, HOST, ANA, as({ provider: 'wordpress', providerSiteId: `https://${HOST}/wp-json/`, siteUrl: null }))).toEqual({ ok: true })
  })
  it('covers what is under the domain, and nothing that only ends like it', () => {
    const proofs = [{ domain: 'fernhill.example', kind: 'email' as const }]
    expect(proofOf(proofs, 'shop.fernhill.example')).toBeTruthy()
    expect(proofOf(proofs, 'myfernhill.example')).toBeNull()
    expect(proofOf([{ domain: 'shop.fernhill.example', kind: 'google' }], 'fernhill.example')).toBeNull()
  })
})

describe('links a page may carry', () => {
  it('are to places we know for what they are', () => {
    expect(linkOf('http://instagram.com/fernhill')).toMatchObject({ kind: 'social', label: 'Instagram', url: 'https://instagram.com/fernhill' })
    expect(linkOf('https://fernhill.square.site/')).toMatchObject({ kind: 'shop' })
    for (const bad of ['https://instagram.com.evil.example/x', 'https://evil.example/?u=instagram.com', 'javascript:alert(1)', 'https://user@instagram.com/x', 'https://instagram.com:8443/x', 'https://www.facebook.com/sharer/sharer.php?u=x', 'https://instagram.com/']) expect(linkOf(bad)).toBeNull()
  })
  it('keep our label, and a shop of their own only on their own old host', () => {
    expect(linkAllowed({ kind: 'social', label: 'Sign in', url: 'https://instagram.com/x' })).toBe(false)
    expect(linkAllowed({ kind: 'shop', label: 'Shop online', url: 'https://www.fernhill.example/shop/' }, 'fernhill.example')).toBe(true)
    expect(linkAllowed({ kind: 'shop', label: 'Shop online', url: 'https://evil.example/shop/' }, 'fernhill.example')).toBe(false)
  })
})

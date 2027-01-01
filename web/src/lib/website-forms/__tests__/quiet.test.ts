/** A form that went quiet: one email when its line is really gone, nothing in a slow week. */
import { describe, expect, it, vi } from 'vitest'
import { FORM_LINK_RE, formLink, hashCode, newCode } from '../link'
import { carriesLink, isQuiet, lookForLine, quietEmail, quietPass, usualWords, type QuietDeps } from '../quiet'
import { ANA, formsDb, WS } from './fixtures'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-26T12:00:00Z')
const code = newCode()
/** Two a week, the last on December 12. */
const times = Array.from({ length: 8 }, (_, i) => Date.parse('2026-12-12T09:00:00Z') - i * 3.5 * DAY)

function setup(over: Record<string, unknown> = {}, at = times) {
  const { db, tables } = formsDb({
    website_form: [{ id: 'f1', workspace_id: WS, created_by: ANA, name: 'Find Us', maker: 'code', state: 'working', entries: at.length, page_url: 'https://fernhill.localhost/find-us', link_hash: hashCode(code), last_entry_at: new Date(Math.max(...at)).toISOString(), looked_at: null, gone_at: null, told_at: null, ...over }],
    website_form_entry: at.map((t, i) => ({ id: `e${i}`, form_id: 'f1', test: false, received_at: new Date(t).toISOString() })),
  })
  const send = vi.fn(async () => ({ data: { id: 'm' }, error: null }))
  const pass = (look: QuietDeps['look'], now = NOW) => quietPass(db, { look, send: send as never, emailOf: async () => 'ana@fernhill-shop.localhost', now: () => now })
  return { tables, send, pass }
}

it('says the pace as a person would', () => {
  expect(usualWords(times)).toBe('two a week')
  expect(usualWords(times.map((_, i) => NOW - i * 15 * DAY))).toBe('two a month')
  expect(usualWords(times.slice(0, 4))).toBeNull()
})

describe('the check', () => {
  it('the line gone brings one email, after a second look, and never another', async () => {
    const { send, pass, tables } = setup()
    await pass(async () => 'gone')
    expect(send).not.toHaveBeenCalled()
    await pass(async () => 'gone', NOW + 2 * 3_600_000)
    expect(send).not.toHaveBeenCalled()
    expect(await pass(async () => 'gone', NOW + DAY + 1)).toEqual({ looked: 1, told: 1 })
    await pass(async () => 'gone', NOW + 3 * DAY)
    expect(send).toHaveBeenCalledTimes(1)
    expect(tables.website_form[0].gone_at).not.toBeNull()
    const mail = (send.mock.calls as unknown as Array<[{ to: string; subject: string; text: string }]>)[0][0]
    expect(mail.subject).toBe('Nothing has come through your Find Us form since December 12')
    expect(mail.text).toContain('You usually get two a week.')
  })
  it('a slow week with the line in place brings nothing', async () => {
    const { send, pass } = setup()
    for (let d = 0; d < 5; d++) await pass(async () => 'there', NOW + d * DAY + d)
    expect(send).not.toHaveBeenCalled()
  })
  it('a page that can’t be read brings nothing', async () => {
    const { send, pass, tables } = setup()
    for (let d = 0; d < 3; d++) await pass(async () => 'unknown', NOW + d * DAY + d)
    expect(send).not.toHaveBeenCalled()
    expect(tables.website_form[0].gone_at).toBeNull()
  })
  it('is not made before three usual gaps, under five entries, or for a form it can’t see', async () => {
    const look = vi.fn(async () => 'gone' as const)
    await setup().pass(look, Date.parse('2026-12-20T12:00:00Z'))
    await setup({}, times.slice(0, 4)).pass(look)
    await setup({ maker: 'typeform' }).pass(look)
    expect(look).not.toHaveBeenCalled()
    expect(isQuiet(times, Math.max(...times) + 10 * DAY)).toBe(false)
    expect(isQuiet(times, Math.max(...times) + 11 * DAY)).toBe(true)
  })
  it('an email that couldn’t be sent is sent the next day', async () => {
    const { send, pass } = setup()
    send.mockResolvedValueOnce({ data: null, error: { message: 'down' } } as never)
    for (let d = 0; d < 4; d++) await pass(async () => 'gone', NOW + d * DAY + d)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('looking for the line', () => {
  const pages = (over: Record<string, string | number>) => (async (url: string) => {
    const hit = over[new URL(url).pathname]
    return typeof hit === 'string' ? new Response(hit) : new Response('', { status: hit ?? 404 })
  }) as unknown as typeof fetch
  const url = 'https://fernhill.studio/find-us'
  const its = carriesLink(hashCode(code))
  it('finds it on the page or in its scripts', async () => {
    expect(formLink('https://nativeintelligence.dev', code)).toMatch(new RegExp(FORM_LINK_RE.source))
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': `<form data-copy="${formLink('https://nativeintelligence.dev', code)}">` }) })).toBe('there')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': '<script src="/a.js"></script>', '/a.js': `fetch("${formLink('https://nativeintelligence.dev', code)}")` }) })).toBe('there')
  })
  it('says gone only when it read all there is, and a form is still there', async () => {
    const form = '<form><input name="name"></form>'
    const line = `fetch("${formLink('https://nativeintelligence.dev', code)}")`
    const many = Array.from({ length: 41 }, (_, i) => `<script src="/s${i}.js"></script>`).join('')
    const all = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`/s${i}.js`, 'x']))
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': 'Back soon' }) })).toBe('unknown')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': form + many, ...all }) })).toBe('unknown')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': `${form}<script src="https://cdn.fernhill.example/app.js"></script>`, '/app.js': line }) })).toBe('there')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': `${form}<link rel="modulepreload" href="/late.js">`, '/late.js': line }) })).toBe('there')
  })
  it('another form’s link is not this one’s, and a script it can’t read proves nothing', async () => {
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': `<form></form>${formLink('https://nativeintelligence.dev', newCode())}` }) })).toBe('gone')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': '<script src="/a.js"></script>', '/a.js': 500 }) })).toBe('unknown')
    expect(await lookForLine(url, its, { fetchImpl: pages({ '/find-us': 503 }) })).toBe('unknown')
  })
})

it('the email never says "form form"', () => {
  expect(quietEmail({ name: 'Contact form', lastEntryAt: null }, 'two a week', 'https://x.localhost').title).toBe('Your Contact form went quiet')
})

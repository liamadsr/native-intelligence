/** What the owner is shown before the yes, and can change, through the page's own routes: a real crawl of a made-up site, real commits in a throwaway repository (./world.ts). */
import { agent, audit, live, open, ready, w, yes } from './bench'
import { describe, expect, it } from 'vitest'

describe('the review', () => {
  it('leaves one out, and the others go online without it', async () => {
    await open()
    const work = await ready()
    const title = work.items.find((i) => i.kind === 'missing-title')!
    expect(await w.press(audit, { action: 'leave_out', change_id: work.changeId, fix_ids: [title.id] })).toMatchObject({ ok: true })
    await w.settle()
    const now = (await w.list(audit)).work!
    expect(now.phase).toBe('review')
    expect(now.items.map((i) => i.kind)).not.toContain('missing-title')
    expect(now.headSha).not.toBe(work.headSha)
    // A yes to the version that was shown before is refused.
    expect(await yes(work)).toMatchObject({ code: 'CHANGED' })
    expect(await yes(now)).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).not.toContain('<title>')
    expect(live('index.html')).toContain('href="/shop"')
    expect(agent(await w.list(audit))).toEqual(['missing-title'])
    // One card was asked at a time, and only the first was announced.
    expect(w.rows('tool_approval').map((a) => [a.status, a.announce])).toEqual([['expired', true], ['approved', false]])
  })

  it('puts in the person’s own words, and refuses an empty one or a page that isn’t there', async () => {
    await open()
    const work = await ready()
    const title = work.items.find((i) => i.kind === 'missing-title')!
    const link = work.items.find((i) => i.kind === 'broken-internal-link')!
    const words = (item: typeof title, text: string, head = work) => w.press(audit, { action: 'words', change_id: head.changeId, fix_id: item.id, key: item.pages[0].key, words: text })
    expect(await words(title, '  ')).toMatchObject({ code: 'EMPTY' })
    expect(await words(link, '/not-there')).toMatchObject({ code: 'NOT_A_PAGE' })
    expect(await words(link, 'https://elsewhere.example/')).toMatchObject({ code: 'NOT_A_PAGE' })
    expect(await words(title, 'Weddings & "parties" <by Jane>')).toMatchObject({ ok: true })
    expect(await words(link, '/find-us')).toMatchObject({ ok: true })
    const now = (await w.list(audit)).work!
    await yes(now)
    await w.settle()
    expect(live('weddings.html')).toContain('<title>Weddings &amp; "parties" &lt;by Jane&gt;</title>')
    expect(live('index.html')).toContain('<a href="/find-us">Order a market bunch</a>')
    expect((await w.list(audit)).fixed[0].items.every((i) => i.state === 'fixed')).toBe(true)
  })

  it('“Don’t use these” closes it, and the list is as it was', async () => {
    await open()
    const before = agent(await w.list(audit))
    const work = await ready()
    expect(await w.press(audit, { action: 'dont_use', change_id: work.changeId })).toMatchObject({ ok: true })
    const list = await w.list(audit)
    expect(list.work).toBeNull()
    expect(agent(list)).toEqual(before)
    expect(w.site.pulls[0].state).toBe('closed')
  })

  it('leaves out what the run couldn’t find, and says so', async () => {
    await open()
    w.run = { cantFind: ['missing-title'] }
    const work = await ready()
    expect(work.items.find((i) => i.kind === 'missing-title')).toMatchObject({ state: 'cant', reason: expect.stringContaining('I couldn’t find where this is set') })
    expect(work.items.filter((i) => i.state === 'ready')).toHaveLength(3)
  })

  it('never shows a change with more in it than the fixes', async () => {
    await open()
    w.run = { stray: true }
    await w.press(audit, { action: 'start', kinds: ['missing-title'] })
    await w.settle()
    expect((await w.list(audit)).work).toMatchObject({ phase: 'failed', failed: 'The change held more than the fixes, so I stopped it.' })
    expect(w.rows('tool_approval')).toHaveLength(0)
  })

  it('never shows words the run made up', async () => {
    await open()
    w.run = { ownWords: true }
    const work = await ready(['readers', 'missing-title'])
    expect(work.items.map((i) => i.state)).toEqual(['ready', 'cant'])
    await yes((await w.list(audit)).work!)
    await w.settle()
    expect(live('weddings.html')).not.toContain('Something else')
  })

  it('stops while it prepares, and a late run puts nothing up', async () => {
    await open()
    await w.press(audit, { action: 'start', kinds: ['missing-title'] })
    for (const e of w.events.splice(0)) await w.handle(e)
    const work = (await w.list(audit)).work!
    expect(work.phase).toBe('preparing')
    expect(await w.press(audit, { action: 'stop', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect((await w.list(audit)).work).toBeNull()
    expect(w.rows('tool_approval')).toHaveLength(0)
  })
})

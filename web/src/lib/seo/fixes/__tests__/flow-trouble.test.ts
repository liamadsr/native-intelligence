/** What goes wrong on the way, and taking fixes off again, through the page's own routes: a real crawl of a made-up site, real commits in a throwaway repository (./world.ts). */
import { agent, audit, live, open, ready, w, yes } from './bench'
import { describe, expect, it } from 'vitest'

describe('when something goes wrong', () => {
  it('the website changed under a fix: nothing goes online, and it is written again', async () => {
    await open()
    const work = await ready()
    w.site.commit('main', 'Jane edits the wedding page', { 'weddings.html': live('weddings.html').replace('bouquets, arches and tables.</p>', 'bouquets, arches, tables and cakes.</p>') })
    w.site.deploy()
    expect(await yes(work)).toMatchObject({ code: 'PAGE_MOVED' })
    const moved = (await w.list(audit)).work!
    expect(moved.items.filter((i) => i.movedAt).map((i) => i.kind)).toEqual(['missing-title'])
    expect(w.site.calls.filter((c) => c.startsWith('PUT'))).toEqual([])
    expect(await w.press(audit, { action: 'prepare_again', change_id: moved.changeId })).toMatchObject({ ok: true })
    await w.settle()
    const again = (await w.list(audit)).work!
    expect(await yes(again)).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).toContain('tables and cakes.')
    expect(live('weddings.html')).toContain('<title>')
  })

  it('the host’s build fails: the site is as it was, and it can be built again', async () => {
    await open()
    const work = await ready()
    const before = w.site.served
    w.site.build = 'failure'
    await yes(work)
    await w.settle()
    const failed = (await w.list(audit)).work!
    expect(failed).toMatchObject({ phase: 'failed', merged: true, failed: 'Vercel stopped the new version while it was building it.' })
    expect(w.site.served).toBe(before)
    w.site.build = 'success'
    expect(await w.press(audit, { action: 'try_again', change_id: failed.changeId })).toMatchObject({ ok: true })
    await w.settle()
    const done = await w.list(audit)
    expect(done.work).toBeNull()
    expect(done.fixed[0].items.every((i) => i.state === 'fixed')).toBe(true)
    // And the batch, not the empty build, is what an undo takes off.
    expect(await w.press(audit, { action: 'undo', change_id: done.fixed[0].changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).not.toContain('<title>')
  })

  it('a failed build that is given up is taken out of the code', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.build = 'failure'
    await yes(work)
    await w.settle()
    w.site.build = 'success'
    expect(await w.press(audit, { action: 'drop', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(w.site.read('main', 'weddings.html')).not.toContain('<title>')
    const list = await w.list(audit)
    expect(list.work).toBeNull()
    expect(agent(list)).toContain('missing-title')
  })

  it('visitors still get the old page: “not showing yet”, looked at again, then back on the list', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.cached = true
    await yes(work)
    await w.settle()
    const late = await w.list(audit)
    expect(late.fixed[0].items[0]).toMatchObject({ state: 'not_showing', lookAgainAt: expect.any(String) })
    // Online is off the list, and can't be put there a second time.
    expect(agent(late)).not.toContain('missing-title')
    expect(await w.press(audit, { action: 'start', kinds: ['missing-title'] })).toMatchObject({ status: expect.any(Number), code: expect.any(String) })
    // Looking now counts for nothing while it is still old, and finds it once it isn't.
    await w.press(audit, { action: 'look', change_id: work.changeId })
    expect((await w.list(audit)).fixed[0].items[0].state).toBe('not_showing')
    w.site.cached = false
    w.site.deploy()
    await w.press(audit, { action: 'look', change_id: work.changeId })
    expect((await w.list(audit)).fixed[0].items[0].state).toBe('fixed')
  })

  it('missed twice, it is a problem again', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.cached = true
    await yes(work)
    await w.settle({ hour: true })
    const list = await w.list(audit)
    expect(w.rows('seo_fix')[0]).toMatchObject({ state: 'back', misses: 2 })
    expect(agent(list)).toContain('missing-title')
  })

  it('the coding run fails: it says so, and can be tried again', async () => {
    await open()
    w.run = { fails: true }
    await w.press(audit, { action: 'start', kinds: ['missing-title'] })
    await w.settle()
    const failed = (await w.list(audit)).work!
    expect(failed).toMatchObject({ phase: 'failed', merged: false })
    w.run = {}
    expect(await w.press(audit, { action: 'try_again', change_id: failed.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect((await w.list(audit)).work?.phase).toBe('review')
  })

  it('GitHub disconnected: refused in words', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.github = false
    expect(await yes(work)).toMatchObject({ status: 409, code: 'NO_GITHUB' })
  })
})

describe('undo', () => {
  it('takes the fixes off in one press, and puts them back', async () => {
    await open()
    const work = await ready()
    await yes(work)
    await w.settle()
    expect(await w.press(audit, { action: 'undo', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).not.toContain('<title>')
    const off = await w.list(audit)
    expect(off.fixed[0].items.every((i) => i.state === 'undone')).toBe(true)
    expect(agent(off)).toHaveLength(4)
    expect(await w.press(audit, { action: 'undo', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).toContain('<title>')
    expect((await w.list(audit)).fixed[0].items.every((i) => i.state === 'fixed')).toBe(true)
  })

  it('still works after a second change went online, and refuses when that changed the same lines', async () => {
    await open()
    const first = await ready(['missing-title'])
    await yes(first)
    await w.settle()
    const second = await ready(['readers'])
    await yes(second)
    await w.settle()
    expect(await w.press(audit, { action: 'undo', change_id: first.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).not.toContain('<title>')
    expect(live('robots.txt')).not.toContain('OAI-SearchBot')
    // Jane wrote over what the second fix changed.
    w.site.commit('main', 'Jane edits robots.txt', { 'robots.txt': 'User-agent: *\nAllow: /\n' })
    expect(await w.press(audit, { action: 'undo', change_id: second.changeId })).toMatchObject({ code: 'REVERT_FAILED' })
    expect((await w.list(audit)).fixed.some((f) => f.items.some((i) => i.kind === 'readers' && i.state === 'fixed'))).toBe(true)
  })
})

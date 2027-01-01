/** What a check finds, and a fix from the press to "seen on the live website", through the page's own routes: a real crawl of a made-up site, real commits in a throwaway repository (./world.ts). */
import { agent, audit, begin, check, kinds, live, open, ready, w, yes } from './bench'
import { MATE } from './world'
import { describe, expect, it } from 'vitest'

describe('what the check finds', () => {
  it('lists each problem once, with who can read the site and the questions', async () => {
    await open()
    const list = await w.list(audit)
    expect(agent(list)).toEqual(['readers', 'broken-internal-link', 'missing-title', 'missing-meta-description'])
    expect(list.rows.find((r) => r.kind === 'readers')).toMatchObject({ title: 'ChatGPT and Claude search can’t read your site', lines: 'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: Claude-SearchBot\nDisallow: /' })
    expect(list.rows.find((r) => r.kind === 'broken-internal-link')).toMatchObject({ total: 2 })
    // The page those links point at is the same problem, not another.
    expect(list.pages.gone).toBe(1)
    expect(kinds(list)).not.toContain('broken-page')
    // robots.txt's other names are let in, and keeping training bots out is no problem.
    expect(list.readers?.rows.filter((r) => !r.reads).map((r) => r.bot)).toEqual(['OAI-SearchBot', 'Claude-SearchBot'])
    expect(list.readers).toMatchObject({ training: false, visited: true })
    expect(list.questions?.map((q) => [q.question, q.state])).toEqual([['Do you deliver on Sundays?', 'open'], ['Where is your studio?', 'answered']])
    // Three messages, two people; nobody is named.
    expect(list.questions?.[0].asked).toContain('2 customers asked in your messages')
    expect(JSON.stringify(list)).not.toMatch(/Ana|Ben|Cleo/)
    expect(w.rows('seo_audit')[0].to_fix).toBe(kinds(list).length)
  })

  it('on someone else’s website reads robots.txt only, and offers nothing to press', async () => {
    await open('other')
    const list = await w.list(audit)
    expect(list).toMatchObject({ mode: 'other', canChange: false, questions: null, work: null })
    expect(list.rows.every((r) => r.plan === null && !r.canIgnore)).toBe(true)
    expect(list.readers?.visited).toBe(false)
    expect(w.site.visits.some((v) => /Googlebot|bingbot/.test(v.as ?? ''))).toBe(false)
    expect(await w.press(audit, { action: 'start', kinds: ['readers'] })).toMatchObject({ status: 409, code: 'NOT_HERE' })
  })

  it('on a builder or an unconnected website shows the steps, and changes nothing', async () => {
    for (const mode of ['builder', 'none'] as const) {
      await open(mode)
      const list = await w.list(audit)
      expect(list.mode).toBe(mode)
      expect(list.couldFix).toBe(4)
      expect(list.rows.filter((r) => r.kind !== 'questions').every((r) => r.plan === null && r.steps.length > 0)).toBe(true)
      expect(await w.press(audit, { action: 'start', kinds: ['readers'] })).toMatchObject({ status: 409 })
      expect(w.rows('website_change')).toHaveLength(0)
      w.end()
    }
  })

  it('a host that refuses a name is the host’s to change, never ours', async () => {
    begin()
    w.site.hostRefuses = ['PerplexityBot']
    await check()
    const list = await w.list(audit)
    expect(list.rows.find((r) => r.kind === 'readers_host')).toMatchObject({ group: 'owner', title: 'Your host turns Perplexity away', plan: null })
  })
})

describe('from Fix to seen on the live website', () => {
  it('prepares, shows, waits for the yes, puts online and reads the pages again', async () => {
    await open()
    const before = live('weddings.html')
    const work = await ready()
    expect(work.items.map((i) => [i.kind, i.state])).toEqual([['readers', 'ready'], ['broken-internal-link', 'ready'], ['missing-title', 'ready'], ['missing-meta-description', 'ready']])
    expect(work.items[2].pages[0]).toMatchObject({ where: 'Wedding Flowers', now: 'No title', new: 'Wedding Flowers in Portland | Fernhill Flowers' })
    expect(work.previewUrl).toContain('vercel.app')
    // Nothing is online, and the site's own branch is as it was.
    expect(live('weddings.html')).toBe(before)
    expect(w.site.calls.filter((c) => c.startsWith('PUT'))).toEqual([])

    expect(await yes(work)).toMatchObject({ ok: true })
    expect((await w.list(audit)).work?.phase).toBe('going')
    await w.settle()
    const done = await w.list(audit)
    expect(done.work).toBeNull()
    expect(done.fixed[0].items.every((i) => i.state === 'fixed' && i.pages.every((p) => p.seen === 'fixed'))).toBe(true)
    expect(agent(done)).toEqual([])
    expect(live('weddings.html')).toContain('<title>Wedding Flowers in Portland | Fernhill Flowers</title>')
    // Training bots stay out, as the owner had it.
    expect(live('robots.txt')).toContain('User-agent: GPTBot')
    expect(live('robots.txt')).not.toContain('OAI-SearchBot')
  })

  it('gives the run a brief that fences the website’s words', async () => {
    await open()
    await ready(['missing-title'])
    expect(w.requests[0]).toContain('[fix:1.1] page <<</weddings>>>')
    expect(w.requests[0]).toContain('new: <<<Wedding Flowers in Portland | Fernhill Flowers>>>')
  })

  it('takes one change at a time: the second of two presses waits', async () => {
    await open()
    const both = await Promise.all([w.press(audit, { action: 'start', kinds: ['missing-title'] }), w.press(audit, { action: 'start', kinds: ['missing-title'] })])
    expect(both.map((b) => b.status).sort()).toEqual([200, 409])
    expect(w.rows('website_change')).toHaveLength(1)
    expect(both.find((b) => b.status === 409)).toMatchObject({ code: 'OPEN_CHANGE' })
  })

  it('takes one yes: a second press merges nothing more', async () => {
    await open()
    const work = await ready(['missing-title'])
    const both = await Promise.all([yes(work), yes(work)])
    expect(both.filter((b) => b.ok === true)).toHaveLength(1)
    expect(w.site.calls.filter((c) => c.startsWith('PUT'))).toHaveLength(1)
  })

  it('only the person who connected the website can change it', async () => {
    await open()
    w.who = { ...w.who, userId: MATE }
    expect((await w.list(audit)).canChange).toBe(false)
    expect(await w.press(audit, { action: 'start', kinds: ['readers'] })).toMatchObject({ status: 409, code: 'NOT_CONNECTOR' })
    w.who = { ...w.who, userId: '00000000-0000-4000-8000-000000000001' }
    const work = await ready(['readers'])
    w.who = { ...w.who, userId: MATE }
    for (const action of ['put_online', 'dont_use', 'undo', 'leave_out']) expect((await w.press(audit, { action, change_id: work.changeId, head_sha: work.headSha, fix_ids: ['x'] })).status).toBe(404)
  })

  it('another change of the website holds every fix', async () => {
    await open()
    w.rows('website_change').push({ id: '00000000-0000-4000-8000-0000000000cc', workspace_id: w.who.workspaceId, site_id: w.rows('website_site')[0].id, kind: 'wire_form', state: 'preparing', requested_by: w.who.userId, request: 'x', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    expect((await w.list(audit)).busy).toMatchObject({ state: 'preparing' })
    expect(await w.press(audit, { action: 'start', kinds: ['readers'] })).toMatchObject({ code: 'OPEN_CHANGE' })
  })
})

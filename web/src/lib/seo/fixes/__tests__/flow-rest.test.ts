/** The customers' questions, and everything else on the list, through the page's own routes: a real crawl of a made-up site, real commits in a throwaway repository (./world.ts). */
import { agent, audit, begin, check, kinds, live, open, ready, w, yes } from './bench'
import { MATE } from './world'
import { describe, expect, it, vi } from 'vitest'

describe('questions', () => {
  it('puts the owner’s own answer on the page, and keeps it as a fact', async () => {
    await open()
    const q = (await w.list(audit)).questions![0]
    // No answer, nothing to add.
    expect(await w.press(audit, { action: 'start', kinds: ['questions'] })).toMatchObject({ code: 'NOTHING' })
    expect(await w.press(audit, { action: 'answer', id: q.id, answer: 'Not on Sundays. We deliver Tuesday to Saturday.' }, 'questions')).toMatchObject({ ok: true, saved: true })
    const work = await ready(['questions'])
    expect(work.items[0].pages[0]).toMatchObject({ question: q.question, new: 'Not on Sundays. We deliver Tuesday to Saturday.' })
    await yes(work)
    await w.settle()
    expect(live('index.html')).toContain('<p>Not on Sundays. We deliver Tuesday to Saturday.</p>')
    expect(w.rows('business_profile')[0].customer_facts).toBe('Do you deliver on Sundays? Not on Sundays. We deliver Tuesday to Saturday.')
    const list = await w.list(audit)
    expect(list.questions![0]).toMatchObject({ state: 'answered', put: 'online' })
    expect(kinds(list)).not.toContain('questions')
  })

  it('offers words from the business’s own notes, only to who ran the check', async () => {
    begin()
    w.questions = [{ question: 'Do you deliver on Sundays?', word: 'sunday' }]
    w.say('Ana', 'Do you deliver on Sunday?')
    w.files = [{ attachmentId: 'f1', fileName: 'Delivery rounds', snippet: 'No deliveries on Sunday or Monday.' }]
    await check()
    expect((await w.list(audit)).questions![0].note).toEqual({ quote: 'No deliveries on Sunday or Monday.', title: 'Delivery rounds', where: 'Drive' })
    w.who = { ...w.who, userId: MATE }
    expect((await w.list(audit)).questions![0].note).toBeNull()
  })

  it('calls nothing answered without the words on the page, and keeps quiet when unsure', async () => {
    begin()
    w.questions = [{ question: 'Do you deliver on Sundays?', word: 'sunday' }, { question: 'Where is your studio?', word: 'studio' }]
    w.say('Ana', 'Do you deliver on Sunday? Where is the studio?')
    w.say_instead.seo_questions = [
      { questions: [{ question: 'Do you deliver on Sundays?', from: [1] }, { question: 'Where is your studio?', from: [1] }, { question: 'Can Ana call 503-555-0142?', from: [1] }] },
      { questions: [{ number: 1, answered: 'yes', page: 1, quote: 'Yes, every Sunday until noon' }, { number: 2, answered: 'unsure', page: null, quote: null }] },
    ]
    await check()
    expect((await w.list(audit)).questions).toEqual([])
  })

  it('skips one, and adds the owner’s own', async () => {
    await open()
    const q = (await w.list(audit)).questions![0]
    await w.press(audit, { action: 'skip', id: q.id }, 'questions')
    expect((await w.list(audit)).questions!.map((x) => x.id)).not.toContain(q.id)
    expect(await w.press(audit, { action: 'add', question: 'Can I pick up after five?' }, 'questions')).toMatchObject({ ok: true })
    expect((await w.list(audit)).questions!.find((x) => x.question === 'Can I pick up after five?')).toMatchObject({ state: 'open', asked: 'You added this one' })
  })
})

describe('the rest of the list', () => {
  it('ignores a finding in every later check, and brings it back', async () => {
    await open()
    const row = (await w.list(audit)).rows.find((r) => r.kind === 'missing-title')!
    await w.press(audit, { action: 'ignore', kind: 'missing-title', keys: row.places.map((p) => p.key) })
    await check()
    const list = await w.list(audit)
    expect(agent(list)).not.toContain('missing-title')
    expect(list.ignored).toMatchObject([{ kind: 'missing-title' }])
    await w.press(audit, { action: 'unignore', keys: [list.ignored[0].key] })
    expect(agent(await w.list(audit))).toContain('missing-title')
  })

  it('“I did it, look again” looks at the live page, and believes only that', async () => {
    await open('builder')
    vi.setSystemTime(Date.now() + 60_000)
    expect(await w.press(audit, { action: 'look_mine', kind: 'missing-title' })).toMatchObject({ ok: true, fixed: 0, left: 1 })
    w.site.commit('main', 'By hand', { 'weddings.html': live('weddings.html').replace('<head>', '<head>\n<title>Wedding Flowers by Hand | Fernhill</title>') })
    w.site.deploy()
    expect(await w.press(audit, { action: 'look_mine', kind: 'missing-title' })).toMatchObject({ ok: true, fixed: 1, left: 0 })
    const list = await w.list(audit)
    expect(list.byHand).toHaveLength(1)
    expect(kinds(list)).not.toContain('missing-title')
    w.site.down = true
    expect(await w.press(audit, { action: 'look_mine', kind: 'missing-meta-description' })).toMatchObject({ code: 'NOT_READ' })
  })

  it('says when a problem was fixed once and came back', async () => {
    await open()
    await yes(await ready(['missing-title']))
    await w.settle()
    w.site.commit('main', 'A new template', { 'weddings.html': live('weddings.html').replace(/<title>.*<\/title>\n/, '') })
    w.site.deploy()
    vi.setSystemTime(Date.now() + 60_000)
    await check()
    expect((await w.list(audit)).rows.find((r) => r.kind === 'missing-title')?.fixedBefore).toEqual(expect.any(String))
  })

  it('lets companies train on the pages, or not, and search tools keep what they had', async () => {
    await open()
    expect(await w.press(audit, { action: 'start', kinds: ['training'], let_training: true })).toMatchObject({ ok: true })
    await w.settle()
    await yes((await w.list(audit)).work!)
    await w.settle()
    expect(live('robots.txt')).not.toContain('GPTBot')
    expect(live('robots.txt')).toContain('User-agent: OAI-SearchBot\nDisallow: /')
  })

  it('a website that doesn’t answer ends the check with words, not a list', async () => {
    begin()
    w.site.down = true
    await check()
    expect(w.rows('seo_audit')[0]).toMatchObject({ status: 'failed', error_detail: expect.any(String) })
  })
})

/** What must never happen on the way to the website: a yes to lines that weren't shown, a press that does the opposite, somebody's notes or the business's facts in the wrong hands. Through the page's own routes (./world.ts). */
import { agent, audit, begin, check, live, open, ready, w, yes } from './bench'
import { MATE, OWNER, WS } from './world'
import { describe, expect, it, vi } from 'vitest'

/** Presses are a minute apart: which change is the newest goes by its time. */
const later = () => vi.setSystemTime(Date.now() + 60_000)
const row = (id: string) => w.rows('seo_fix').find((f) => f.id === id)!

describe('what is shown is what goes online', () => {
  it('after “Change it” the lines are the new version’s, and only the fix’s own link moved', async () => {
    await open()
    const work = await ready(['broken-internal-link'])
    const link = work.items[0]
    expect(link.diff).toContain('+<p><a href="/shop">Order a market bunch</a></p>')
    expect(await w.press(audit, { action: 'words', change_id: work.changeId, fix_id: link.id, key: link.pages[0].key, words: '/' })).toMatchObject({ ok: true })
    const now = (await w.list(audit)).work!
    expect(now.items[0].diff).toContain('+<p><a href="/">Order a market bunch</a></p>')
    expect(now.items[0].diff).not.toContain('+<p><a href="/shop">Order')
    expect(w.site.git(['rev-list', w.site.pulls[0].branch]).includes(String(row(link.id).commit_sha))).toBe(true)
    await yes(now)
    await w.settle()
    expect(live('index.html')).toContain('<a href="/">Home</a> <a href="/shop">Shop</a>')
    expect(live('index.html')).toContain('<a href="/">Order a market bunch</a>')
  })

  it('a place left out is gone from the lines too', async () => {
    await open()
    for (const [i, q] of (await w.list(audit)).questions!.entries()) await w.press(audit, { action: 'answer', id: q.id, answer: `Answer number ${i + 1}.` }, 'questions')
    await w.press(audit, { action: 'add', question: 'Do you take cards?' }, 'questions')
    const added = (await w.list(audit)).questions!.find((q) => q.question === 'Do you take cards?')!
    await w.press(audit, { action: 'answer', id: added.id, answer: 'Yes, every card.' }, 'questions')
    const work = await ready(['questions'])
    const item = work.items[0]
    expect(item.pages.length).toBeGreaterThan(1)
    const last = item.pages.at(-1)!
    expect(item.diff).toContain(last.new)
    expect(await w.press(audit, { action: 'leave_out', change_id: work.changeId, fix_id: item.id, key: last.key })).toMatchObject({ ok: true })
    expect((await w.list(audit)).work!.items[0].diff).not.toContain(last.new)
  })

  it.each(['<script src="/x.js"></script>', '<a href="https://elsewhere.example/">x</a>'])('a run that adds %s is stopped', async (extra) => {
    await open()
    w.run = { extra }
    await w.press(audit, { action: 'start', kinds: ['missing-title'] })
    await w.settle()
    expect((await w.list(audit)).work).toMatchObject({ phase: 'failed', failed: 'The change held more than the fixes, so I stopped it.' })
    expect(w.rows('tool_approval')).toHaveLength(0)
  })

  it('an address in the owner’s own answer is theirs to add, and is said before the yes', async () => {
    await open()
    const q = (await w.list(audit)).questions![0]
    await w.press(audit, { action: 'answer', id: q.id, answer: 'See https://rounds.example/sundays for the days.' }, 'questions')
    const work = await ready(['questions'])
    expect(work.outside).toEqual(['rounds.example'])
  })
})

describe('a press does what it says, whatever failed before', () => {
  it('“Try again” on an undo that failed to build takes the fixes off, and “Put them back” still works', async () => {
    await open()
    const work = await ready(['missing-title'])
    await yes(work)
    await w.settle()
    w.site.build = 'failure'
    later()
    await w.press(audit, { action: 'undo', change_id: work.changeId })
    await w.settle()
    expect((await w.list(audit)).work).toMatchObject({ phase: 'failed', undo: 'undo' })
    expect(live('weddings.html')).toContain('<title>')
    w.site.build = 'success'
    later()
    expect(await w.press(audit, { action: 'undo', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).not.toContain('<title>')
    expect((await w.list(audit)).fixed[0].items[0].state).toBe('undone')
    later()
    expect(await w.press(audit, { action: 'undo', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(live('weddings.html')).toContain('<title>')
  })

  it('leaving out a failed batch twice never puts it back', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.build = 'failure'
    await yes(work)
    await w.settle()
    later()
    await w.press(audit, { action: 'drop', change_id: work.changeId })
    await w.settle()
    expect(w.site.read('main', 'weddings.html')).not.toContain('<title>')
    w.site.build = 'success'
    later()
    expect(await w.press(audit, { action: 'drop', change_id: work.changeId })).toMatchObject({ ok: true })
    await w.settle()
    expect(w.site.read('main', 'weddings.html')).not.toContain('<title>')
    expect(live('weddings.html')).not.toContain('<title>')
  })

  it('a late look at a batch that was undone changes nothing', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.cached = true
    await yes(work)
    await w.settle()
    w.site.cached = false
    later()
    await w.press(audit, { action: 'undo', change_id: work.changeId })
    await w.settle()
    await w.handle({ name: 'seo/fix.live', data: { workspaceId: WS, changeId: work.changeId } }, { looks: 1 })
    expect(row(work.items[0].id).state).toBe('undone')
    expect(agent(await w.list(audit))).toContain('missing-title')
  })
})

describe('the second read', () => {
  it('a website that doesn’t answer is not a miss', async () => {
    await open()
    const work = await ready(['missing-title'])
    await yes(work)
    for (const e of w.events.splice(0)) await w.handle(e)
    w.site.down = true
    await w.settle({ hour: true })
    expect(row(work.items[0].id)).toMatchObject({ state: 'not_showing', misses: 0 })
  })

  it('a check long after the last look that still finds it lists it again', async () => {
    await open()
    const work = await ready(['missing-title'])
    w.site.cached = true
    await yes(work)
    await w.settle()
    vi.setSystemTime(Date.now() + 5 * 3_600_000)
    await check()
    expect(agent(await w.list(audit))).toContain('missing-title')
  })
})

describe('what gets prepared', () => {
  it('pages that share a title each get their own', async () => {
    begin()
    const shared = '<title>Fernhill Flowers in Portland, Oregon</title>'
    const same = (f: string) => w.site.read('main', f)!.replace(/<title>.*<\/title>\n/, '').replace('<head>', `<head>\n${shared}`)
    w.site.commit('main', 'One title', { 'shop.html': same('shop.html'), 'find-us.html': same('find-us.html') })
    w.site.deploy()
    await check()
    const work = await ready(['duplicate-title'])
    expect(work.items[0].pages.length).toBeGreaterThan(0)
    await yes(work)
    await w.settle()
    expect((await w.list(audit)).fixed[0].items[0].state).toBe('fixed')
    expect(live('shop.html')).not.toContain(shared)
  })
})

describe('whose words, and whose say', () => {
  const noted = async () => {
    begin()
    w.questions = [{ question: 'Do you deliver on Sundays?', word: 'sunday' }]
    w.say('Ana', 'Do you deliver on Sunday?')
    w.files = [{ attachmentId: 'f1', fileName: 'Delivery rounds', snippet: 'No deliveries on Sunday or Monday.' }]
    await check()
    return (await w.list(audit)).questions![0].id
  }

  it('a note from somebody else’s documents can’t be seen or used, in any check', async () => {
    const id = await noted()
    w.who = { ...w.who, userId: MATE }
    expect(await w.press(audit, { action: 'use_note', id }, 'questions')).toMatchObject({ status: 400 })
    expect(w.rows('seo_question')[0].answer ?? null).toBeNull()
    // The mate's own check finds nothing of the sort in their documents, and shows nothing of the owner's.
    w.files = []
    w.questions = []
    await check()
    expect((await w.list(audit)).questions![0].note).toBeNull()
    w.who = { ...w.who, userId: OWNER }
  })

  it('a member can’t answer for the business, and an admin’s answer leaves the owner’s facts alone', async () => {
    const id = await noted()
    w.who = { ...w.who, userId: MATE }
    const mate = w.rows('member').find((m) => m.user_id === MATE)!
    mate.role = 'member'
    expect(await w.press(audit, { action: 'answer', id, answer: 'Always.' }, 'questions')).toMatchObject({ status: 403 })
    mate.role = 'admin'
    expect(await w.press(audit, { action: 'answer', id, answer: 'Not on Sundays.' }, 'questions')).toMatchObject({ ok: true, saved: false })
    expect(w.rows('business_profile')[0].customer_facts).toBeNull()
  })

  it('a customer’s question is looked at again, even when nobody asks it in this check', async () => {
    await open()
    const q = (await w.list(audit)).questions!.find((x) => x.question === 'Do you deliver on Sundays?')!
    expect(q.state).toBe('open')
    w.site.commit('main', 'Jane answers it', { 'shop.html': live('shop.html').replace('Market bunches are back.', 'We deliver every Sunday until noon.') })
    w.site.deploy()
    w.tables.chat_messages = []
    await check()
    expect((await w.list(audit)).questions!.find((x) => x.id === q.id)?.state).toBe('answered')
  })
})

it('before the migration, a website change carries no fixes and goes on as it did', async () => {
  const { fixesOfChange } = await import('../store')
  const q: Record<string, unknown> = {}
  for (const k of ['select', 'eq', 'or']) q[k] = () => q
  q.order = async () => ({ data: null, error: { code: '42P01', message: 'relation "seo_fix" does not exist' } })
  expect(await fixesOfChange({ from: () => q } as never, WS, 'c1')).toEqual([])
})

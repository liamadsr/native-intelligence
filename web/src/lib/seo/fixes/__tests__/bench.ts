/** What the fix list's tests share: one world a test, its check of the website, and the two presses most of them make. */
import { World, type Mode } from './world'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import type { FixListView } from '../types'

export let w: World
export let audit: string
vi.setConfig({ testTimeout: 30_000 })
let clock: ReturnType<typeof setInterval>

export function begin(mode: Mode = 'github') {
  w = new World(mode)
}
export async function check() {
  audit = await w.audit()
}

/** The kinds on the list, and those the agent can fix. */
export const kinds = (l: FixListView) => l.rows.filter((r) => r.group !== 'small').map((r) => r.kind)
export const agent = (l: FixListView) => l.rows.filter((r) => r.group === 'agent').map((r) => r.kind)
/** A file as visitors get it. */
export const live = (path: string) => w.site.read(w.site.served, path)!

/** A checked website with three customers' questions. */
export async function open(mode: Mode = 'github') {
  begin(mode)
  w.questions = [
    { question: 'Do you deliver on Sundays?', word: 'sunday' },
    { question: 'Where is your studio?', word: 'studio is at' },
  ]
  w.say('Ana', 'Hi, do you deliver on Sunday?')
  w.say('Ben', 'Could you bring them Sunday morning?', 'I mean Sunday, can you?')
  w.say('Cleo', 'Where is the studio is at?')
  await check()
}

/** Every agent's row (or these) prepared and waiting for the yes. */
export async function ready(only?: string[]) {
  const list = await w.list(audit)
  const out = await w.press(audit, { action: 'start', kinds: only ?? agent(list) })
  expect(out).toMatchObject({ ok: true })
  await w.settle()
  const now = await w.list(audit)
  expect(now.work?.phase).toBe('review')
  return now.work!
}
export const yes = async (work: { changeId: string; headSha: string | null }) => w.press(audit, { action: 'put_online', change_id: work.changeId, head_sha: work.headSha })

beforeEach(() => {
  // The crawl waits between two requests to one site: those waits pass quickly here.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  clock = setInterval(() => vi.advanceTimersByTime(250), 1)
})
afterEach(() => {
  clearInterval(clock)
  w?.end()
  vi.useRealTimers()
})

// @vitest-environment jsdom
/** The pop-up for a person with no AI: which refusal says what, what it offers, and that every refusal of the kind reaches it. */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const info = vi.hoisted(() => vi.fn())
const localStt = vi.hoisted(() => vi.fn())
vi.mock('@/lib/toast', () => ({ toast: { info } }))
vi.mock('@/lib/local-modules', () => ({ getLocalModule: localStt, LOCAL_STT_MODULE_ID: 'local-stt' }))

import { AGENT_NOT_SET_UP_MESSAGE, AGENT_SETUP_PATH, NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE, NO_TRANSCRIPT_CODE, ON_DEVICE_ONLY_MESSAGE } from '@/lib/billing/free-account'
import { onOpenAppPage } from '@/lib/navigation-events'
import { asksOutLoud, CHOOSE_PLAN_PATH, NO_AI_TOAST_ID, NO_AI_WORDS, NO_TRANSCRIPT_PLAN_ONLY, noAiCase, QUIET_HEADERS, saysNoAi, showNoAi, type NoAiCase } from '../no-ai'

const usage = (reason: string, more: object = {}) => ({ error: 'Usage limit exceeded', reason, isPaidPlan: false, ...more })

beforeEach(() => {
  info.mockReset()
  localStt.mockReset().mockResolvedValue(null)
})

describe('noAiCase', () => {
  it.each<[string, number, unknown, NoAiCase | null]>([
    ['a free account', 429, usage('free_account', { message: AGENT_NOT_SET_UP_MESSAGE }), 'not_set_up'],
    ['a free account, no words', 429, usage('free_account'), 'not_set_up'],
    ['a free account where only ours will do', 429, usage('free_account', { message: NEEDS_SEAT_MESSAGE }), 'needs_plan'],
    ['a paid feature', 403, { error: NEEDS_SEAT_MESSAGE, code: NEEDS_SEAT_CODE }, 'needs_plan'],
    ['Studio', 403, { error: NEEDS_SEAT_MESSAGE, code: 'NEEDS_SEAT' }, 'needs_plan'],
    ['the meeting assistant', 400, { error: NEEDS_SEAT_MESSAGE, code: 'NEEDS_SEAT' }, 'needs_plan'],
    ['a call with no transcript', 429, { error: ON_DEVICE_ONLY_MESSAGE, code: NO_TRANSCRIPT_CODE, reason: 'free_account' }, 'no_transcript'],
    ['outside the demo', 429, usage('demo_workspace_only', { message: 'x' }), 'demo_only'],
    ['the demo’s budget', 429, usage('demo_cost_limit_exceeded', { message: 'x' }), 'demo_budget'],
    ['a plan that ended', 429, usage('subscription_required'), 'not_active'],
    ['a feature their ChatGPT plan can’t run', 429, usage('chatgpt_plan_unsupported'), 'not_on_chatgpt'],
    ['a limit without a plan', 429, usage('cost_limit_exceeded'), 'used_up'],
    ['a paying person over the month', 429, usage('cost_limit_exceeded', { isPaidPlan: true }), null],
    ['some other 429', 429, { error: 'Too many requests' }, null],
    ['some other 403', 403, { error: 'Forbidden', code: 'FORBIDDEN' }, null],
    ['an answer that worked', 200, usage('free_account'), null],
    ['no body', 429, null, null],
  ])('%s', (_, status, body, expected) => expect(noAiCase(status, body)).toBe(expected))
})

describe('asksOutLoud', () => {
  it('is for what a person asked: no reads, no work of the app’s own', () => {
    const none = new Headers()
    expect(asksOutLoud('POST', '/api/account/chat/eve-session', none)).toBe(true)
    expect(asksOutLoud('get', '/api/account/seo/overview', none)).toBe(false)
    expect(asksOutLoud('POST', '/api/deepgram-token', new Headers(QUIET_HEADERS))).toBe(false)
    expect(asksOutLoud('POST', '/api/local-agent/jobs', none)).toBe(false)
    expect(asksOutLoud('POST', '/api/ai/index-content', none)).toBe(false)
  })
})

describe('showNoAi', () => {
  const buttons = () => {
    const opts = info.mock.calls[0][1]
    return [opts.action, opts.cancel].filter(Boolean) as { label: string; onClick: () => void }[]
  }

  it.each(Object.keys(NO_AI_WORDS) as NoAiCase[])('%s: one id, never timed, a plan to choose, no price', async (what) => {
    await showNoAi(what)
    const [title, opts] = info.mock.calls[0]
    expect(opts).toMatchObject({ id: NO_AI_TOAST_ID, duration: Infinity, action: { label: 'Choose a plan' } })
    expect(title).not.toMatch(/\.$/)
    expect(`${title} ${opts.description}`).not.toMatch(/[$€£]|\d/)
    expect(buttons().map((b) => b.label)).toEqual(what === 'not_set_up' ? ['Choose a plan', 'Set up Claude Code'] : ['Choose a plan'])
  })

  it('opens the pages its buttons name', async () => {
    const opened: string[] = []
    const off = onOpenAppPage((path) => opened.push(path))
    await showNoAi('not_set_up')
    buttons().forEach((b) => b.onClick())
    off()
    expect(opened).toEqual([CHOOSE_PLAN_PATH, AGENT_SETUP_PATH])
  })

  it('offers on-device transcription only where it can run', async () => {
    await showNoAi('no_transcript')
    expect(info.mock.calls[0][1].description).toBe(NO_TRANSCRIPT_PLAN_ONLY)
    info.mockReset()
    localStt.mockResolvedValue({ id: 'local-stt' })
    await showNoAi('no_transcript')
    expect(info.mock.calls[0][1].description).toBe(NO_AI_WORDS.no_transcript.description)
    expect(buttons().map((b) => b.label)).toEqual(['Choose a plan', 'Turn it on'])
  })
})

it('saysNoAi knows the refusals’ own words, and only those', () => {
  expect(saysNoAi(new Error(NEEDS_SEAT_MESSAGE))).toBe(true)
  expect(saysNoAi('Couldn’t start: Usage limit exceeded')).toBe(true)
  expect(saysNoAi('Too many requests')).toBe(false)
  expect(saysNoAi(null)).toBe(false)
})

/**
 * Every refusal for want of a plan has to reach the pop-up. A route sends one
 * of two shapes: the usage check's own answer passed on, or the "needs a paid
 * seat" sentence with a code `noAiCase` knows. A new sentence, or the sentence
 * without its code, would reach nobody.
 */
describe('no refusal is left out', () => {
  const root = join(process.cwd(), 'src')
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path)
      return /\.tsx?$/.test(name) ? [path] : []
    })
  const sources = [...files(join(root, 'app/api')), ...files(join(root, 'lib'))].map((path) => ({ path: relative(root, path), text: readFileSync(path, 'utf8') }))

  it('sends the paid-seat sentence with a code the pop-up knows', () => {
    // Said in words by an agent or a job, or by the pop-up's own code: no response of a route.
    const SAID_ELSEWHERE = new Set(['lib/ai/auth.ts', 'lib/ai/tools/text-setup.ts', 'lib/inngest/agent-run-functions.ts', 'lib/inngest/usage-guard.ts', 'lib/prospecting/plan-refused.ts'])
    const senders = sources.filter((f) => f.text.includes('NEEDS_SEAT_MESSAGE') && !SAID_ELSEWHERE.has(f.path))
    expect(senders.length).toBeGreaterThan(5)
    const without = senders.filter((f) => !/NEEDS_SEAT_CODE|'NEEDS_SEAT'|'EVAL_NEEDS_SEAT'|'needs_seat'|FREE_ACCOUNT_REASON/.test(f.text)).map((f) => f.path)
    expect(without).toEqual([])
  })

  it('gates a route by a sentence that is known', () => {
    // Asks, and refuses nobody aloud: a call without notes, a customer text not sent, a flag in the answer.
    const QUIET = new Set(['app/api/account/team-calls/route.ts', 'app/api/account/phone/route.ts', 'app/api/calls/live/route.ts', 'app/api/account/workspace/invites/route.ts'])
    const silent = sources
      .filter((f) => f.path.startsWith('app/api/') && /\b(lacksPaidSeat|closedToFreeAccount)\(/.test(f.text) && !QUIET.has(f.path))
      .filter((f) => !/NEEDS_SEAT_CODE|NEEDS_SEAT'|NO_TRANSCRIPT_CODE/.test(f.text))
      .map((f) => f.path)
    expect(silent).toEqual([])
  })

  it('has words for every reason the usage check gives', () => {
    const reasons = new Set<string>()
    for (const name of readdirSync(join(process.cwd(), 'supabase/migrations')).filter((n) => n.endsWith('.sql'))) {
      const sql = readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8')
      if (!sql.includes('check_ai_usage_limit')) continue
      for (const [, reason] of sql.matchAll(/'([a-z_]+(?:_exceeded|_required|_unsupported|_exhausted|_only)|free_account)'/g)) reasons.add(reason)
    }
    expect(reasons).toContain('free_account')
    for (const reason of reasons) expect(noAiCase(429, usage(reason)), reason).not.toBeNull()
  })
})

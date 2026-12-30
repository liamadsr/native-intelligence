/**
 * Who may let a free account through (free-account.server.ts). A free account
 * never runs our models: every usage check refuses it unless its caller says
 * which job it hands to the person's own agent. This file is the list of those
 * callers, and of the ways past or around the check. A new one fails here until
 * somebody has looked at it: does the work really go to the person's own
 * agent, and is there no way from it to our models?
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const files = (readdirSync(join(root, 'src'), { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__') && !/\.test\.tsx?$/.test(f))
  .map((f) => join(root, 'src', f))
const text = new Map(files.map((f) => [relative(root, f), readFileSync(f, 'utf8')]))
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const where = (re: RegExp) => [...text].flatMap(([f, s]) => [...code(s).matchAll(re)].map((m) => `${f}: ${m[1] ?? ''}`)).sort()

describe('callers that let a free account through', () => {
  it('are these, each naming its job', () => {
    expect(where(/ownAgent: ((?:'(?:main_messages|main_scheduled|dreamer|helpers|meetings|briefings|memory|recording_notes|drafts|handed_over)'))/g)).toEqual([
      // The chat's mint: it must answer handOver, or it refuses.
      "src/app/api/account/chat/eve-session/route.ts: 'main_messages'",
      "src/app/api/account/chat/eve-session/route.ts: 'main_messages'",
      "src/app/api/account/leads/[contactId]/reply/route.ts: 'drafts'",
      "src/app/api/ai/index-content/route.ts: 'memory'",
      "src/app/api/ai/live-agent/route.ts: 'meetings'",
      // A call FROM the person's own agent, already at work.
      "src/app/api/local-agent/agent/tool/route.ts: 'handed_over'",
      "src/lib/agent-events/router-deps.ts: 'main_scheduled'",
      "src/lib/email/arrival-drafts.ts: 'drafts'",
      "src/lib/inngest/agent-memory-functions.ts: 'memory'",
      "src/lib/inngest/dreamer.ts: 'dreamer'",
      "src/lib/inngest/look-ahead.ts: 'briefings'",
      "src/lib/inngest/memory-capture-functions.ts: 'memory'",
      // A customer's website: runUtilityTask sends it to their own agent, or refuses.
      "src/lib/sites/write.ts: 'drafts'",
    ].sort())
  })

  it('and a home turn, by its reason, but never a text (its reply is a text we pay for)', () => {
    expect(code(text.get('src/lib/chat/home-turn-server.ts')!)).toContain("const ownAgent = data.reason === 'text' ? undefined : (ownAgentJobOfTurn(data) ?? undefined)")
  })

  it('pass through one door, used here', () => {
    expect(where(/(freeAccountMayRun)\(/g).filter((l) => !l.startsWith('src/lib/billing/')).map((l) => l.split(':')[0])).toEqual([
      'src/lib/agent-run/delegation.ts',
      'src/lib/ai/auth.ts',
      'src/lib/inngest/usage-guard.ts',
      'src/lib/inngest/usage-guard.ts',
      'src/lib/inngest/usage-guard.ts',
      'src/lib/packs/memory-learning.ts',
    ])
  })

  it('and nobody asks the database themselves without it, or without refusing', () => {
    // Each of these reads `allowed` (or refuses by the seat), and so refuses a free account.
    expect([...new Set(where(/rpc\(\s*'(check_ai_usage_limit)'/g).map((l) => l.split(':')[0]))]).toEqual(RAW_CALLERS)
  })
})

/** Every file that calls the gate directly. Looked at on 2026-12-29. */
const RAW_CALLERS = [
  'src/lib/agent-run/delegation.ts',
  'src/lib/ai/auth.ts',
  'src/lib/ai/jobs/store.ts',
  'src/lib/billing/free-account.server.ts',
  'src/lib/chatgpt/plan-route.ts',
  'src/lib/coding/ci-fix.ts',
  'src/lib/coding/proactive.ts',
  'src/lib/demo/demo-mode.ts',
  'src/lib/flows/run-skill.ts',
  'src/lib/inngest/usage-guard.ts',
  'src/lib/packs/memory-learning.ts',
  'src/lib/seo/plan.ts',
  'src/lib/work/auto-attempt.ts',
]

describe('the last stop', () => {
  const guarded: Array<[string, RegExp]> = [
    ['src/lib/eve/utility/run-utility.ts', /refuseOurModels\(userId/],
    ['src/lib/ai/embeddings.ts', /refuseOurModels\(userId/],
    ['src/lib/ai/gemini-embeddings.ts', /refuseOurModels\(userId/],
    ['src/lib/web-research/plan-deep-search.ts', /refuseOurModels\(userId/],
    ['src/lib/local-agent/web-tools.ts', /refuseOurModels\(ctx\.userId/],
    ['src/app/api/calls/live/route.ts', /lacksPaidSeat\(caller\.userId\)/],
    ['src/lib/cloud-browser/host.ts', /refuseOurModels\(ref\.userId/],
    ['src/lib/team-calls/notes-store.ts', /refuseOurModels\(await billedUser/],
    ['src/lib/team-calls/recorder.ts', /callNotesClosed\(svc/],
    ['src/lib/studio/server/jobs.ts', /PAID_JOB_KINDS\.has\(kind\) && \(await closedToFreeAccount\(/],
    // Every text goes out through one of these (or is a sign-up code, or a second try of one already sent).
    ['src/lib/chat/text-turn-server.ts', /closedToFreeAccount\(args\.userId[\s\S]*closedToFreeAccount\(args\.ownerUserId/],
    ['src/lib/payments/deliver.ts', /closedToFreeAccount\(null, [^,]+, args\.workspaceId\)/],
    ['src/lib/customers/booking.ts', /closedToFreeAccount\(null, [^,]+, booking\.workspaceId\)/],
    ['src/lib/links/oauth-link.ts', /closedToFreeAccount\(args\.userId/],
    ['src/lib/ai/tools/text-setup.ts', /closedToFreeAccount\(userId/],
    ['src/app/api/internal/work-run/spec/route.ts', /refuseAgentSpec\(claims\.userId/],
    ['src/app/api/internal/agent-run/spec/route.ts', /refuseAgentSpec\(claims\.userId/],
    ['src/app/api/internal/skill-run/spec/route.ts', /refuseAgentSpec\(claims\.runAsUserId/],
    ['src/app/api/internal/live-agent/spec/route.ts', /refuseAgentSpec\(claims\.userId/],
    // The chat's spec runs the usage check itself, with no opt-in.
    ['src/lib/chat/chat-run-rebuild.ts', /checkUsageLimits\(claims\.userId, undefined, \{ chatgptPlan: true, workspaceId: claims\.workspaceId \}\)/],
    ['src/app/api/deepgram-token/route.ts', /checkUsageLimits\(user\.id\)/],
  ]
  it.each(guarded)('stands in %s', (file, re) => {
    expect(code(text.get(file)!)).toMatch(re)
  })

  it('stands in the spec route of every agent our server runs', () => {
    const specs = [...text.keys()].filter((f) => /^src\/app\/api\/internal\/[^/]+\/spec\/route\.ts$/.test(f)).sort()
    // Chat: above. Utility: run-utility. The researcher has no spec route: its own route refuses (onboarding/research).
    expect(specs.filter((f) => !/refuseAgentSpec\(/.test(text.get(f)!))).toEqual(SPEC_ELSEWHERE)
  })
})

const SPEC_ELSEWHERE = ['src/app/api/internal/chat/spec/route.ts', 'src/app/api/internal/utility/spec/route.ts']

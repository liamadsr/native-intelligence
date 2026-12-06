/**
 * POST /api/internal/work-run/tool   (token via header)
 *
 * INTERNAL-ONLY tool-dispatch for the eve `work-agent` runtime (Loops v3 work
 * proposals — docs/loop-engine/WORK-PROPOSALS-DESIGN.md). The eve agent's
 * workspace tools are thin PROXIES: their `execute` posts here with { toolName,
 * input }. This route runs the REAL tool — the same `createTools()` the gateway
 * path builds, with its real Zod schema and execute body — so the Next-coupled
 * tool code never has to compile into the separate eve Nitro runtime.
 *
 * ── The two security boundaries this route owns ─────────────────────────────
 * 1. AUTH: the shared internal secret (constant-time) proves the caller is our
 *    own eve runtime; the HMAC-signed run token proves + scopes the run; the
 *    agent_run row (looked up by the token's run id AND workspace) must be a
 *    `kind = 'workspace'` run, so a coding-run token never gets this surface,
 *    and must not be canceled/canceling (409 RUN_NOT_ACTIVE).
 * 2. CEILING (STRUCTURAL, server-side): a work run's surface is exactly the
 *    registry tools whose required `sideEffect` classification is 'read' or
 *    'internal-write' (WORK_RUN_ADMITTED_SIDE_EFFECTS in @/lib/ai/tool-registry
 *    → computeWorkRunCeiling) — or, for an ATTEMPTED run (agent_run.origin),
 *    the narrower drafting ceiling (read + artifact writes; ceilingForWorkRun),
 *    narrowed again to the teammate's own classes and allowlist when a
 *    teammate does it unattended (B PR 4), and to the delegating chat's own
 *    ceiling for chat work and its handoffs. A follow-up CHAT turn's token
 *    (`chat`, bots v3 Phase 5) may add two things, both attended: its bot's
 *    follow-through grants (attended-only tools such as revise_email_draft),
 *    and, with a skill picked in the run chat's composer (`skillId`, bots v4),
 *    the tools that skill selects, capped to the RUN'S OWN CLASSES (drafting
 *    for an attempted run, read + internal-write for a person-started one:
 *    workRunClassProfile), to the bot's attended chat ceiling and to the chat
 *    bound (skillChatTurnTools). A skill never gives a run more than the run
 *    itself may do, and every other token gets exactly the run's ceiling. Any tool nobody has
 *    classified as admitted is out. The requested tool MUST be in that set —
 *    RE-DERIVED here, never from anything model-visible. Even though the eve
 *    resolver only advertises ceiling tools, an out-of-ceiling call (e.g.
 *    `publish_draft`, `push_action_to_jira`, `update_skill`, `accept_proposal`,
 *    `delete_action`) is rejected here regardless of what the model believes.
 *    The eve resolver and this gate call the SAME ceilingForWorkRunTurn(run,
 *    claims), so the advertised surface and the enforced ceiling are one
 *    thing.
 *
 * 3. THE CALLER (src/lib/safety/caller.ts, the one trust authority): the
 *    run's own turns are unattended, a follow-up chat turn (`chat`) is the
 *    person. Past the ceiling a call must pass callerMayCall for that class
 *    (403 CALLER_NOT_ALLOWED otherwise). The ceiling already admits nothing
 *    it denies; it is the second fence.
 *
 * 4. A RUN ON THE PERSON'S COMPUTER'S MODEL (models-and-jobs phase 4,
 *    agent_run.local_model_device_id): its model's answers come from a model
 *    we don't run, so they are untrusted. Every risky call it asks for
 *    (riskClassOf: an external write, a delete, an automation write, an
 *    outside app's tool) is held before it runs, whatever the reviewer's
 *    mode (gateRiskyCall, mustEnforce + alwaysHold, refused NEEDS_PERSON: the
 *    run asks the person instead). Its own turns only; a follow-up chat turn
 *    is the person's (and runs on our models).
 *
 * Tenancy (workspaceId, userId) comes ONLY from the verified token. The tools are
 * constructed exactly as the skill-run branch does: a service-role client +
 * createTools(userId, supabase, workspaceId), plus the read-only search_tools
 * meta-tool (discovery is never a mutation, so it stays reachable).
 */
import { NextResponse } from 'next/server'
import {
  extractInternalSecret,
  verifyInternalSecret,
  extractAgentRunToken,
  verifyAgentRunToken,
} from '@/lib/agent-run/agent-run-token'
import { runWorkRunToolCall, type ToolCallBody } from '@/lib/agent-run/work-run-tool-call'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  // Gate 1: our-infrastructure caller.
  if (!verifyInternalSecret(extractInternalSecret(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  // Gate 2: a valid run token — the authoritative source of tenancy + routing.
  const claims = verifyAgentRunToken(extractAgentRunToken(request))
  if (!claims) {
    return NextResponse.json({ error: 'invalid or expired run token' }, { status: 401 })
  }

  // Gate 3: the token must belong to a WORK run in the claimed workspace. Coding
  // and work runs mint tokens with the same key and the same claim shape, so a
  // valid signature alone does not say which kind of run this is. Re-derive it
  // from the row, the same way rebuildWorkRunSpec does.
  //
  // Status: a CANCELED (or canceling) run gets no more tool calls — that covers
  // the window between the user's cancel and run-work-eve's cancel poll aborting
  // the session. Every other status dispatches: live runs obviously, and settled
  // completed/failed runs because the user's follow-up chat
  // (api/account/agent-runs/[id]/chat, CHATTABLE_STATUSES) keeps acting through
  // these same tools after the run settles. Its writes are the agent's, for
  // this person (the activity log).
  let body: ToolCallBody
  try {
    body = (await request.json()) as ToolCallBody
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 })
  }
  const answered = await runWorkRunToolCall(claims, body)
  return NextResponse.json(answered.body, { status: answered.status })
}

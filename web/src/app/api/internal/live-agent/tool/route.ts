/**
 * POST /api/internal/live-agent/tool   (token via header; body { toolName, input })
 *
 * INTERNAL-ONLY tool dispatch for the eve `live-agent` mount (LIVE-AGENT-DESIGN
 * §5.3). The mount's workspace tools are thin PROXIES whose `execute` posts
 * here; this route runs the REAL tool — the createLiveAgentTools +
 * buildLiveAgentReadTools factories, assembled into the ceiling-built map
 * (assembleLiveAgentToolSet) — so the Next-coupled tool code never compiles into
 * the eve runtime. Since the cloud route's model call moved to eve this is the
 * ONLY place the cloud live agent's tools execute (the cloud route runs none
 * in-process; /stage calls only propose_change + write_summary), using /stage's
 * calling convention (a synthetic `{}` options object); neither factory changes.
 *
 * Past the gates the call runs in src/lib/live-agent/live-tool-call.ts, which a
 * turn on the person's own coding agent shares.
 *
 * ── The two security boundaries this route owns ─────────────────────────────
 * 1. AUTH: the shared internal secret (constant-time) proves the caller is our
 *    own eve runtime; the HMAC-signed run token proves + scopes the call to one
 *    turn of one capture.
 * 2. CEILING (STRUCTURAL, server-side): the requested tool MUST be in the turn's
 *    ceiling, RE-DERIVED here from the verified token alone —
 *    computeLiveAgentCeiling(turnType, assistOnly, persona selection), with the
 *    persona (and so assist-only) re-resolved from the database, never read off
 *    the request. The eve resolver only ever advertises ceiling tools; this is
 *    the third, independent layer (the F1 lesson). `search_tools` is permitted
 *    unconditionally — it is read-only discovery, clamped to the same ceiling.
 *
 * Tenancy (captureId, workspaceId, userId) comes ONLY from the verified token;
 * the capture's team/project and the assisted member are re-derived from their
 * rows (./live-agent-spec.ts loadLiveAgentTurnState). Tool behavior that
 * branches on eval isolation is left INSIDE the tools: `isEvalCapture` is
 * threaded through exactly as the cloud route threads it (record_commitment's
 * claim-write suppression, the read surface's private-capture omission) — this
 * route never short-circuits an eval call itself.
 *
 * ── TIME GUARD (copilot ticks) ──────────────────────────────────────────────
 * After the ceiling check, liveTimeGuard (src/lib/live-agent/time-guard.ts)
 * measures the window's age from the token's optional windowFlushedAt claim
 * (else the turn start, exp - TTL): past 25 s a read tool is refused on an
 * assist-only copilot (a record-writing copilot keeps its reads), and past 45 s
 * say_to_user is dropped as stale on every copilot tick, before it persists or
 * broadcasts anything.
 *
 * ── CONNECTED-APP LOOKUPS (copilot turns; src/lib/live-agent/mcp-lookups.ts) ─
 * An `mcp__<server>__<tool>` call is permitted only when the name is in the
 * turn's lookup catalog, RE-DERIVED here from the person's live server rows
 * (and read only for an `mcp__` call on a token stamped `mcpLookups`). The
 * catalog holds only tools chat runs without approval that the server ALSO
 * marks readOnlyHint and that carry a read-shaped name, so no write is
 * reachable through this path even if a server mislabels one signal. Past the
 * ceiling and the time guard (the 25 s research cutoff covers lookups on an
 * assist-only copilot), a call runs through chat's adapter path with a 5 s
 * deadline, at most 3 per token (an in-memory count per instance; the eve
 * mount counts per session too), and a ~4K-character result fenced as
 * untrusted. An expired connection answers as a normal tool result.
 *
 * ── SHADOW nudge.worth (live sidekick Phase 7) ──────────────────────────────
 * After say_to_user DELIVERS a nudge, shadowNudgeWorth (nudge-worth-shadow.ts)
 * asks Jev whether it was worth the interruption, inside Next's after(): the
 * tool result returns first, the check never changes it, and a stale nudge
 * (dropped by the time guard above) never reaches it. Eval captures skip it.
 *
 * ── search_contacts — CONTACT VISIBILITY FENCE ──────────────────────────────
 * The route's client is service-role, so RLS no longer hides another member's
 * PRIVATE contacts. search_contacts fences its own rows through
 * contact_visible_to(contact, token user) — the userId this route hands the
 * factory — over-fetching first so hidden rows cannot crowd visible matches
 * out (src/lib/live-agent/tools.ts). The route no longer re-fences its output:
 * a second pass after the tool's 5-row cut could only drop, never refill.
 *
 * ── get_attachment_content — SIGNED-URL FALLBACK ────────────────────────────
 * get_attachment_content IS in LIVE_AGENT_READ_TOOLS. eve tool output is text|
 * json only, so its internal image-transport keys (__imageBase64 /
 * __imageMimeType) are STRIPPED before the output crosses the boundary — the
 * model gets the signed URL + text metadata, never raw image bytes (the same
 * treatment as /api/internal/chat/tool).
 */
import { NextResponse } from 'next/server'
import { callTurnLeaseHeld } from '@/lib/team-calls/call-turn-state'
import { runLiveToolCall } from '@/lib/live-agent/live-tool-call'
import {
  extractInternalSecret,
  extractLiveAgentRunToken,
  liveAgentRunTokenKey,
  verifyInternalSecret,
  verifyLiveAgentRunToken,
} from '@/lib/live-agent/live-agent-run-token'

export const dynamic = 'force-dynamic'

interface ToolCallBody {
  toolName?: unknown
  input?: unknown
}

export async function POST(request: Request) {
  // Gate 1: our-infrastructure caller.
  if (!verifyInternalSecret(extractInternalSecret(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  // Gate 2: a valid run token — the authoritative source of tenancy + turn type.
  const claims = verifyLiveAgentRunToken(extractLiveAgentRunToken(request))
  if (!claims) {
    return NextResponse.json({ error: 'invalid or expired run token' }, { status: 401 })
  }
  // Gate 2b: a call's server turn (src/lib/team-calls/live-turns.ts) writes only while it holds its
  // lease. Once released (its answer in), its session takes no more tool calls, even should its
  // cancel not have landed: nothing writes beside the call's end-of-meeting pass. The lease, not
  // the agent's state: a turn still running when the call ended keeps its writes (the finish waits
  // for it). Read on every call; refused when it cannot be read.
  if (claims.callTurnLease !== undefined && !(await callTurnLeaseHeld(claims.captureId, claims.callTurnLease))) {
    return NextResponse.json(
      { error: 'This call turn is over: its lease was released or ran out', code: 'CALL_TURN_LEASE_OVER' },
      { status: 409 },
    )
  }

  let body: ToolCallBody
  try {
    body = (await request.json()) as ToolCallBody
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 })
  }
  const toolName = body.toolName
  if (!toolName || typeof toolName !== 'string') {
    return NextResponse.json({ error: 'missing toolName' }, { status: 400 })
  }

  const turnKey = liveAgentRunTokenKey(extractLiveAgentRunToken(request)) ?? `${claims.captureId}:${claims.exp}`
  const answered = await runLiveToolCall(claims, turnKey, { toolName, input: body.input })
  return NextResponse.json(answered.body, { status: answered.status })
}

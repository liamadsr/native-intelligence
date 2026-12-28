/**
 * One tool call of a live-agent turn, run for real: the ceiling, the caller
 * policy, the time guard, the connected-app lookups, the input check and the
 * tool itself. Two callers, which each prove the turn first:
 *
 *   - POST /api/internal/live-agent/tool: our own live agent, by its signed
 *     run token (that route's header is the record of every rule here);
 *   - a turn handed to the person's own coding agent
 *     (src/lib/local-agent/background-tools.ts taskToolCall): the claims kept
 *     with its task, never anything the agent says.
 *
 * Everything is re-derived from `claims`, so what a turn may do is the same
 * wherever its model runs.
 */
import { recordToolCallTouches } from '@/lib/work/touch'
import type { ToolSet } from 'ai'
import { createLiveAgentTools } from '@/lib/live-agent/tools'
import { buildLiveAgentReadTools } from '@/lib/live-agent/read-tools'
import { resolveClaimsAutoAcceptPolicyFromSettings } from '@/lib/knowledge/auto-accept'
import { computeLiveAgentCeiling } from '@/lib/live-agent/ceiling'
import { callerClassOf, callerMayCall, callerRefusalMessage } from '@/lib/safety/caller'
import { personaToolSelection, LIVE_MCP_TOOL_PREFIX } from '@/lib/live-agent/read-tool-names'
import { assembleLiveAgentToolSet } from '@/lib/live-agent/turn-composition'
import { loadLiveAgentTurnState, loadLiveLookupsForTurn, type LiveAgentTurnState } from '@/lib/live-agent/live-agent-spec'
import { shadowNudgeWorth } from '@/lib/live-agent/nudge-worth-shadow'
import { toolInputIssues } from '@/lib/ai/tool-input-issues'
import { withoutToolImage } from '@/lib/ai/tools/tool-image'
import { liveTimeGuard } from '@/lib/live-agent/time-guard'
import { MCP_LIMIT_MESSAGE, claimLiveMcpCall, runLiveMcpLookup } from '@/lib/live-agent/mcp-lookups'
import { trackServerEvent } from '@/lib/posthog'
import { liveWindowStartedAt, type LiveAgentTokenClaims } from '@/lib/live-agent/live-agent-run-token'

export interface LiveToolAnswer {
  status: number
  body: Record<string, unknown>
}

const answer = (body: Record<string, unknown>, status = 200): LiveToolAnswer => ({ status, body })

/** Run one call. `turnKey` names the turn for its bound on connected-app lookups. */
export async function runLiveToolCall(
  claims: LiveAgentTokenClaims,
  turnKey: string,
  call: { toolName: string; input: unknown },
): Promise<LiveToolAnswer> {
  const { toolName } = call
  const state = await loadLiveAgentTurnState(claims)
  if (!state) {
    return answer(
      { error: 'live-agent turn not found for this token', code: 'TURN_NOT_FOUND' },
      404,
    )
  }

  // ── Connected-app lookups (copilot turns; mcp-lookups.ts) ──────────────────
  // Only an `mcp__` call reads the person's servers, and only on a token whose
  // cloud route found lookups: the catalog is RE-DERIVED here from the live
  // rows (a tool disabled, or flagged for approval, mid-call drops out at
  // once), whole rows because the call dials the server.
  const isMcpCall = toolName.startsWith(LIVE_MCP_TOOL_PREFIX)
  const { lookups, servers: mcpServers } = isMcpCall
    ? await loadLiveLookupsForTurn(state, { credentials: true })
    : { lookups: [], servers: [] }

  // ── CEILING CHECK (structural, RE-DERIVED from the token — never model-visible) ─
  // A Set membership test, so a prototype-magic name ('__proto__',
  // 'constructor') can never pass as "permitted".
  const { ceiling, mcpLookups } = computeLiveAgentCeiling({
    turnType: claims.turnType,
    assistOnly: state.assistOnly,
    agentConfig: personaToolSelection(state.recipe),
    mcpLookups: lookups.map((l) => l.name),
    // A call's capture, read from its row (src/lib/live-agent/call-capture-fence.ts).
    callCapture: state.callCapture,
  })
  if (toolName !== 'search_tools' && !ceiling.has(toolName)) {
    return answer(
      { error: `tool '${toolName}' is not in this turn's ceiling`, code: 'TOOL_OUT_OF_CEILING' },
      403,
    )
  }
  // The caller's class (src/lib/safety/caller.ts, the one trust authority): a
  // live turn is driven by what anyone in the meeting says, so it is
  // unattended. Its ceiling admits nothing the class denies; this is the
  // second fence.
  const caller = callerClassOf({ kind: 'live_agent' })
  if (!callerMayCall(caller, toolName)) {
    return answer({ error: callerRefusalMessage(toolName), code: 'CALLER_NOT_ALLOWED', caller }, 403)
  }

  // ── TIME GUARD (copilot ticks only; pure arithmetic on the token's claims) ──
  // Past the research cutoff a read is refused (assist-only copilots, which
  // write no record); past the nudge expiry a say_to_user is dropped without
  // its chat row or broadcast (every copilot tick). Both answer as a
  // normal tool result, so eve never retries them (see time-guard.ts).
  const guard = liveTimeGuard({
    toolName,
    turnKind: claims.turnKind,
    turnType: claims.turnType,
    assistOnly: state.assistOnly,
    mcpLookups,
    windowStartedAt: liveWindowStartedAt(claims),
    now: Date.now(),
  })
  if (guard.action !== 'run') {
    console.info(`[live-agent] time guard: ${guard.action === 'drop' ? 'dropped' : 'refused'} ${toolName} at ${guard.ageMs} ms`)
    if (guard.action === 'drop') {
      trackServerEvent(
        'live_agent_nudge_drop',
        { userId: claims.userId, workspaceId: claims.workspaceId },
        { capture_id: claims.captureId, stage: 'time_guard', reason: 'stale', age_ms: guard.ageMs },
      )
    }
    return answer({ output: guard.output })
  }

  // ── A connected-app lookup: chat's adapter path, bounded ───────────────────
  // Never reaches the workspace tools map. In the ceiling (so in the catalog,
  // so a read by chat's policy and by both of the server's signals), then at
  // most LIVE_MCP_CALLS_PER_TURN per token, a 5 s deadline, ~4K fenced
  // characters (runLiveMcpLookup). Every refusal is a normal tool result.
  if (isMcpCall) {
    const lookup = lookups.find((l) => l.name === toolName)
    const server = lookup ? mcpServers.find((s) => s.id === lookup.serverId) : undefined
    if (!lookup || !server) {
      return answer({ error: `unknown tool '${toolName}'` }, 404)
    }
    const input = call.input ?? {}
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return answer(
        { error: 'input failed tool schema validation', code: 'INPUT_INVALID', details: 'input must be an object' },
        400,
      )
    }
    if (!claimLiveMcpCall(turnKey, claims.exp)) {
      return answer({ output: { refused: 'mcp_limit', message: MCP_LIMIT_MESSAGE } })
    }
    const output = await runLiveMcpLookup(server, lookup.toolName, input as Record<string, unknown>)
    return answer({ output })
  }

  // ── Rebuild the REAL tools under the TOKEN's tenancy (mirrors the cloud route) ─
  const { supabase, capture, isEvalCapture } = state
  const allStagingTools = createLiveAgentTools(
    claims.userId,
    supabase,
    claims.workspaceId,
    claims.captureId,
    capture.team_id,
    capture.project_id,
    state.currentMemberId,
    state.currentMemberName,
    resolveClaimsAutoAcceptPolicyFromSettings(state.workspaceSettings),
    { isEvalCapture, ...(state.callCapture ? { callCapture: true, ...(claims.turnType === 'batch' ? { callCaptureEndOfCall: true } : {}) } : {}) },
  )
  const readTools = buildLiveAgentReadTools(
    claims.userId,
    supabase,
    claims.workspaceId,
    undefined,
    isEvalCapture ? { omitPrivateCaptures: true } : undefined,
  )
  const { tools } = assembleLiveAgentToolSet({
    allStagingTools,
    readTools,
    // Web access is eve-native on this runtime (never proxied), so the map
    // never carries it here.
    webTools: {},
    turnType: claims.turnType,
    assistOnly: state.assistOnly,
    agentConfig: personaToolSelection(state.recipe),
    packageBlock: null,
    callCapture: state.callCapture,
  })

  // Own-property lookup only: never reach an inherited member off Object.prototype.
  const tool = Object.hasOwn(tools, toolName) ? (tools as ToolSet)[toolName] : undefined
  if (!tool) {
    return answer({ error: `unknown tool '${toolName}'` }, 404)
  }
  if (typeof tool.execute !== 'function') {
    return answer(
      { error: `tool '${toolName}' has no server-side execute`, code: 'TOOL_NO_EXECUTE' },
      400,
    )
  }

  // ── Validate input against the REAL Zod schema (as the model call would) ─────
  let parsedInput: unknown = call.input ?? {}
  const schema = tool.inputSchema as
    | { safeParse?: (v: unknown) => { success: boolean; data?: unknown; error?: unknown } }
    | undefined
  if (schema && typeof schema.safeParse === 'function') {
    const parsed = schema.safeParse(parsedInput)
    if (!parsed.success) {
      // Full Zod text so the model can self-correct within the same turn.
      return answer(
        { error: 'input failed tool schema validation', code: 'INPUT_INVALID', details: toolInputIssues(parsed.error) },
        400,
      )
    }
    parsedInput = parsed.data
  }

  // ── Tenancy preflight for the one resolver that reads by a bare id ─────────
  // get_project_details reads `projects`/`milestone` by project_id alone. Under
  // a user's own client RLS fences that; this route runs SERVICE-ROLE, so a
  // project id from another workspace must be refused here before the tool
  // reads it. (The tool body itself is shared with /stage and stays untouched.)
  if (toolName === 'get_project_details') {
    const projectId = (parsedInput as { project_id?: unknown }).project_id
    const { data: owned } = await supabase
      .from('projects')
      .select('id')
      .eq('id', typeof projectId === 'string' ? projectId : '')
      .eq('workspace_id', claims.workspaceId)
      .maybeSingle()
    if (!owned) {
      return answer(
        { error: 'project not found in this workspace', code: 'NOT_FOUND_IN_WORKSPACE' },
        404,
      )
    }
  }

  try {
    // The synthetic `{}` options object — /stage's calling convention. No
    // live-agent tool reads the options argument.
    const output = await tool.execute(parsedInput as never, {} as never)
    // The shadow nudge.worth check (nudge-worth-shadow.ts): a DELIVERED nudge
    // only (a stale one never got here: the time guard dropped it above).
    // Deferred past the response and never awaited, so it adds no latency and
    // can't change the result; eval captures are skipped inside.
    if (toolName === 'say_to_user') shadowDeliveredNudge(state, parsedInput, output)
    // Sequence step 2: a live turn has no work-ledger row while it runs (the
    // extraction pass's item is created at flush, which records its own
    // touches), so nothing is recorded here yet; the hook is in place for when
    // a turn gets one.
    await recordToolCallTouches(state.supabase, {
      workspaceId: claims.workspaceId,
      workItemId: null,
      toolName,
      input: parsedInput,
      output,
    })
    return answer({ output: sanitizeOutput(output) })
  } catch (err) {
    // Thrown back to eve as a tool-result {isError: true} (the proxy rethrows),
    // matching the AI-SDK error tool-result the cloud route's model call gets.
    const message = err instanceof Error ? err.message : String(err)
    return answer({ error: message, code: 'TOOL_EXECUTE_FAILED' }, 500)
  }
}

/** Hand a delivered say_to_user nudge to the shadow nudge.worth check. Never throws. */
function shadowDeliveredNudge(state: LiveAgentTurnState, input: unknown, output: unknown): void {
  const out = output as { delivered?: unknown; id?: unknown } | null
  const said = input as { message?: unknown; kind?: unknown } | null
  if (out?.delivered !== true || typeof out.id !== 'string' || typeof said?.message !== 'string') return
  const kind = said.kind === 'reminder' || said.kind === 'suggestion' ? said.kind : 'insight'
  try {
    shadowNudgeWorth({
      supabase: state.supabase,
      userId: state.claims.userId,
      workspaceId: state.claims.workspaceId,
      captureId: state.claims.captureId,
      isEvalCapture: state.isEvalCapture,
      nudge: { id: out.id, message: said.message.trim(), kind },
      ...(state.claims.recentTail ? { recent: state.claims.recentTail } : {}),
    })
  } catch (err) {
    console.warn('[live-agent] nudge.worth shadow skipped:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * SIGNED-URL FALLBACK enforcement. get_attachment_content and read_chat_file
 * return an image under internal keys (__imageBase64/__imageMimeType); the
 * live agent's proxies hand a tool's JSON to the model as is, so the image
 * MUST NOT cross the boundary: it is stripped, with a note in its place
 * (withoutToolImage). A no-op for any output without one.
 */
function sanitizeOutput(output: unknown): unknown {
  return withoutToolImage(output)
}

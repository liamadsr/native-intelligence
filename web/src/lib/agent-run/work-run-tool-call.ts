/**
 * The work run's tool call, shared by its two callers (lifted out of POST
 * /api/internal/work-run/tool, whose header is the full account of the
 * boundaries):
 *   - the eve work-agent's proxies (that route, after its secret and run
 *     token gates);
 *   - the person's own coding agent running the run as a background job
 *     (models-and-jobs phase 5: POST /api/local-agent/agent/tool for a
 *     background session, src/lib/local-agent/background-tools.ts), whose
 *     claims come from its session row (the run, its workspace, its person;
 *     never a chat turn).
 * Both get the same run row checks, the same ceiling, caller class and
 * execution. A run on a model we don't run (the computer's model, 733, or the
 * person's own agent, 734) has every risky call held for the person
 * (boundary 4).
 */
import { entitiesFiledByWork, recordToolCallTouches, resolveWorkItemIdForAgentRun } from '@/lib/work/touch'
import { REVIEW_ROUTED_TOOLS, reviewActionIdsForWork } from '@/lib/work/review-actions'
import { getServiceClient } from '@/lib/admin'
import { createTools } from '@/lib/ai/tools'
import { createSearchToolsTool } from '@/lib/ai/tool-discovery'
import { toolInputIssues } from '@/lib/ai/tool-input-issues'
import { withoutToolImage } from '@/lib/ai/tools/tool-image'
import {
  ceilingForWorkRunTurn,
  isDreamerRun,
  statusChangeDepthForWorkRun,
  WORK_RUN_ROW_SELECT,
  type WorkRunRow,
} from '@/lib/agent-run/run-work-spec-rebuild'
import type { AgentRunTokenClaims } from '@/lib/agent-run/agent-run-token'
import { callerClassOf, callerMayCall, callerRefusalMessage } from '@/lib/safety/caller'
import { knownOrOwnSenders, noteOutsideRead, readOutsideText } from '@/lib/safety/outside-text'
import { markIfRunReadOutside } from '@/lib/documents/outside-derived'
import { resolveFollowThrough } from '@/lib/chat/follow-through'
import { ATTENDED_ONLY_TOOL_NAMES } from '@/lib/ai/tool-registry'
import { unattendedGoAheadRefusal } from '@/lib/ai/tools/go-ahead'
import { gateRiskyCall, riskClassOf } from '@/lib/safety/action-review'
import type { Tool } from 'ai'
import type { SupabaseClient } from '@supabase/supabase-js'


/** The columns that say a run thinks with a model we don't run (733, 734). */
type OffOursColumns = { local_model_device_id?: string | null; own_agent_device_id?: string | null }

/**
 * Whether the run thinks with a model we don't run: the model on the person's
 * computer (733: 'computer_model') or the person's own coding agent (734:
 * 'own_agent'), else null. Pure: it reads the run row the call already read
 * (readWorkRunForToolCall), so a run on our models never depends on a second
 * read (a failed read of the row is a 404 for every run, as before 733).
 */
export function runsOffOurModels(run: OffOursColumns): 'computer_model' | 'own_agent' | null {
  if (run.own_agent_device_id) return 'own_agent'
  return run.local_model_device_id ? 'computer_model' : null
}

const isMissingColumn = (e: { code?: string } | null | undefined) => !!e && (e.code === '42703' || e.code === 'PGRST204')

/**
 * The run row, with the off-our-models columns when they exist. One read
 * normally; before 734 (or 733) the missing column is dropped and the read
 * retried, so a database without them reads exactly what it did before. Any
 * other failure is no row (the caller answers 404, nothing runs).
 */
async function readWorkRunForToolCall(supabase: SupabaseClient, claims: AgentRunTokenClaims) {
  type Row = WorkRunRow & OffOursColumns & { action_id?: string | null }
  const base = `${WORK_RUN_ROW_SELECT}, action_id`
  for (const columns of [`${base}, local_model_device_id, own_agent_device_id`, `${base}, local_model_device_id`, base]) {
    const { data, error } = await supabase.from('agent_run').select(columns).eq('id', claims.agentRunId).eq('workspace_id', claims.workspaceId).maybeSingle<Row>()
    if (isMissingColumn(error)) continue
    return error ? null : data
  }
  return null
}

export interface ToolCallBody {
  toolName?: string
  input?: unknown
}

/** What the route answers (status + JSON body). */
export interface WorkRunToolAnswer {
  status: number
  body: Record<string, unknown>
}

const answer = (status: number, body: Record<string, unknown>): WorkRunToolAnswer => ({ status, body })

/**
 * Run one tool call for a work run (see the file header). `ownAgent`: the
 * call comes from the person's own coding agent (a background session's
 * tool route): every risky call is held, whatever the run's row says.
 */
export async function runWorkRunToolCall(claims: AgentRunTokenClaims, body: ToolCallBody, opts: { ownAgent?: boolean } = {}): Promise<WorkRunToolAnswer> {
  const supabase = getServiceClient({ agentFor: claims.userId })
  const run = await readWorkRunForToolCall(supabase, claims)
  if (!run) {
    return answer(404, { error: 'run not found', code: 'RUN_NOT_FOUND' })
  }
  if (run.kind !== 'workspace') {
    return answer(403, { error: 'token is not for a work run', code: 'RUN_KIND_MISMATCH' })
  }
  if (run.status === 'canceling' || run.status === 'canceled') {
    return answer(409, { error: 'this work run was canceled', code: 'RUN_NOT_ACTIVE' })
  }

  const toolName = body.toolName
  if (!toolName || typeof toolName !== 'string') {
    return answer(400, { error: 'missing toolName' })
  }

  // ── CEILING CHECK (structural, RE-DERIVED — never model-visible) ─────────────
  // search_tools (read-only discovery) is always permitted. Every other name must
  // be in the run's ceiling, picked by the ROW's origin (Sequence step 3, plan
  // A.3): a run a person started gets the registry tools classified read or
  // internal-write; an attempted run (or any other origin) gets the drafting
  // ceiling — read + artifact writes, no board or CRM mutation — narrowed to
  // its teammate's classes and allowlist (B PR 4), and for work delegated from
  // the main chat to what that chat could call (chat_ceiling, migration 299).
  // Both are Sets, so membership is prototype-pollution-safe (a name like
  // '__proto__' is a plain key, not a lookup against Object.prototype).
  // A follow-up chat turn's token (`chat`, bots v3 Phase 5) also holds its
  // bot's follow-through grants and, with a picked skill (`skillId`, bots v4),
  // that skill's tools within the run's own classes, the bot's attended chat
  // ceiling and the chat bound; every other token, exactly the run's ceiling.
  const ceiling = await ceilingForWorkRunTurn(supabase, run, claims)
  const permitted = toolName === 'search_tools' || ceiling.has(toolName)
  if (!permitted) {
    // Fail-closed boundary. An out-of-ceiling or unknown call never executes.
    return answer(403, { error: `tool '${toolName}' is not in this run's ceiling`, code: 'TOOL_OUT_OF_CEILING' })
  }
  // The caller's class (caller.ts): a follow-up chat turn is the person, a
  // relayed one (the main agent's words) and the run's own turns are
  // unattended. A relayed turn keeps an attended-only tool only when it is one
  // of the run's bot's follow-through grants (follow-through.ts).
  const caller = callerClassOf({ kind: 'work_run', claims })
  const granted = caller === 'agent_unattended' && ATTENDED_ONLY_TOOL_NAMES.has(toolName)
    ? (await resolveFollowThrough(supabase, { workspaceId: claims.workspaceId, teammateId: run.ai_team_member_id })).has(toolName)
    : false
  // The Dreamer (docs/plans/dreamer.md): its own tools run on its own turns
  // alone, from what this route verified (the run's row and the token: never
  // a follow-up chat turn), never from anything a model wrote.
  const dreamerRun = !claims.chat && isDreamerRun(run.origin, run.server_helper)
  if (!callerMayCall(caller, toolName, { granted, dreamerRun })) {
    return answer(403, { error: callerRefusalMessage(toolName), code: 'CALLER_NOT_ALLOWED', caller })
  }

  // ── Rebuild the REAL tools under the TOKEN's tenancy (mirrors the gateway branch) ─
  const tools: Record<string, Tool> = {
    // search_tools scoped to the work-run ceiling so discovery never surfaces an
    // excluded tool as callable.
    search_tools: createSearchToolsTool(ceiling),
    // strictWorkspace: an unattended work run is fenced to exactly one workspace.
    // The tools use a SERVICE-ROLE client (RLS-bypassed), so without this a
    // model-authored entity id in ANOTHER workspace the user belongs to would
    // resolve via resolveEntityWorkspace's slow path and let the run mutate it.
    // Strict disables that slow path — a foreign id resolves as not-found.
    // omitPrivateCaptures: an unattended run writes into workspace-readable
    // tables, so it must never read a private capture — not even the run-as
    // user's own. See docs/design-capture-visibility.md.
    ...createTools(claims.userId, supabase, claims.workspaceId, undefined, {
      strictWorkspace: true,
      omitPrivateCaptures: true,
      // No person at the keyboard: create_contact's HubSpot writeback is skipped
      // (CreateToolsOptions.unattended, Sequence step 2).
      unattended: true,
      // A server-started helper (a meeting prep, a home-turn helper) writes for
      // one person: what it creates is theirs alone unless it says otherwise
      // (migration 369). Every other run writes for the workspace.
      ...(run.server_helper ? { defaultDocumentVisibility: 'private' as const } : {}),
      // The Dreamer's own tools get their execute on its own turns (and each
      // re-reads this run's row before it does anything).
      ...(dreamerRun ? { dreamerRun: { agentRunId: claims.agentRunId } } : {}),
      // Its own turns draft for nobody who asked: the shared cap and the
      // open-draft check hold (a follow-up chat turn has the person there).
      automaticDrafts: !claims.chat,
      // The run's own turns have nobody watching (a follow-up chat turn has
      // the person there, so it keeps the model's choice and may close the
      // action on their word): actions it files arrive as suggestions (the
      // promotion guard, A4 slice 8), and finishing its own action moves that
      // action to review, never Done (decision 9).
      ...(claims.chat
        ? {}
        : {
            actionRules: {
              unattended: true,
              fileActionsAsSuggested: true,
              // The actions this run works: its own, its ledger row's and its
              // root row's (a delegated child working the parent's action).
              // Read only for the calls that can complete one.
              reviewActionIds: [
                ...new Set([
                  ...(run.action_id ? [run.action_id] : []),
                  ...(REVIEW_ROUTED_TOOLS.has(toolName)
                    ? await reviewActionIdsForWork(supabase, await resolveWorkItemIdForAgentRun(supabase, claims.agentRunId))
                    : []),
                ]),
              ],
              // What this run filed, from its own ledger row's touches: it
              // never confirms those (the person does). No ledger row, or a
              // failed read: everything (fail closed).
              filedByRun: async (ids: readonly string[]) => {
                const workItemId = await resolveWorkItemIdForAgentRun(supabase, claims.agentRunId)
                return workItemId ? entitiesFiledByWork(supabase, { workItemId, ids }) : new Set(ids.map((id) => id.toLowerCase()))
              },
            },
          }),
      // Loop guard: a work run's status writes are an AGENT's, at the depth its
      // ROW says (A3 residual, Sequence step 3): 1 for a run a person started,
      // 2 for an attempted run, plus the delegation chain depth.
      origin: { actor: 'agent', depth: statusChangeDepthForWorkRun(run), run_id: claims.agentRunId },
      // A canon section edit's provenance (canon D2): the run's own turns are
      // unattended and its outside reads label the edit; a follow-up chat turn
      // has the person there.
      canonContext: { attended: !!claims.chat, outsideReadsRunId: claims.agentRunId },
      // suggest_changes stages against the run's work-ledger row (looked up
      // only when the tool runs); finishing the run re-homes them onto its
      // document.
      suggestionContext: {
        origin: 'work_run',
        trackedJobId: () => resolveWorkItemIdForAgentRun(supabase, claims.agentRunId),
      },
    }),
  }

  // The run's own turns have no person who could have just asked for a search. A
  // yes given elsewhere (confirmed_with_user) stays the tool's to read.
  if (!claims.chat && (body.input as { person_asked?: unknown } | null | undefined)?.person_asked === true) {
    return answer(200, { output: unattendedGoAheadRefusal({ person_asked: true }) })
  }

  // Own-property lookup only: never reach an inherited member ('constructor',
  // 'toString', …) off Object.prototype even if one slipped past the ceiling gate.
  const tool = Object.hasOwn(tools, toolName) ? tools[toolName] : undefined
  if (!tool) {
    return answer(404, { error: `unknown tool '${toolName}'` })
  }
  if (typeof tool.execute !== 'function') {
    return answer(400, { error: `tool '${toolName}' has no server-side execute`, code: 'TOOL_NO_EXECUTE' })
  }

  // ── Validate input against the REAL Zod schema, then run (as generateText would) ─
  let parsedInput: unknown = body.input ?? {}
  const schema = tool.inputSchema as
    | { safeParse?: (v: unknown) => { success: boolean; data?: unknown; error?: unknown } }
    | undefined
  if (schema && typeof schema.safeParse === 'function') {
    const parsed = schema.safeParse(parsedInput)
    if (!parsed.success) {
      return answer(400, { error: 'input failed tool schema validation', code: 'INPUT_INVALID', details: toolInputIssues(parsed.error) })
    }
    parsedInput = parsed.data
  }

  // Boundary 4: a risky call asked for by the model on the person's computer is held, never run.
  const risk = riskClassOf(toolName, parsedInput)
  const offOurs = risk && !claims.chat ? (opts.ownAgent ? 'own_agent' : runsOffOurModels(run)) : null
  if (risk && offOurs) {
    const asker = offOurs === 'own_agent' ? 'your coding agent on your computer' : 'the model on your computer'
    const refused = { success: false, code: 'NEEDS_PERSON', approval_id: null, message: `Nothing ran. ${toolName} was asked for by ${asker}, so it needs the person first.` }
    const gated = await gateRiskyCall(
      {
        door: 'skill_run',
        userId: claims.userId,
        workspaceId: claims.workspaceId,
        toolName,
        input: parsedInput,
        sideEffect: risk,
        personMessages: [],
        source: 'person',
        caller,
        mustEnforce: true,
        holdAs: 'refusal',
        alwaysHold: {
          reason: 'local_model',
          message: refused.message,
        },
        // Held before any review: nothing is reviewed or recorded for a call that never runs.
        defer: () => {},
        runId: claims.agentRunId,
        approval: { supabase },
      },
      async () => {
        throw new Error('a risky call from a computer’s model never runs here')
      },
    ).catch(() => ({ held: true as const, output: refused }))
    // Whatever the gate says, the call does not run from here.
    return answer(200, { output: gated.held ? gated.output : refused })
  }

  try {
    const output = await tool.execute!(parsedInput as never, {
      toolCallId: `work-run-${claims.agentRunId.slice(0, 8)}`,
      messages: [],
    } as never)
    // Outside text the run's own turns read (outside-text.ts, migration 374):
    // what this run teaches or writes into a canon document is labelled with
    // it. Off the reply's path for everything but the mail sender check.
    if (!claims.chat) {
      const known = (addresses: string[]) => knownOrOwnSenders(supabase, { workspaceId: claims.workspaceId, userId: claims.userId, addresses })
      if (await readOutsideText(toolName, output, known)) {
        await noteOutsideRead(supabase, { agentRunId: claims.agentRunId, workspaceId: claims.workspaceId, toolName })
      }
      // A document this run writes after reading outside text is marked so,
      // for good (document.outside_derived, F3 review R2).
      await markIfRunReadOutside(supabase, { workspaceId: claims.workspaceId, agentRunId: claims.agentRunId, toolName, input: parsedInput, output })
    }
    // Sequence step 2: record what the call touched on the run's work item
    // (fail-soft — never fails the call; a settled run's follow-up chat maps to
    // the same item).
    await recordToolCallTouches(supabase, {
      workspaceId: claims.workspaceId,
      workItemId: await resolveWorkItemIdForAgentRun(supabase, claims.agentRunId),
      agentRunId: claims.agentRunId,
      toolName,
      input: parsedInput,
      output,
    })
    // An image a tool returns (read_chat_file, get_attachment_content) never
    // reaches this agent's model as base64 text: it is stripped, with a note.
    return answer(200, { output: withoutToolImage(output) })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return answer(500, { error: message, code: 'TOOL_EXECUTE_FAILED' })
  }
}

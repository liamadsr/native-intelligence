/**
 * GET /api/internal/chat/spec  (token via its header only, per-turn ctx via ?ctx=)
 *
 * INTERNAL-ONLY. The eve main-chat agent's dynamic resolvers (instructions,
 * tools, model) call this each turn to get the conversation's layered system
 * prompt, plan-clamped model, and callable-tool ceiling. The spec is REBUILT
 * DETERMINISTICALLY from live DB state keyed by the verified token's DURABLE
 * claims + the PER-TURN context this request carries — there is no
 * cross-instance store, so it works across separate Vercel function instances
 * (see src/lib/chat/chat-run-token.ts and docs/plans/eve-phase4-chat.md).
 *
 * Auth (two gates, same discipline as /api/internal/skill-run|agent-run/*): the
 * shared internal secret (constant-time) proves the caller is our own eve
 * runtime; the HMAC-signed run token proves the durable routing facts were
 * minted by us and scopes the caller to one conversation. Tenancy
 * (workspaceId/userId) comes ONLY from the verified token — never a header,
 * never the model.
 *
 * ── Durable vs per-turn split ───────────────────────────────────────────────
 * The token carries the DURABLE identity (conversationId, tenancy, agentId,
 * skillId). The VOLATILE per-turn context (editor selection, chat files,
 * live-capture id, attached projects, email thread, the message's routing
 * signals) rides as a base64url-encoded JSON `ctx` query param — it changes
 * turn-to-turn and must not be frozen into the durable token. A malformed or
 * absent `ctx` degrades to an empty turn context (base prompt + persona only),
 * never a 500.
 */
import { NextResponse, after } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { syncTurnMentions, turnMentionRefs } from '@/lib/entity-links/turn-mentions'
import {
  extractInternalSecret,
  verifyInternalSecret,
  extractChatRunToken,
  verifyChatRunToken,
} from '@/lib/chat/chat-run-token'
import { rebuildChatSpec } from '@/lib/chat/chat-run-rebuild'
import { GuestTurnRefused, rebuildGuestChatSpec } from '@/lib/guests/guest-spec'
import { decodeChatTurnContext } from '@/lib/chat/chat-spec-turn'
import { chatRunBindingRefusal } from '@/lib/chat/surface-run-guard'
import { helperSpecFields } from '@/lib/chat/helpers-gate'

/** The helper fields of a turn whose job is set to the person's computer's model (on it, or fallen back from it): none, and why. */
const LOCAL_TURN_HELPERS = {
  helpersAllowed: false,
  helpersRefusal: 'Quick helpers don’t start while this conversation is set to the model on the person’s computer. Do the work yourself in this turn.',
  helperToolNames: [] as string[],
}

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  // Gate 1: our-infrastructure caller (shared secret).
  if (!verifyInternalSecret(extractInternalSecret(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  // Gate 2: a valid, unexpired, untampered run token — carries the durable
  // routing facts. A wrong/absent secret or bad token is 401.
  const claims = verifyChatRunToken(extractChatRunToken(request))
  if (!claims) {
    return NextResponse.json({ error: 'invalid or expired run token' }, { status: 401 })
  }

  // Gate 3 (surface tokens only): the run must still own its ephemeral row —
  // /api/device/ask deletes it when the ask ends, which revokes the token.
  const refused = await chatRunBindingRefusal(claims)
  if (refused) return refused

  // Liveness-only probe (?live=1): the chat-agent's usage gate asks this before
  // EVERY model step of a surface run, so a run whose row was deleted (the ask
  // ended; its cancel may have failed) dies at its next step instead of running
  // on. Answered right after the gates above — no rebuild, no usage check.
  if (new URL(request.url).searchParams.get('live') === '1') {
    return NextResponse.json({ live: true })
  }

  const turn = decodeChatTurnContext(new URL(request.url).searchParams.get('ctx'))

  // Skills (?skills=1: the "Available skills" section + spec.skills), the
  // tools' input schemas (?schemas=1) and the split prompt (?turnContext=1:
  // the stable systemPrompt + spec.turnContext) ride only when requested. The
  // chat-agent asks for all three on its one memoized fetch per turn, which
  // serves every resolver (agents/chat-agent/lib/spec-client.ts). A caller
  // that does not ask for the split gets the full layered prompt, as before.
  const params = new URL(request.url).searchParams
  const includeSkills = params.get('skills') === '1'
  const includeSchemas = params.get('schemas') === '1'
  const splitTurnContext = params.get('turnContext') === '1'

  let spec
  try {
    // A guest's own agent (guest access) gets its own spec: none of the
    // owner's layers, only what the owner gave that person.
    spec = claims.guestId
      ? await rebuildGuestChatSpec(claims, { includeSchemas, splitTurnContext })
      : await rebuildChatSpec(claims, turn, { includeSkills, includeSchemas, splitTurnContext })
  } catch (err) {
    if (err instanceof GuestTurnRefused) {
      return NextResponse.json({ error: err.message, code: 'GUEST_UNAVAILABLE' }, { status: 403 })
    }
    // checkUsageLimits throws a Response on 429/503 (usage/billing). Surface it
    // as-is so the eve runtime sees the real status; anything else is a 500.
    if (err instanceof Response) return err
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message, code: 'CHAT_SPEC_REBUILD_FAILED' }, { status: 500 })
  }

  // The person's @-mentions this turn become edges from their conversation
  // (src/lib/entity-links/turn-mentions.ts): once a turn, on the chat-agent's
  // one memoized fetch (the skills variant), after the answer is sent. Not a
  // guest's or a surface's run: only the person's own chat.
  const systemContext = turn.systemContext as Record<string, unknown> | undefined
  if (includeSkills && !claims.guestId && !claims.surface && turnMentionRefs(systemContext).length > 0) {
    const write = async () =>
      syncTurnMentions(getServiceClient(), {
        workspaceId: claims.workspaceId,
        userId: claims.userId,
        conversationId: claims.conversationId,
        systemContext,
      })
    try {
      after(write)
    } catch {
      // Outside a request scope (a test): written now instead.
      void write().catch(() => {})
    }
  }

  // Return the eve-facing view. Deliberately NO secrets — prompt text + tool
  // names + model only; tenancy stays inside the token.
  //
  // Quick helpers (A4 slice 3): whether this conversation may start them,
  // decided here from the VERIFIED claims (never anything the model or the
  // browser sends), with the reason when not, and the tools a helper may
  // call (src/lib/chat/helpers-gate.ts). The chat-agent's `helpers` tool reads
  // the flag in its first step; the helper's tool resolver reads the names.
  // A turn on the model on the person's computer starts no quick helpers: the
  // computer answers one call at a time, a helper on our models would take
  // the work off it, and a helper has the web (a model we do not run could
  // carry what it read out through it). Nor does a turn whose job is set to
  // the computer but runs on ours (`fellBack` from 'local'): the `helpers`
  // tool reads this spec again in its own step, so a computer that went away
  // between the local step that asked for helpers and that read would
  // otherwise start them from the computer's call.
  const helpers = spec.jobEngine === 'local' || spec.fellBack?.from === 'local' ? LOCAL_TURN_HELPERS : helperSpecFields(claims, spec.ceilingTools)
  return NextResponse.json({ ...spec, ...helpers })
}

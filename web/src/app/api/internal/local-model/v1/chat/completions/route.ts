/**
 * POST /api/internal/local-model/v1/chat/completions
 *
 * INTERNAL-ONLY. One model call of a server job that the person set to "A
 * local model on <computer>" (docs/plans/models-and-jobs.md, phase 4). The
 * job stays here, in eve (its loop, its tools, its data); its agent's local
 * model (agents/<agent>/lib/local-model.ts, an AI SDK OpenAI chat model) has
 * this route's `v1` directory as its base URL, so each step's request lands
 * here. The route:
 *   1. knows the caller (local-model-caller.ts: the agent's existing secret
 *      and run token; the computer is the token's own person's);
 *   2. cleans the request (local-model-wire.ts: messages, tools and the
 *      sampling knobs only; no model, no address; 413 past 4 MiB);
 *   3. reads the job's model from the person's setting now ("Local models
 *      found for you, one per job": never from the caller), and checks the
 *      computer is online and offers it from a server it allowed, or, for a
 *      job with no model of its own, has a model picked (else 424
 *      COMPUTER_UNAVAILABLE: the AI SDK does not retry a 424, so the step
 *      fails at once with the plain sentence);
 *   4. queues it (local_model_call, migration 733), rings the computer, and
 *      waits for its answer (local-model-calls.ts: 45 s to pick up while the
 *      computer is free to, at most 3 min in all for its turn while the
 *      computer is busy with other calls or a meeting holds it, 5 min to
 *      answer, a computer that stops checking in is given up on after 10 s;
 *      a one-shot's token names when its caller stops waiting, and the call
 *      is expired then, as when the agent hangs up);
 *   5. checks the answer (a tool the request didn't offer, arguments that
 *      aren't a JSON object, an empty answer: 502 MODEL_REPLY_MALFORMED) and
 *      returns it, whole or as the stream the agent asked for;
 *   6. logs the call's one usage row: at no cost, engine `local`, place
 *      `device`, the computer, payer `local`, its tokens (auth.ts drops every
 *      other row a local step would make).
 * What reaches the computer is the cleaned request only, plus the job's own
 * model's name when it has one: no header, no secret, no token, no address.
 * The computer checks the model again (a server it allowed lists it now).
 * A chat turn is bounded to the window the computer read for that model
 * (localWindowTokens), else the assumed 32K.
 */
import { getServiceClient } from '@/lib/admin'
import { resolveJob } from '@/lib/ai/jobs/resolve'
import { logUsage } from '@/lib/ai/auth'
import { localModelCallerFrom } from '@/lib/local-agent/local-model-caller'
import {
  awaitLocalCall,
  deviceReady,
  enqueueLocalCall,
  outcomeReason,
  readDeviceModel,
} from '@/lib/local-agent/local-model-calls'
import {
  boundChatRequest,
  checkChatReply,
  cleanChatRequest,
  localWindowTokens,
  completionAsSse,
  LOCAL_MODEL_PROVIDER,
  MAX_LOCAL_REQUEST_BYTES,
} from '@/lib/local-agent/local-model-wire'
import { ringDoorbell } from '@/lib/local-agent/doorbell'
import { withheldOffServer, withheldOnLocalChat } from '@/lib/local-agent/off-server-tools'

export const dynamic = 'force-dynamic'
/** The wait for its turn (3 min at most) plus the answer (5 min), and a little to spare: under the edge's 15 minutes. */
export const maxDuration = 540

/** An OpenAI-shaped error, which the AI SDK reads into its error. */
function openAiError(status: number, code: string, message: string): Response {
  return Response.json({ error: { message, type: 'local_model_error', code } }, { status })
}

export async function POST(request: Request) {
  const caller = await localModelCallerFrom(request)
  if (!caller) return openAiError(401, 'UNAUTHORIZED', 'unauthorized')

  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_LOCAL_REQUEST_BYTES) {
    return openAiError(413, 'REQUEST_TOO_LARGE', 'This job’s request is too large for the model on your computer.')
  }
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return openAiError(400, 'BAD_REQUEST', 'The request could not be read.')
  }
  const bytes = Buffer.byteLength(raw, 'utf8')
  let body: unknown
  try {
    body = bytes > MAX_LOCAL_REQUEST_BYTES ? null : JSON.parse(raw)
  } catch {
    return openAiError(400, 'BAD_REQUEST', 'The request is not JSON.')
  }
  // A chat turn withholds the cloud browser's navigation too (withheldOnLocalChat).
  const cleaned = cleanChatRequest(body, bytes, caller.family === 'chat' ? withheldOnLocalChat : withheldOffServer)
  if (!cleaned.ok) return openAiError(cleaned.status, cleaned.code, cleaned.message)
  const svc = getServiceClient()
  // The job's own model, from the person's setting as it is now (never from the caller): only while the job is still set to this computer.
  const resolved = await resolveJob(caller.jobKey, { userId: caller.userId, supabase: svc }).catch(() => null)
  const own = resolved?.engine === 'local' && resolved.deviceId === caller.deviceId ? (resolved.localModel ?? null) : null
  const device = await readDeviceModel(svc, caller.userId, caller.deviceId, Date.now(), own).catch(() => null)
  const computer = device?.name.trim() || 'your computer'
  if (!deviceReady(device)) {
    const why = !device
      ? 'That computer isn’t one of yours any more.'
      : !device.online
        ? `${computer} isn’t connected.`
        : device.modelProblem
          ? device.modelProblem
          : device.networkServer
            ? `${computer}’s model is served by another machine on its network, and a job’s model calls only go to a model server on the computer itself.`
            : `${computer} has no local model picked.`
    return openAiError(424, 'COMPUTER_UNAVAILABLE', why)
  }

  // A chat turn's call is a view of the home thread, bounded to the
  // computer's window (boundChatRequest): the session keeps our long window.
  let call = cleaned.request
  if (caller.family === 'chat') {
    const bounded = boundChatRequest(call, localWindowTokens(device.contextWindow))
    if (!bounded.ok) return openAiError(413, 'REQUEST_TOO_LARGE', bounded.message)
    call = bounded.request
  }
  // The computer runs the job's own model only when the job names one (an app that takes it: deviceReady checked).
  const queued = device.perJob ? { ...call, model: device.modelLabel } : call

  const startedAt = Date.now()
  if (caller.until !== undefined && startedAt >= caller.until) {
    return openAiError(424, 'COMPUTER_UNAVAILABLE', 'The job stopped waiting for the model on your computer.')
  }
  let callId: string
  try {
    callId = await enqueueLocalCall(svc, {
      userId: caller.userId,
      deviceId: caller.deviceId,
      jobKey: caller.jobKey,
      subject: caller.subject,
      request: queued,
      modelLabel: device.modelLabel,
    })
  } catch {
    return openAiError(503, 'QUEUE_FAILED', 'The call to your computer could not be queued.')
  }
  await ringDoorbell(svc, caller.userId, { reason: 'model_call', callId })

  // The caller's one deadline (a one-shot's, C7) ends the wait too, so a
  // queued call never outlives the job that asked for it.
  const outcome = await awaitLocalCall(svc, callId, { signal: request.signal, ...(caller.until !== undefined ? { until: caller.until } : {}) })
  if (outcome.kind !== 'answered') {
    return openAiError(424, 'COMPUTER_UNAVAILABLE', outcomeReason(outcome, computer))
  }
  const checked = checkChatReply(outcome.reply, cleaned.toolNames, device.modelLabel)
  if (!checked.ok) return openAiError(502, checked.code, checked.message)
  const completion = checked.completion

  await logUsage(caller.userId, {
    provider: LOCAL_MODEL_PROVIDER,
    model: `${LOCAL_MODEL_PROVIDER}/${device.modelLabel}`,
    feature: caller.feature,
    inputTokens: completion.usage.prompt_tokens,
    outputTokens: completion.usage.completion_tokens,
    durationMs: Date.now() - startedAt,
    costUsd: 0,
    idempotencyKey: `local-model-call:${callId}`,
    metadata: {
      local_model_call: callId,
      ...(caller.workspaceId ? { workspace_id: caller.workspaceId } : {}),
      ...(caller.subject.kind === 'agent_run' ? { agent_run_id: caller.subject.id } : {}),
      ...(caller.conversationId ? { conversation_id: caller.conversationId } : {}),
    },
    ledger: { jobKey: caller.jobKey, engine: 'local', place: 'device', deviceId: caller.deviceId, payer: 'local' },
  }).catch(() => {})

  if (cleaned.stream) {
    return new Response(completionAsSse(completion), {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
    })
  }
  return Response.json(completion)
}

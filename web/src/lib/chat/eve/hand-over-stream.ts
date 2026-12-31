/**
 * The chat's side of a message handed to the person's own Claude Code
 * (src/lib/chat/app-message-hand-over.ts): when the mint answered
 * `handOver`, the transport (eve-chat-transport.ts startSend) returns this
 * stream instead of opening an eve turn.
 *
 * It POSTs the message to api/account/chat/hand-over (which writes it into the
 * home thread and asks for the turn), then emits nothing: useChat stays
 * `submitted`, which the chat already draws as its thinking state. It polls the
 * turn's state and closes when the turn is answered or ended quiet; the reply
 * is the turn's `home-turn:<row>` message, which the live conversation brings
 * in (held while the chat is busy, merged when this stream closes). One whose
 * message waits for the person's computer closes too. A turn that
 * ended without a reply errors the stream with the chat's failure line. Stop
 * (the abort signal) asks the server to stop it and closes. Nothing is ever
 * sent to eve from here, and the message is written once (by the route).
 */
import type { UIMessageChunk } from 'ai'
import { AGENT_SETUP_CHANGED_EVENT } from '@/lib/agent-setup/state'
import { APP_MESSAGE_CTX_MAX_CHARS, APP_MESSAGE_MAX_BYTES, APP_MESSAGE_MAX_CHARS } from '../hand-over-limits'

export const HAND_OVER_ROUTE = '/api/account/chat/hand-over'
export const HAND_OVER_STOP_ROUTE = '/api/account/chat/hand-over/stop'
/** How often the chat asks where its turn stands: the reply shows only once it hears it is there. */
export const HAND_OVER_POLL_MS = 1_000
/**
 * The longest the chat waits: a turn may wait 10 minutes for the thread's
 * lease (app-message-turn.ts), run 10 on Claude Code, then be stopped and
 * read; past this it shows its failure line (the reply still lands if it
 * comes).
 */
export const HAND_OVER_MAX_WAIT_MS = 30 * 60_000
/** Status reads that may fail in a row before the chat gives up. */
const STATUS_FAILURES_MAX = 6
/** The chat's failure line for a handed-over message that got no reply. */
export const HAND_OVER_FAILED_COPY = 'Your agent couldn’t answer this one. Send it again to retry.'

/** One request to the app (the transport adds the person's auth and the run token). */
export type HandOverRequest = (path: string, init: { method: 'GET' | 'POST'; body?: unknown }) => Promise<Response>

export interface HandOverStreamDeps {
  pollMs?: number
  maxWaitMs?: number
  now?: () => number
  /** Waits `ms`, or less when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const t = setTimeout(done, ms)
    function done() {
      clearTimeout(t)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

async function errorText(res: Response): Promise<string | null> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null
  return typeof body?.error === 'string' && body.error ? body.error : null
}

/** The handed-over message's stream (see the header). */
export function handOverStream(
  args: { request: HandOverRequest; messageId: string; parts: ReadonlyArray<{ type: 'text'; text: string }>; /** What came with it, encoded as for our own models. */ ctx?: string; abortSignal?: AbortSignal },
  deps: HandOverStreamDeps = {},
): ReadableStream<UIMessageChunk> {
  const pollMs = deps.pollMs ?? HAND_OVER_POLL_MS
  const maxWaitMs = deps.maxWaitMs ?? HAND_OVER_MAX_WAIT_MS
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? sleepFor
  const signal = args.abortSignal
  const { request, messageId } = args
  let done = false

  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      const close = () => {
        if (done) return
        done = true
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
      const fail = (message: string) => {
        if (done) return
        done = true
        controller.error(new Error(message))
      }
      // Stop: the server stops the turn (best-effort), and the chat stops waiting.
      const stop = () => {
        void request(HAND_OVER_STOP_ROUTE, { method: 'POST', body: { messageId } }).catch(() => null)
        close()
      }

      void (async () => {
        const started = now()
        let res: Response
        try {
          res = await request(HAND_OVER_ROUTE, { method: 'POST', body: { messageId, parts: args.parts, ...(args.ctx ? { ctx: args.ctx } : {}) } })
        } catch {
          return fail(HAND_OVER_FAILED_COPY)
        }
        if (!res.ok) return fail((await errorText(res)) ?? HAND_OVER_FAILED_COPY)
        if (signal?.aborted) return stop()
        signal?.addEventListener('abort', stop, { once: true })

        let failures = 0
        while (!done) {
          await sleep(pollMs, signal)
          if (done) return
          if (now() - started > maxWaitMs) return fail(HAND_OVER_FAILED_COPY)
          let state: { state?: unknown } | null = null
          try {
            const status = await request(`${HAND_OVER_ROUTE}?messageId=${encodeURIComponent(messageId)}`, { method: 'GET' })
            state = status.ok ? ((await status.json()) as { state?: unknown }) : null
          } catch {
            state = null
          }
          if (done) return
          if (!state) {
            if (++failures >= STATUS_FAILURES_MAX) return fail(HAND_OVER_FAILED_COPY)
            continue
          }
          failures = 0
          if (state.state === 'answered' || state.state === 'quiet') return close()
          // Kept until the person's computer can take it: the chat says so under the message (components/agent-setup/home-setup.tsx).
          if (state.state === 'held') {
            if (typeof window !== 'undefined') window.dispatchEvent(new Event(AGENT_SETUP_CHANGED_EVENT))
            return close()
          }
          if (state.state === 'failed') return fail(HAND_OVER_FAILED_COPY)
        }
      })()
    },
  })
}

/**
 * Whether a send can be handed over: the mint said so, and the message is
 * plain text the person typed (no attachment, no reply to a message or card,
 * no reaction), with no persona or skill, and no turn of eve's still running
 * in the chat (a send then steers it), and no longer than a hand-over takes
 * (a longer one goes to our models, as an attachment does). Pure.
 */
export function canHandOver(args: {
  handOver: boolean | undefined
  lastUser: { parts?: ReadonlyArray<{ type: string; text?: string }>; metadata?: unknown } | undefined
  /** What comes with the message, encoded. */
  ctx?: string
  files: number
  replyNotes: number
  agentId?: string
  skillId?: string
  teammate: boolean
  eveTurnRunning: boolean
}): boolean {
  if (args.handOver !== true || !args.lastUser || args.teammate || args.agentId || args.skillId || args.eveTurnRunning) return false
  if (args.files > 0 || args.replyNotes > 0) return false
  const parts = args.lastUser.parts ?? []
  if (parts.length === 0 || parts.some((p) => p.type !== 'text')) return false
  const text = parts.map((p) => p.text ?? '').join('')
  if (text.length > APP_MESSAGE_MAX_CHARS || new TextEncoder().encode(text).length > APP_MESSAGE_MAX_BYTES || (args.ctx?.length ?? 0) > APP_MESSAGE_CTX_MAX_CHARS) return false
  const meta = args.lastUser.metadata
  if (meta && typeof meta === 'object' && ('replyTo' in meta || 'replyCard' in meta || 'reaction' in meta)) return false
  return true
}

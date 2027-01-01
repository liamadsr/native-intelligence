/**
 * "Try a call": a voice call from this window to the agent, as a customer
 * would have it. The microphone goes out and the agent's voice comes back over
 * WebRTC; the server joins the call (POST /api/account/calls/try) and marks it
 * a test. Everything taken here (microphone, connection, sound) is let go when
 * the call ends, however it ends. Browser only.
 */

export type VoiceCallState = 'connecting' | 'listening' | 'talking' | 'ended'

export interface VoiceCall {
  hangUp: () => void
}

export interface VoiceCallEvents {
  onState: (state: VoiceCallState) => void
  /** Why it ended, in words for the page; null: hung up, by either side. */
  onEnd: (problem: string | null) => void
}

/** The longest wait for the browser's network addresses; the ones found by then are enough. */
const ICE_WAIT_MS = 2_000
const CONNECT_WAIT_MS = 20_000
/** Quiet this long, and the agent has stopped talking. */
const PAUSE_MS = 500
const TALKING_LEVEL = 0.01

export const MIC_REFUSED = 'Your microphone is off for this page. Allow it in your browser or in your computer’s settings, then try again.'
export const NO_MIC = 'We couldn’t find a microphone. Plug one in, then try again.'
const NOT_STARTED = 'The call couldn’t start. Try again in a minute.'
const DROPPED = 'The call dropped. Try again.'

class Problem extends Error {}

function micProblem(err: unknown): Problem {
  const name = (err as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return new Problem(MIC_REFUSED)
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Problem(NO_MIC)
  return new Problem('Your microphone couldn’t be used. Close other apps that use it, then try again.')
}

const gathered = (pc: RTCPeerConnection) =>
  new Promise<void>((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve()
    const done = () => {
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = () => pc.iceGatheringState === 'complete' && done()
    const timer = setTimeout(done, ICE_WAIT_MS)
    pc.addEventListener('icegatheringstatechange', check)
  })

/** Start a call. Call it from a press: the browser asks for the microphone and lets the sound play. */
export function startVoiceCall({ onState, onEnd }: VoiceCallEvents): VoiceCall {
  let over = false
  let mic: MediaStream | null = null
  let pc: RTCPeerConnection | null = null
  let state: VoiceCallState | null = null
  let ear: ReturnType<typeof setInterval> | undefined
  let slow: ReturnType<typeof setTimeout> | undefined
  const asked = new AbortController()
  const audio = new Audio()
  audio.autoplay = true

  const say = (next: VoiceCallState) => {
    if (next === state) return
    state = next
    onState(next)
  }
  const end = (problem: string | null) => {
    if (over) return
    over = true
    clearInterval(ear)
    clearTimeout(slow)
    asked.abort()
    mic?.getTracks().forEach((t) => t.stop())
    pc?.close()
    audio.pause()
    audio.srcObject = null
    say('ended')
    onEnd(problem)
  }

  /** Who is talking, from the loudness of the voice that comes in. */
  const listen = (receiver: RTCRtpReceiver) => {
    let heard = 0
    clearInterval(ear)
    ear = setInterval(() => {
      const level = receiver.getSynchronizationSources?.()[0]?.audioLevel ?? 0
      if (level > TALKING_LEVEL) heard = Date.now()
      if (state !== 'connecting') say(Date.now() - heard < PAUSE_MS ? 'talking' : 'listening')
    }, 120)
  }

  const run = async () => {
    say('connecting')
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') throw new Problem('This browser can’t make a voice call. Open the page in another one.')
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((err) => {
      throw micProblem(err)
    })
    // Hung up while the browser was asking.
    if (over) return stream.getTracks().forEach((t) => t.stop())
    mic = stream

    const conn = (pc = new RTCPeerConnection())
    const events = conn.createDataChannel('oai-events')
    events.onclose = () => end(null)
    conn.ontrack = (e) => {
      audio.srcObject = e.streams[0] ?? new MediaStream([e.track])
      void audio.play?.()?.catch(() => undefined)
      listen(e.receiver)
    }
    conn.onconnectionstatechange = () => {
      if (conn.connectionState === 'connected') {
        clearTimeout(slow)
        if (state === 'connecting') say('listening')
      } else if (conn.connectionState === 'failed') end(state === 'connecting' ? NOT_STARTED : DROPPED)
    }
    conn.addTransceiver(mic.getAudioTracks()[0], { direction: 'sendrecv', streams: [mic] })
    await conn.setLocalDescription(await conn.createOffer())
    await gathered(conn)
    if (over) return

    const res = await fetch('/api/account/calls/try', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sdp: conn.localDescription?.sdp }),
      signal: asked.signal,
    })
    const json = (await res.json().catch(() => ({}))) as { sdp?: string; error?: string }
    if (over) return
    if (!res.ok || !json.sdp) throw new Problem(json.error ?? NOT_STARTED)
    slow = setTimeout(() => end(NOT_STARTED), CONNECT_WAIT_MS)
    await conn.setRemoteDescription({ type: 'answer', sdp: json.sdp })
  }

  run().catch((err) => end(err instanceof Problem ? err.message : NOT_STARTED))
  return { hangUp: () => end(null) }
}

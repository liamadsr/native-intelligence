// @vitest-environment jsdom
/** The strip on Leads, and "Try a call", which lets go of everything it took. */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// The orb runs frames of its own; the timers counted here are the call's.
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
import { mount, stubServer } from './harness'
import { LiveCallStrip } from '../live-call-strip'
import { TryCall } from '../try-call'
import { MIC_REFUSED } from '../voice-call'

let ui: ReturnType<typeof mount>
beforeEach(() => {
  vi.useFakeTimers()
  ui = mount()
})
afterEach(() => {
  ui.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the live strip', () => {
  const LIVE = { id: 'l1', contact_id: null, caller: '(718) 555-0131', started_at: '', turns: [{ who: 'caller', text: 'It has a wine stain.', ms: 0 }] }

  it('is nothing while nobody is on the phone, then shows the call and what is said', async () => {
    let calls: unknown[] = []
    const server = stubServer(() => ({ calls }))
    await ui.show(<LiveCallStrip />)
    expect(ui.host.innerHTML).toBe('')
    calls = [{ ...LIVE, started_at: new Date(Date.now() - 70_000).toISOString() }]
    await act(async () => vi.advanceTimersByTimeAsync(10_000))
    expect(ui.text()).toContain('Your agent is on the phone with (718) 555-0131')
    expect(ui.text()).toContain('1 min 20 s so far.')
    await ui.press('Read along')
    expect(document.querySelector('[hidden]')).toBeNull()
    expect(ui.text()).toContain('It has a wine stain.')
    calls = []
    await act(async () => vi.advanceTimersByTimeAsync(3_000))
    expect(ui.host.innerHTML).toBe('')
    expect(server.writes()).toEqual([])
  })

  it('asks nothing while the page can’t be seen or isn’t in front', async () => {
    const server = stubServer(() => ({ calls: [] }))
    await ui.show(<LiveCallStrip inFront={false} />)
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    expect(server.asked).toHaveLength(0)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await ui.show(<LiveCallStrip />)
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    expect(server.asked).toHaveLength(0)
  })
})

describe('try a call', () => {
  const track = { stop: vi.fn() }
  let pc: FakePeer
  let level = 0
  class FakePeer extends EventTarget {
    iceGatheringState = 'new'
    connectionState = 'new'
    localDescription: { sdp: string } | null = null
    onconnectionstatechange: (() => void) | null = null
    ontrack: ((e: unknown) => void) | null = null
    channel = { label: '', onclose: null as (() => void) | null }
    close = vi.fn()
    addTransceiver = vi.fn()
    setRemoteDescription = vi.fn(async () => {})
    constructor() {
      super()
      pc = this
    }
    createDataChannel(label: string) {
      this.channel.label = label
      return this.channel
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0 offer' }
    }
    async setLocalDescription(d: { sdp: string }) {
      this.localDescription = d
    }
    to(state: string) {
      this.connectionState = state
      this.onconnectionstatechange?.()
    }
  }
  const mic = vi.fn()
  beforeEach(() => {
    track.stop.mockClear()
    level = 0
    mic.mockReset().mockResolvedValue({ getTracks: () => [track], getAudioTracks: () => [track] })
    vi.stubGlobal('RTCPeerConnection', FakePeer)
    vi.stubGlobal('MediaStream', class {})
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: mic } })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, writable: true, value: null })
  })
  const done = vi.fn()
  const start = async (answer: () => unknown = () => ({ call_id: 'x', sdp: 'v=0 answer' })) => {
    done.mockClear()
    const server = stubServer(answer)
    await ui.show(<TryCall canTry line="Ask for a price." onDone={done} />)
    expect(mic).not.toHaveBeenCalled()
    await ui.press('Talk to your agent')
    // Addresses never finish gathering here: it goes on after the cap.
    await act(async () => vi.advanceTimersByTimeAsync(2_000))
    return server
  }

  it('offers sound and the events channel, says who is talking, and hangs up clean', async () => {
    const server = await start()
    expect(pc.channel.label).toBe('oai-events')
    expect(pc.addTransceiver).toHaveBeenCalledTimes(1)
    expect(server.writes()).toEqual([{ url: '/api/account/calls/try', method: 'POST', body: { sdp: 'v=0 offer' } }])
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'v=0 answer' })
    await act(async () => {
      pc.ontrack?.({ streams: [{}], track, receiver: { getSynchronizationSources: () => [{ audioLevel: level }] } })
      pc.to('connected')
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(ui.text()).toContain('Listening to you')
    level = 0.4
    await act(async () => vi.advanceTimersByTimeAsync(200))
    expect(ui.text()).toContain('Your agent is talking')
    await ui.press('Hang up')
    expect(track.stop).toHaveBeenCalled()
    expect(pc.close).toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets go of the microphone when the page goes away', async () => {
    await start()
    await ui.show(null)
    expect(track.stop).toHaveBeenCalled()
    expect(pc.close).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets go of a microphone allowed after hanging up', async () => {
    let allow: (s: unknown) => void = () => {}
    mic.mockReturnValue(new Promise((r) => (allow = r)))
    await start()
    await ui.press('Hang up')
    await act(async () => allow({ getTracks: () => [track], getAudioTracks: () => [track] }))
    expect(track.stop).toHaveBeenCalled()
  })

  it('says why, and cleans up, when the server refuses', async () => {
    await start(() => [409, { error: "This month's minutes are used.", code: 'NO_MINUTES' }])
    expect(ui.text()).toContain("This month's minutes are used.")
    expect(track.stop).toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('says when the microphone is refused, or a call can’t be tried here', async () => {
    mic.mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
    const server = await start()
    expect(ui.text()).toContain(MIC_REFUSED)
    expect(server.asked).toHaveLength(0)
    await ui.show(<TryCall canTry={false} line="" />)
    expect(ui.text()).toContain('You can’t try a call here yet')
  })
})

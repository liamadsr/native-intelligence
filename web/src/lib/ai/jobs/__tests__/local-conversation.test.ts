/**
 * The main agent's conversations on a computer's model ("Built: conversations
 * on a local model", docs/plans/models-and-jobs.md): which turns may run
 * there (only the person's own home thread), and where one runs this time.
 * Made-up people and computers.
 */
import { describe, expect, it } from 'vitest'
import type { JobRule } from '../catalog'
import { decideConversationLocal, localConversationJob } from '../local-route'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const ready = { deviceId: MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false, perJob: false, contextWindow: null, modelProblem: null }
const off = { ...ready, online: false }
const SKIP: JobRule = { ifUnavailable: 'skip', waitMinutes: null, waitThen: null }
const FALLBACK: JobRule = { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }

describe('localConversationJob', () => {
  it('the person’s own messages, wherever they come from, and the home thread’s scheduled turns', () => {
    expect(localConversationJob({})).toBe('main_messages')
    expect(localConversationJob({ server: 'channel_turn', surface: 'slack' })).toBe('main_messages')
    expect(localConversationJob({ server: 'channel_turn', surface: 'sms' })).toBe('main_messages')
    expect(localConversationJob({ server: 'home_turn', homeTurnReason: 'approval' })).toBe('main_messages')
    expect(localConversationJob({ server: 'home_turn', homeTurnReason: 'digest' })).toBe('main_scheduled')
    expect(localConversationJob({ server: 'home_turn', homeTurnReason: 'check_in' })).toBe('main_scheduled')
  })

  it('never a teammate’s chat, a guest, a device ask, a phone call, a relay into a bot’s thread or the server’s compaction', () => {
    expect(localConversationJob({ teammateId: 'bot-1' })).toBeNull()
    expect(localConversationJob({ teammateId: 'bot-1', relay: 'relay-1' })).toBeNull()
    expect(localConversationJob({ relay: 'relay-1' })).toBeNull()
    expect(localConversationJob({ guestId: 'guest-1', server: 'channel_turn', surface: 'sms' })).toBeNull()
    expect(localConversationJob({ surface: 'device_ask' })).toBeNull()
    expect(localConversationJob({ server: 'channel_turn', surface: 'call' })).toBeNull()
    expect(localConversationJob({ server: 'home_turn', homeTurnReason: 'call' })).toBeNull()
    expect(localConversationJob({ server: 'idle_compaction' })).toBeNull()
  })

  it('never a home turn that carries another person’s words, nor another person’s agent’s message', () => {
    for (const reason of ['guest_ask', 'agent_ask', 'agent_answer']) {
      expect(localConversationJob({ server: 'home_turn', homeTurnReason: reason }), reason).toBeNull()
    }
    expect(localConversationJob({ server: 'channel_turn', surface: 'dial8' })).toBeNull()
    // The person's own scheduled turns still may.
    for (const reason of ['digest', 'check_in', 'helper_report', 'event', 'dreamer']) {
      expect(localConversationJob({ server: 'home_turn', homeTurnReason: reason }), reason).toBe('main_scheduled')
    }
  })
})

describe('decideConversationLocal', () => {
  it('ready: runs on the computer', () => {
    expect(decideConversationLocal({ jobKey: 'main_messages', deviceId: MAC, device: ready, saved: null })).toMatchObject({ kind: 'local', modelLabel: 'qwen3:32b', computer: 'Ana’s Studio' })
  })

  it('offline: a rule that falls back runs on our models and says why', () => {
    expect(decideConversationLocal({ jobKey: 'main_scheduled', deviceId: MAC, device: off, saved: FALLBACK })).toEqual({
      kind: 'ours',
      fellBackFrom: 'local',
      reason: 'Ana’s Studio isn’t connected, so it ran on our models',
    })
  })

  it('offline with a skip rule: a scheduled turn is skipped, the person’s own message is still answered on ours', () => {
    expect(decideConversationLocal({ jobKey: 'main_scheduled', deviceId: MAC, device: off, saved: SKIP })).toMatchObject({ kind: 'skip' })
    const own = decideConversationLocal({ jobKey: 'main_messages', deviceId: MAC, device: off, saved: SKIP })
    expect(own.kind).toBe('ours')
    expect(own).toMatchObject({ fellBackFrom: 'local' })
    expect((own as { reason: string }).reason).toContain('your own messages are always answered')
  })

  it('a computer that is gone never waits: a conversation can’t', () => {
    const d = decideConversationLocal({ jobKey: 'main_scheduled', deviceId: MAC, device: null, saved: { ifUnavailable: 'wait', waitMinutes: 30, waitThen: 'fallback' } })
    expect(d.kind).toBe('ours')
  })
})

/**
 * Which of the orb's eight states each thing the agent can be doing is shown
 * as: one small function per source of truth. Anything new or unknown rests.
 */
import type { TalkRingState } from '@/app/hud/dictate/talk-ring'
import type { VoicePhase } from '@/hooks/use-voice-mode'
import type { AgentRunStatus } from '@/lib/agent-run/types'
import type { BotState } from '@/lib/bots/bot-work-server'
import type { LocalAgentStatus } from '@/lib/local-agent/store'
import type { InteractivePhase } from '@/lib/voice/interactive-store'
import type { OrbState } from './ni-orb'

const RUN: Record<AgentRunStatus, OrbState> = {
  queued: 'working',
  running: 'working',
  canceling: 'working',
  needs_input: 'needs',
  pr_open: 'done',
  completed: 'done',
  failed: 'failed',
  canceled: 'resting',
}
/** A run in the cloud (lib/agent-run/types.ts). */
export const runOrbState = (status: AgentRunStatus): OrbState => RUN[status] ?? 'resting'

const LOCAL: Partial<Record<LocalAgentStatus, OrbState>> = {
  queued: 'working',
  starting: 'working',
  running: 'working',
  waiting: 'needs',
  failed: 'failed',
  interrupted: 'failed',
  expired: 'failed',
}
/** An agent on the person's own computer (lib/local-agent/store.ts). */
export const localAgentOrbState = (status: LocalAgentStatus): OrbState => LOCAL[status] ?? 'resting'

const BOT: Record<BotState, OrbState> = { working: 'working', asleep: 'paused', awake: 'resting' }
/** One of the team's agents, as a whole (lib/bots/bot-work-server.ts). */
export const botOrbState = (state: BotState): OrbState => BOT[state] ?? 'resting'

const TALK: Record<TalkRingState, OrbState> = { listening: 'listening', thinking: 'working', speaking: 'speaking', waiting: 'resting' }
/** The talk circle (app/hud/dictate). */
export const talkOrbState = (state: TalkRingState): OrbState => TALK[state] ?? 'resting'

const VOICE: Record<VoicePhase, OrbState> = { starting: 'resting', listening: 'listening', thinking: 'working', speaking: 'speaking', muted: 'resting' }
/** Voice mode in a chat (hooks/use-voice-mode.ts). */
export const voiceOrbState = (phase: VoicePhase): OrbState => VOICE[phase] ?? 'resting'

const INTERACTIVE: Record<InteractivePhase, OrbState> = {
  off: 'resting',
  listening: 'listening',
  heard: 'listening',
  thinking: 'working',
  answering: 'speaking',
  'follow-up': 'listening',
}
/** The Interactive toggle's conversation (lib/voice/interactive-store.ts). */
export const interactiveOrbState = (phase: InteractivePhase): OrbState => INTERACTIVE[phase] ?? 'resting'

/**
 * Setting up a free account's agent in the person's own Claude Code: where
 * they are, and the words each state says. CLIENT-SAFE and pure; read by
 * ./server.ts, drawn by src/components/agent-setup.
 */
import { AGENT_NOT_SET_UP_MESSAGE } from '@/lib/billing/free-account'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'

export const AGENT_SETUP_URL = '/api/account/agent-setup'
/** Fired in the window when a message was kept for the person's Mac, or the setup changed: whoever shows it reads it again. */
export const AGENT_SETUP_CHANGED_EVENT = 'ni:agent-setup-changed'

const WORKER = 'claude-code'

/** What comes next: the Mac app, Claude Code on it, the person's yes, or nothing. */
export type AgentSetupStep = 'app' | 'claude' | 'allow' | 'done'

export interface AgentSetup {
  /** On a free account. False: nothing of this is shown. */
  free: boolean
  email: string
  firstName: string
  step: AgentSetupStep
  /** The Mac it runs on, or the one to set up. */
  computer: { deviceId: string; name: string; online: boolean } | null
  /** Its yes is given: only the jobs are left to set, so it isn't asked again. */
  allowed: boolean
  /** A message waiting for the Mac. */
  held: AgentHeld | null
}

export interface AgentHeld {
  why: 'asleep' | 'busy' | 'not_ready'
  computer: string
  /** What the computer said, when something has to be done on it first. */
  problem: string | null
}

export const isMac = (d: Pick<OwnAgentDevice, 'platform'>) => !d.platform.toLowerCase().startsWith('win') && !/^(ios|ipados|iphone|watch)/i.test(d.platform)
const offersClaude = (d: OwnAgentDevice) => d.offers?.some((o) => o.id === WORKER) === true
const allowsClaude = (d: OwnAgentDevice) => d.backgroundAgents?.includes(WORKER) === true
const canAsk = (d: OwnAgentDevice) => d.capabilities.includes('backgroundJobs') && d.backgroundAgents !== null

/** The Mac to set up: one the jobs already name, else the one furthest along, an awake one first. Pure. */
export function setupComputer(devices: readonly OwnAgentDevice[], current: string | null): OwnAgentDevice | null {
  const macs = devices.filter(isMac)
  const score = (d: OwnAgentDevice) => (d.deviceId === current ? 16 : 0) + (allowsClaude(d) ? 8 : 0) + (offersClaude(d) ? 4 : 0) + (d.online ? 2 : 0) + (canAsk(d) ? 1 : 0)
  return [...macs].sort((a, b) => score(b) - score(a))[0] ?? null
}

/** Where the setup stands. `jobDeviceId`: the computer the chat is set to run on, when it runs on the person's own agent. Pure. */
export function setupStep(computer: OwnAgentDevice | null, jobDeviceId: string | null): AgentSetupStep {
  // An app too old to be asked is the app's step again.
  if (!computer || !canAsk(computer)) return 'app'
  if (allowsClaude(computer)) return jobDeviceId === computer.deviceId ? 'done' : 'allow'
  return offersClaude(computer) ? 'allow' : 'claude'
}

// ── Words ──────────────────────────────────────────────────────────────────

/** A reason the agent can't run: what happened, and the one thing that fixes it. */
export interface AgentTrouble {
  title: string
  text: string
}

export type TroubleKind = 'asleep' | 'busy' | 'not_installed' | 'signed_out' | 'plan_limit' | 'other'

/** What a computer's own sentence says is wrong (desktop local_agent/workers.rs, the agent's sign-in hint, a plan's limit). Pure. */
export function troubleKind(problem: string | null | undefined): TroubleKind {
  const p = (problem ?? '').replace(/’/g, "'").toLowerCase()
  if (/isn't installed|not installed/.test(p)) return 'not_installed'
  if (/isn't signed in|not signed in|signed out|\/login|authentication/.test(p)) return 'signed_out'
  if (/usage limit|plan's limit|rate limit|limit reached|hit your limit/.test(p)) return 'plan_limit'
  if (/asleep|offline/.test(p)) return 'asleep'
  return 'other'
}

export function agentTrouble(kind: TroubleKind, computer: string, said?: string | null): AgentTrouble {
  switch (kind) {
    case 'asleep':
      return { title: `${computer} is asleep`, text: 'Your message is saved. The agent answers when the Mac wakes up.' }
    case 'busy':
      return { title: `${computer} is busy`, text: 'Your message is saved. The agent answers when the Mac is free.' }
    case 'not_installed':
      return { title: `Claude Code isn’t on ${computer} yet`, text: 'Install it, then try again.' }
    case 'signed_out':
      return { title: `Claude Code is signed out on ${computer}`, text: 'Open it and sign in, then try again.' }
    case 'plan_limit':
      return { title: 'Your Claude plan’s limit is reached', text: 'The agent goes on when it resets.' }
    default:
      return { title: `Claude Code can’t run on ${computer}`, text: said || AGENT_NOT_SET_UP_MESSAGE }
  }
}

export function heldTrouble(held: AgentHeld): AgentTrouble {
  const kind = held.why === 'not_ready' ? troubleKind(held.problem) : held.why
  return agentTrouble(kind, held.computer, held.problem)
}

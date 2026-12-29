/**
 * The one mark for an agent (Liam, 2026-10-17: no faces, no initials):
 * lucide's Boxes, the icon the agent picker always wore, in a neutral muted
 * colour. Every place that shows an agent uses it, sized to fit
 * (`className`); a place that takes an icon component (a menu row, an icon
 * map) uses AGENT_ICON. Where the agent stands as itself (the chat, the side
 * panel's card, the live HUD, the voice bird) it is its orb
 * (agent-orb/agent-orb.tsx).
 * Decorative: it always stands beside the agent's name.
 */
import { ENTITY_IDENTITIES } from '@/lib/entities/entity-identity'
import { cn } from '@/lib/utils'

/** The agent's glyph, from the one map of every kind's (lib/entities/entity-identity.ts). */
export const AGENT_ICON = ENTITY_IDENTITIES.agent.icon

export function AgentIcon({ className }: { className?: string }) {
  return <AGENT_ICON aria-hidden data-agent-icon="" className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground', className)} />
}

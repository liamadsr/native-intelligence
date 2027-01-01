import type { OrbState } from '@/components/agent-orb/agent-orb'

/** What /l/done says for each way a link's flow ends (the agent says the rest by text). */
export const LINK_DONE_COPY: Record<string, { orb: OrbState; title: string; description: string }> = {
  connected: { orb: 'done', title: 'You’re connected', description: 'I’ve texted you what’s next.' },
  partial: { orb: 'done', title: 'Partly connected', description: 'Part of it connected. I’ve texted you what happened.' },
  failed: { orb: 'failed', title: 'That didn’t connect', description: 'Nothing was connected. Text me for a new link and try again.' },
  list: { orb: 'done', title: 'Your list is in', description: 'I’ve texted you what’s next.' },
  sent: { orb: 'done', title: 'A new link is on its way', description: 'It’s in your messages.' },
  unsent: { orb: 'resting', title: 'No new link just now', description: 'Text me and I’ll send you one.' },
  invalid: { orb: 'resting', title: 'This link no longer works', description: 'It was already used or it ran out. Text me for a new one.' },
}

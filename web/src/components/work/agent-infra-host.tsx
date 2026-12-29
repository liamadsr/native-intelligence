'use client'

/**
 * The page-wide pieces the agents' surfaces read, held once for the dashboard
 * (mounted beside the main chat in dashboard-shell.tsx). It draws nothing:
 *
 *   - who an area face's notices speak as, for the notices outside the shell's
 *     shared source (a banner's thread and title, a toast's signature):
 *     notice-speakers.ts, off the roster;
 *   - the voices the agents speak in (lib/bots/bot-voice.ts): the agents this
 *     person sees, in the roster's order, with the voices they chose, so no
 *     two share one while there are enough to go round
 *     (an agent's page reading replies aloud, the editor's Automatic);
 *   - the cards' picker lists (card-pickers.ts), loaded once for the page for
 *     the workspaces a card host names (the For you column, an agent's page),
 *     so a host mounting again fetches nothing it already has.
 */
import { useEffect, useMemo } from 'react'
import { useAgentWorkShared } from '@/components/work/agent-work-provider'
import { useRailPickerData } from '@/hooks/use-rail-picker-data'
import { drawnBots } from '@/lib/bots/agent-teammate'
import { chosenVoicesOf, useBotVoiceCrew } from '@/lib/bots/bot-voice'
import { publishCardPickers, useWantedCardWorkspaces } from '@/lib/bots/card-pickers'
import { publishNoticeSpeakers } from '@/lib/bots/notice-speakers'

export function AgentInfraHost() {
  const { work } = useAgentWorkShared()
  useEffect(() => publishNoticeSpeakers(work.roster), [work.roster])

  const crew = useMemo(() => drawnBots(work.roster), [work.roster])
  useBotVoiceCrew(
    useMemo(() => crew.map((t) => t.id), [crew]),
    useMemo(() => chosenVoicesOf(crew), [crew]),
  )

  const pickers = useRailPickerData(useWantedCardWorkspaces())
  useEffect(() => publishCardPickers(pickers.get), [pickers])
  useEffect(() => () => publishCardPickers(null), [])
  return null
}

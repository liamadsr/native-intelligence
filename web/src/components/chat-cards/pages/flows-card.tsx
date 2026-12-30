'use client'

/**
 * Flows as a card: the real FlowsView. Inline it is the list; the canvas
 * editor (FlowCanvasEditor) opens in full screen only, so a row clicked
 * inline takes the card full screen with that flow open. Which flow is open
 * is kept with the card, so it survives the move between the two.
 */
import * as React from 'react'
import { FlowsView } from '@/app/account/(dashboard)/views/flows-view'
import { useCardNav, useCardNavStoreSync } from '../card-history'
import { PageCardSurface, usePageCardSurface, type PageCardProps } from './page-card'

export default function FlowsCard(props: PageCardProps) {
  const { toolCallId, store, fullScreen } = props
  const surface = usePageCardSurface(props)
  // Which flow the canvas is on: a step of the card's history, so Back returns to the list.
  const nav = useCardNav<string | null>(
    'flow',
    () => store.state(toolCallId).editing ?? null,
    (flow) => store.update(toolCallId, { editing: flow, editingRun: null }, { touch: true }),
    () => null,
  )
  // A flow asked for from outside (a link, a notification) opens in the card already here.
  useCardNavStoreSync(store, nav, () => store.state(toolCallId).editing)
  const { set } = nav
  const editing = fullScreen ? nav.value : null
  // The run it was opened on lands once, with the flow it belongs to.
  const [run] = React.useState<string | null>(() => store.state(toolCallId).editingRun ?? null)
  const card = React.useMemo(
    () => ({
      editing,
      run: editing && editing === store.state(toolCallId).editing ? run : null,
      onEdit: (flow: string | null) => {
        set(flow)
        if (flow && !fullScreen) store.enterFullScreen(toolCallId)
      },
    }),
    [editing, run, fullScreen, store, toolCallId, set],
  )
  return (
    <PageCardSurface surface={surface}>
      <div className="h-full min-h-0">
        <FlowsView card={card} />
      </div>
    </PageCardSurface>
  )
}

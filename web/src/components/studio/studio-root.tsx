'use client'

/**
 * The Studio, mounted: the editor app (./ui) inside the one element its stylesheet and its keyboard handlers are
 * scoped to (./studio-env.ts, ./ui/studio.css).
 *
 * The editor reads media by address while it previews, so before it mounts it is told where this workspace's
 * files are served from; a workspace switch remounts it (the key), since everything it holds (the open video, its
 * undo history, the library) belongs to the workspace it was opened in.
 *
 * Its navigation is its own: three levels named by the card header's breadcrumb (Liam, 12-10: "Studio › Project ›
 * Video"), and a video's pages as tabs on the page (./ui/AppRail.tsx). The app's sub-nav beside its rail switches
 * between Outreach's pages, the Studio one of them (Liam, 11-13).
 *
 * If something in the editor breaks, the page says so with a way back instead of going blank: the edit is saved
 * on the server after every change.
 */
import './ui/media-budget'
import * as React from 'react'
import { setAssetBase } from '@/lib/studio/engine/asset-base'
import { App } from './ui/App'
import type { EditorChatLink } from './ui/chat-note'
import { ContextMenuProvider } from './ui/ContextMenu'
import { setStudioRoot, setStudioWorkspace, studioFileBase } from './studio-env'
import './ui/studio.css'
import './ui/studio-shell.css'
import './ui/studio-next.css'

class Recover extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    console.error('[studio] the editor crashed:', error)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="studio-recover">
        <h2>Studio stopped for a moment</h2>
        <p>
          Your work is saved. Open it again to carry on. If it keeps happening, tell your agent this line:{' '}
          <code>{String(this.state.error.message).slice(0, 300)}</code>
        </p>
        <button className="primary" onClick={() => this.setState({ error: null })}>
          Open it again
        </button>
      </div>
    )
  }
}

/** A video's pages, and 'project' for the Studio project it is in. */
export type StudioPage = 'project' | 'overview' | 'storyboard' | 'cast' | 'edit'

export interface StudioRootProps {
  workspaceId: string
  /** The video to open on (a link to one video, the agent showing one); absent: where the person left off. */
  videoId?: string | null
  /** The page of that video to open on. */
  page?: StudioPage
  /** The Studio project to open on, its own page (a link to one Studio project); instead of `videoId`. */
  studioProjectId?: string | null
  /** The Studio's card is the page in front (its settings may stand in the app's right column). */
  front?: boolean
  /** Which request `videoId`, `page` and `studioProjectId` are: a new number asks again, even for the same place (the Studio may have moved away since). */
  ask?: number
  /** Told which video is open and on which page, whenever that changes, and the Studio project it is in once known (none: a lone video). */
  onPlace?: (place: { videoId: string | null; title: string | null; page: StudioPage; studioProject?: { id: string; title: string } | null }) => void
  /**
   * Handed what the app's agent is told about the editor when the person messages it with the Studio in front (the
   * video, the playhead, the selection: ui/chat-note.ts) and how to save their edits first; null as the editor goes.
   */
  onLive?: (link: EditorChatLink | null) => void
}

export default function StudioRoot({ workspaceId, videoId, page, studioProjectId, ask, front, onPlace, onLive }: StudioRootProps) {
  // Set while rendering, before the editor's first read of a media address.
  setAssetBase(studioFileBase(workspaceId))
  setStudioWorkspace(workspaceId)
  const rootRef = React.useCallback((element: HTMLDivElement | null) => setStudioRoot(element), [])
  return (
    <div ref={rootRef} className="ni-studio ni-studio-root" data-studio-root="">
      <Recover key={workspaceId}>
        <ContextMenuProvider>
          <App key={workspaceId} openVideoId={videoId ?? null} openPage={page} openStudioProjectId={studioProjectId ?? null} openAsk={ask} front={front} onPlace={onPlace} onLive={onLive} />
        </ContextMenuProvider>
      </Recover>
    </div>
  )
}

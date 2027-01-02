'use client'

/**
 * The Studio as a card: making videos and ads. Studio projects and their videos, each video's script, cast and
 * storyboard, and the editor (the preview, the timeline, the inspector), all inside the card.
 *
 * The Studio is one of Outreach's pages (Liam, 11-13: "it should be part of the outreach page"): the sub-nav
 * beside the app's rail switches between Outreach's pages. The Studio's own navigation is three levels, named by
 * the card header's breadcrumb (Liam, 12-10: "Studio › Project › Video"): the Studio's home (every Studio project
 * and video), a Studio project's page, and a video, whose pages (Script, Cast, Storyboard, Edit) are tabs on the
 * page (components/studio/ui/AppRail.tsx). The card is titled "Studio" whatever it was opened on.
 *
 * The card's header is the Studio's (ui/App.tsx; Liam, 11-22: a page's controls live in its card's header): the
 * place is its breadcrumb ("Studio › <project> › <video>", the video renamed in place, "Studio" back to the home),
 * and the level's actions stand at its right (a video's Undo, Redo, Record, Share, Export and menu). The Studio draws
 * no header row of its own.
 *
 * The editor is a large bundle with a video player in it, and it measures the window as it mounts: it loads the
 * first time a Studio card is opened, in the browser only, never on the server.
 *
 * Where the card is, is a video and one of its pages (overview, storyboard, cast, edit), or a Studio project (its
 * page). The place moves two ways, and the two must not answer each other:
 *
 *   The Studio moves   the person opens another video or page inside it. The card keeps the place (so it opens
 *                      there again, and the agent's note says what the person is looking at). The Studio is not
 *                      told: it is already there.
 *   The card moves     a link to one video or Studio project, the agent showing the video it just made, the
 *                      header's Back. The Studio is asked to go there.
 *
 * So a place the Studio itself reported is never handed back to it as a request. Without that, the two would
 * trade places for ever (the card asking for the page the Studio just left). Each request is a new one (`ask`
 * counts them), so asking for a place the Studio has since moved away from moves it back, and asking for where
 * it is already does nothing.
 *
 * The agent in the app's chat is the Studio's agent (the editor has none of its own). When the person sends it a
 * message with this card in front, the chat's card store asks the card what the editor shows at that moment
 * (ChatCardStore.provideLive): the video, its Studio project, the page, the playhead, the format and what is
 * selected (lib/chat-cards/studio-note.ts), after the editor has saved the person's edits (settle), so the agent
 * edits what they see. Read then and only then: nothing is reported as the playhead moves or the selection
 * changes. Never for a guest of the workspace (the Studio refuses one).
 */
import * as React from 'react'
import dynamic from 'next/dynamic'
import { useIsWorkspaceGuest, useWorkspaceId } from '@/app/account/workspace-switcher'
import { projectOfVideo, readStudioList, studioList } from '@/components/studio/studio-list'
import { useStudioRevision } from '@/components/studio/studio-changes'
import type { StudioPage, StudioRootProps } from '@/components/studio/studio-root'
import type { EditorChatLink } from '@/components/studio/ui/chat-note'
import { PageGate, usePagePlace, type PageCardProps } from './page-card'

const StudioRoot = dynamic(() => import('@/components/studio/studio-root'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Opening the Studio…</div>,
})

const VIDEO_PAGES: readonly StudioPage[] = ['overview', 'storyboard', 'cast', 'edit']

/**
 * A place in the Studio: one video and which of its pages (none: the one it opens on), one Studio project (its
 * page: `projectId`, no video), or nowhere in particular (where the person left off).
 */
export interface StudioPlace {
  videoId: string | null
  projectId: string | null
  page: StudioPage | null
}

const NOWHERE: StudioPlace = { videoId: null, projectId: null, page: null }

/** The place a card's `at` and `tab` name. */
export function studioPlaceOf(at: { type: string; id: string } | null | undefined, tab: string | undefined): StudioPlace {
  if (at?.type === 'studio_project') return { videoId: null, projectId: at.id, page: 'project' }
  if (at?.type !== 'studio_video') return NOWHERE
  return { videoId: at.id, projectId: null, page: VIDEO_PAGES.find((p) => p === tab) ?? null }
}

const samePlace = (a: StudioPlace, b: StudioPlace) => a.videoId === b.videoId && a.projectId === b.projectId && a.page === b.page

/** What the Studio is asked to open: a place, and which request it is. */
interface StudioAsk extends StudioPlace {
  n: number
}

export default function StudioCard(props: PageCardProps) {
  const { toolCallId, store } = props
  const workspaceId = useWorkspaceId()
  const { at, tab, go } = usePagePlace(props)
  const place = React.useMemo(() => studioPlaceOf(at, tab), [at, tab])
  const placeRef = React.useRef(place)
  placeRef.current = place
  const atRef = React.useRef(at)
  atRef.current = at

  // Where the Studio last said it is (in the card's terms), and what it was last asked to open.
  const reported = React.useRef<StudioPlace | null>(null)
  const [asked, setAsked] = React.useState<StudioAsk>(() => ({ ...place, n: 0 }))
  React.useEffect(() => {
    // The card's place changed. The Studio's own report coming back is not a request.
    const where = reported.current
    if (where && samePlace(where, place)) return
    setAsked((current) => (!where && samePlace(current, place) ? current : { ...place, n: current.n + 1 }))
  }, [place])

  // Where the Studio is, as it says: the card keeps it. On a Studio project's page that is the project itself (so a
  // reload, the header's history and the agent see the project); a video's page, the video.
  const onPlace = React.useCallback<NonNullable<StudioRootProps['onPlace']>>(
    ({ videoId, title, page, studioProject }) => {
      if (!videoId) return
      const onProject = page === 'project' && !!studioProject
      const now: StudioPlace = onProject
        ? { videoId: null, projectId: studioProject.id, page: 'project' }
        : { videoId, projectId: null, page: page === 'project' ? null : page }
      reported.current = now
      if (samePlace(placeRef.current, now)) return
      if (onProject) go({ type: 'studio_project', id: studioProject.id, label: studioProject.title } as Parameters<typeof go>[0])
      else go({ type: 'studio_video', id: videoId, ...(title ? { label: title } : {}) } as Parameters<typeof go>[0], now.page ?? undefined)
    },
    [go],
  )

  // What the agent is told about the editor when a turn is sent with this card in front (see the header).
  const guest = useIsWorkspaceGuest()
  const link = React.useRef<EditorChatLink | null>(null)
  const onLive = React.useCallback((next: EditorChatLink | null) => {
    link.current = next
  }, [])
  React.useEffect(() => {
    if (guest || !workspaceId) return
    return store.provideLive(toolCallId, {
      read: () => {
        const note = link.current?.note()
        if (!note) return null
        const list = studioList(workspaceId)
        // On a Studio project's page the card's place is the project itself; on a video, the project it is in.
        const here = atRef.current
        const project = here?.type === 'studio_project'
          ? { id: here.id, title: list?.find((c) => c.id === here.id)?.title ?? here.label ?? 'Studio project' }
          : list ? projectOfVideo(list, note.v.id) : null
        return { studio: project ? { ...note, sp: { id: project.id, title: project.title } } : note }
      },
      settle: () => link.current?.flush() ?? Promise.resolve(true),
    })
  }, [store, toolCallId, guest, workspaceId])
  // Which Studio project a video is in, and a project's name, come from the Studio's list
  // (components/studio/studio-list.ts), kept fresh while the card is open: read when there is none yet, when the
  // Studio says its list changed, and when the open video or project is not in it (made since). Never at send time,
  // never on a timer.
  const videoNow = place.videoId
  const projectNow = place.projectId
  const revision = useStudioRevision()
  const readAt = React.useRef(revision)
  React.useEffect(() => {
    if (guest || !workspaceId || (!videoNow && !projectNow)) return
    const list = studioList(workspaceId)
    const known = list?.some((c) => (projectNow ? c.id === projectNow : c.ads.some((a) => a.id === videoNow)))
    if (list && readAt.current === revision && known) return
    readAt.current = revision
    void readStudioList(workspaceId)
  }, [guest, workspaceId, videoNow, projectNow, revision])

  if (!workspaceId) return null
  return (
    <PageGate spec={props.spec}>
      <div className="h-full min-h-0" data-studio-card="">
        <StudioRoot
          workspaceId={workspaceId}
          videoId={asked.videoId}
          page={asked.page && asked.page !== 'project' ? asked.page : undefined}
          studioProjectId={asked.projectId}
          ask={asked.n}
          front={props.fullScreen}
          onPlace={onPlace}
          onLive={onLive}
        />
      </div>
    </PageGate>
  )
}

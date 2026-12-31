'use client'

import { PreferenceActionButton } from '@/components/views/preference-action'
import { EntityAccessSection } from './entity-access-section'

import { useCallback, useEffect, useState } from 'react'
import { ThinkingOrb } from 'thinking-orbs'
import { copyTextToClipboard } from '@/lib/clipboard'
import { toast } from '@/lib/toast'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Share2,
  Copy,
  Check,
  X,
  Loader2,
  Mail,
  Globe,
  Users,
  Film,
  RefreshCw,
} from 'lucide-react'

interface Share {
  id: string
  share_type: 'link' | 'email'
  access_level: 'view' | 'comment'
  shared_with_email: string | null
  share_token: string
  share_url: string
  is_active: boolean
  expires_at: string | null
  show_transcript: boolean
  show_ai_summary: boolean
  show_decisions: boolean
  created_at: string
  /** A Studio video's share: what its link plays (src/lib/studio/server/share-render.ts). */
  render?: ShareRender | null
}

/** What a video's link plays, as GET /api/account/shares answers it. */
export interface ShareRender {
  status: 'ready' | 'preparing' | 'failed' | 'none'
  updating: boolean
  stale: boolean
  failed?: string
}

/** How often the dialog checks back while a video's render is on its way. */
const RENDER_POLL_MS = 4000

/**
 * What a browser is told when a video has no finished export of its current
 * cut (Liam, 11-30: no export on our server): the server's NEEDS_RENDER words.
 */
export const MADE_IN_MAC_APP = 'A shared video is made in the Mac app: open this video in the Studio there and share it. The link plays once it has uploaded.'

/**
 * Start the person's own export of the video on their Mac, uploaded for
 * sharing (the Studio passes it in the desktop app): its job, why not, or null
 * when the person closed the save panel.
 */
export type MakeVideoRender = () => Promise<{ jobId: string } | { error: string } | null>

interface ShareDialogProps {
  /**
   * A company has no public link or email share (the shares table holds
   * captures and documents): its dialog is only the people, teams and
   * channels it is shared with (EntityAccessSection, migrations 492 and 512).
   * A Studio video shares through the same links (migration 728; Liam, 11-30:
   * "It should use the same sharing settings, not something new"), view only,
   * and its link plays a render of the video (the block below the link).
   */
  shareableType: 'capture' | 'document' | 'company' | 'studio_video'
  shareableId: string
  trigger?: React.ReactNode
  /** Open from outside (the Studio header's Share button), with no trigger of its own. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** A video, in the desktop app: how to make its file on this Mac when none of its current cut exists. */
  makeVideoRender?: MakeVideoRender
}

const TITLE: Record<ShareDialogProps['shareableType'], string> = {
  capture: 'Share Capture',
  document: 'Share Document',
  company: 'Share Company',
  studio_video: 'Share Video',
}

export function ShareDialog({ shareableType, shareableId, trigger, open: openProp, onOpenChange, makeVideoRender }: ShareDialogProps) {
  const linkSharing = shareableType !== 'company'
  const video = shareableType === 'studio_video'
  const [openState, setOpenState] = useState(false)
  const controlled = openProp !== undefined
  const open = controlled ? openProp : openState
  const setOpen = (next: boolean) => {
    if (!controlled) setOpenState(next)
    onOpenChange?.(next)
  }
  const [renderBusy, setRenderBusy] = useState(false)
  // A video: whether a finished export of its current cut exists (GET answers it).
  const [videoFresh, setVideoFresh] = useState(true)
  const [shares, setShares] = useState<Share[]>([])
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)

  // Link share state
  const [linkShare, setLinkShare] = useState<Share | null>(null)
  const [togglingLink, setTogglingLink] = useState(false)

  // Email share state
  const [emailInput, setEmailInput] = useState('')
  const [sharingEmail, setSharingEmail] = useState(false)

  const fetchShares = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const res = await fetch(
      `/api/account/shares?shareable_type=${shareableType}&shareable_id=${shareableId}`,
    ).catch(() => null)
    if (res?.ok) {
      const data = await res.json()
      const all = data.shares as Share[]
      setShares(all)
      setLinkShare(all.find((s) => s.share_type === 'link' && s.is_active) || null)
      if (data.video_render) setVideoFresh(!!data.video_render.fresh)
    } else if (res && !quiet) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      if (body?.error) toast.error(body.error)
    }
    if (!quiet) setLoading(false)
  }, [shareableType, shareableId])

  useEffect(() => {
    if (open && linkSharing) fetchShares()
  }, [open, linkSharing, fetchShares])

  /**
   * A video with no finished export of its current cut: its file is made on
   * this Mac and uploaded for sharing (the job the share waits for). In a
   * browser, nothing to make it with: says so. `undefined` when none is needed,
   * null when it can't go ahead.
   */
  async function videoRenderJob(): Promise<string | undefined | null> {
    if (!video || videoFresh) return undefined
    if (!makeVideoRender) {
      toast.error(MADE_IN_MAC_APP)
      return null
    }
    const made = await makeVideoRender().catch((err: unknown) => ({ error: err instanceof Error ? err.message : "Couldn't start the export on this Mac" }))
    if (!made) return null
    if ('error' in made) {
      toast.error(made.error)
      return null
    }
    return made.jobId
  }

  async function toggleLinkShare() {
    setTogglingLink(true)
    if (linkShare) {
      // Revoke
      const res = await fetch(`/api/account/shares/${linkShare.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      }).catch(() => null)
      if (res?.ok) setLinkShare(null)
      else toast.error("Couldn't turn off the public link. It is still active.")
    } else {
      // Create
      const renderJob = await videoRenderJob()
      if (renderJob === null) {
        setTogglingLink(false)
        return
      }
      const res = await fetch('/api/account/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shareable_type: shareableType,
          shareable_id: shareableId,
          share_type: 'link',
          access_level: 'view',
          ...(renderJob ? { render_job_id: renderJob } : {}),
        }),
      }).catch(() => null)
      if (res?.ok) {
        const data = await res.json()
        setLinkShare(data.share)
        if (data.render_error) toast.error(data.render_error)
      } else {
        const body = (await res?.json().catch(() => null)) as { error?: string } | null
        toast.error(body?.error || "Couldn't create the link")
      }
    }
    setTogglingLink(false)
    fetchShares()
  }

  async function updateLinkShare(updates: Partial<Share>) {
    if (!linkShare) return
    const res = await fetch(`/api/account/shares/${linkShare.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    })
    if (res.ok) {
      const data = await res.json()
      setLinkShare(data.share)
    }
  }

  async function handleEmailShare() {
    if (!emailInput.trim()) return
    setSharingEmail(true)
    const renderJob = await videoRenderJob()
    if (renderJob === null) {
      setSharingEmail(false)
      return
    }
    const res = await fetch('/api/account/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shareable_type: shareableType,
        shareable_id: shareableId,
        share_type: 'email',
        shared_with_email: emailInput.trim(),
        // A video's share is view only (comments have no Studio kind).
        access_level: video ? 'view' : 'comment',
        ...(renderJob ? { render_job_id: renderJob } : {}),
      }),
    })
    if (res.ok) {
      setEmailInput('')
      fetchShares()
    } else {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      toast.error(body?.error || `Couldn't share with ${emailInput.trim()}`)
    }
    setSharingEmail(false)
  }

  async function revokeShare(shareId: string) {
    const res = await fetch(`/api/account/shares/${shareId}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) toast.error("Couldn't remove access")
    fetchShares()
  }

  async function copyLink() {
    if (!linkShare) return
    if (!(await copyTextToClipboard(linkShare.share_url))) {
      toast.error("Couldn't copy the link")
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const emailShares = shares.filter((s) => s.share_type === 'email' && s.is_active)
  // A video with nothing of its current cut to play, in a browser: a new link
  // or a new cut is made in the Mac app (the note below says so).
  const macOnly = video && !videoFresh && !makeVideoRender
  const hasActiveShares = !!linkShare || emailShares.length > 0

  // A video: what its links play. Each share has its own render state; the
  // link's (or else the first person's) is the one shown.
  const renderShare = video ? (shares.find((s) => s.is_active && s.share_type === 'link') ?? emailShares[0] ?? null) : null
  const render = renderShare?.render ?? null
  const waiting = !!render && (render.status === 'preparing' || render.updating)
  useEffect(() => {
    if (!open || !waiting) return
    const timer = setInterval(() => void fetchShares(true), RENDER_POLL_MS)
    return () => clearInterval(timer)
  }, [open, waiting, fetchShares])

  async function updateRender() {
    const targets = shares.filter((s) => s.is_active)
    if (!targets.length) return
    setRenderBusy(true)
    // The current cut made on this Mac once, for every link of the video.
    const renderJob = await videoRenderJob()
    if (renderJob === null) {
      setRenderBusy(false)
      return
    }
    let failed: string | null = null
    for (const s of targets) {
      const res = await fetch(`/api/account/shares/${s.id}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(renderJob ? { job_id: renderJob } : {}),
      }).catch(() => null)
      if (!res?.ok) failed = ((await res?.json().catch(() => null)) as { error?: string } | null)?.error || "Couldn't update the video"
    }
    if (failed) toast.error(failed)
    setRenderBusy(false)
    void fetchShares(true)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {controlled && !trigger ? null : trigger ? (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      ) : (
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DialogTrigger asChild>
                <PreferenceActionButton label="Share"
                  variant="ghost"
                  size="sm"
                  className="relative h-7 w-7 p-0"
                  aria-label="Share"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  {hasActiveShares && (
                    <span className="absolute right-1 top-1 flex h-1.5 w-1.5 rounded-full bg-blue-500" />
                  )}
                </PreferenceActionButton>
              </DialogTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">Share</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base">{TITLE[shareableType]}</DialogTitle>
        </DialogHeader>

        {!linkSharing ? (
          <EntityAccessSection type="company" id={shareableId} standalone />
        ) : loading ? (
          <div className="flex items-center justify-center py-8">
            <ThinkingOrb state="connecting" size={20} theme="auto" />
          </div>
        ) : (
          <div className="space-y-5">
            {/* Public link section */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">Public Link</span>
              </div>

              <div className="flex items-center justify-between">
                <Label htmlFor="link-toggle" className="text-sm text-muted-foreground">
                  Anyone with the link can view
                </Label>
                <Switch
                  id="link-toggle"
                  checked={!!linkShare}
                  onCheckedChange={toggleLinkShare}
                  disabled={togglingLink || (macOnly && !linkShare)}
                />
              </div>

              {linkShare && (
                <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={linkShare.share_url}
                      className="h-8 text-xs"
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                    />
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 w-8 shrink-0 p-0"
                            onClick={copyLink}
                          >
                            {copied ? (
                              <Check className="h-3.5 w-3.5 text-green-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{copied ? 'Copied!' : 'Copy link'}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex-1">
                      <Label className="text-xs text-muted-foreground">Access</Label>
                      <Select
                        value={linkShare.access_level}
                        disabled={video}
                        onValueChange={(v) =>
                          updateLinkShare({ access_level: v as 'view' | 'comment' })
                        }
                      >
                        <SelectTrigger className="h-7 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="view">Can view</SelectItem>
                          {!video && <SelectItem value="comment">Can comment</SelectItem>}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex-1">
                      <Label className="text-xs text-muted-foreground">Expires</Label>
                      <Select
                        value={linkShare.expires_at ? 'custom' : 'never'}
                        onValueChange={(v) => {
                          if (v === 'custom') return
                          if (v === 'never') {
                            updateLinkShare({ expires_at: null })
                          } else {
                            const d = new Date()
                            if (v === '24h') d.setHours(d.getHours() + 24)
                            else if (v === '7d') d.setDate(d.getDate() + 7)
                            else if (v === '30d') d.setDate(d.getDate() + 30)
                            updateLinkShare({ expires_at: d.toISOString() } as Partial<Share>)
                          }
                        }}
                      >
                        <SelectTrigger className="h-7 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="never">Never</SelectItem>
                          {/* The active expiry, so the trigger names it rather than going blank. */}
                          {linkShare.expires_at && (
                            <SelectItem value="custom">
                              {`Until ${new Date(linkShare.expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
                            </SelectItem>
                          )}
                          <SelectItem value="24h">24 hours</SelectItem>
                          <SelectItem value="7d">7 days</SelectItem>
                          <SelectItem value="30d">30 days</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {shareableType === 'capture' && (
                    <div className="space-y-2 pt-1">
                      <Label className="text-xs text-muted-foreground">Visible content</Label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() =>
                            updateLinkShare({ show_ai_summary: !linkShare.show_ai_summary })
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                            linkShare.show_ai_summary
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-muted text-muted-foreground hover:border-foreground/30'
                          }`}
                        >
                          AI Summary
                        </button>
                        <button
                          onClick={() =>
                            updateLinkShare({ show_transcript: !linkShare.show_transcript })
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                            linkShare.show_transcript
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-muted text-muted-foreground hover:border-foreground/30'
                          }`}
                        >
                          Transcript
                        </button>
                        <button
                          onClick={() =>
                            updateLinkShare({ show_decisions: !linkShare.show_decisions })
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                            linkShare.show_decisions
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-muted text-muted-foreground hover:border-foreground/30'
                          }`}
                        >
                          Decisions
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {video && renderShare && (
              <VideoRenderBlock render={render} busy={renderBusy} canMake={!macOnly} onUpdate={() => void updateRender()} />
            )}
            {macOnly && (
              <p className="rounded-md border px-3 py-2 text-xs text-muted-foreground" data-share-video-mac-only="">
                {MADE_IN_MAC_APP}
              </p>
            )}

            <Separator />

            {/* Email share section */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">Share with People</span>
              </div>

              <div className="flex gap-2">
                <Input
                  placeholder="Enter email address..."
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleEmailShare()}
                  className="h-8 text-sm"
                />
                <Button
                  size="sm"
                  className="h-8 shrink-0"
                  onClick={handleEmailShare}
                  disabled={sharingEmail || !emailInput.trim() || macOnly}
                >
                  {sharingEmail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Share'}
                </Button>
              </div>

              {emailShares.length > 0 && (
                <div className="space-y-1">
                  {emailShares.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                    >
                      <div className="flex items-center gap-2 overflow-hidden">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm">{s.shared_with_email}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="secondary" className="text-[10px]">
                          {s.access_level === 'comment' ? 'Can comment' : 'Can view'}
                        </Badge>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => revokeShare(s.id)}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Teammates, teams and channels a private one is shared with (renders nothing otherwise). */}
            {video ? (
              <p className="text-xs text-muted-foreground" data-share-video-team="">
                Everyone in your workspace can already watch this video in the Studio.
              </p>
            ) : (
              <EntityAccessSection type={shareableType} id={shareableId} />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * What a Studio video's link plays (docs/plans/studio-share-link.md §1): the
 * render being made, ready (and whether the video changed since), or failed.
 * "Update to the current cut" makes a new one; the link keeps playing the one
 * it has until the new one is ready.
 */
function VideoRenderBlock({ render, busy, canMake, onUpdate }: { render: ShareRender | null; busy: boolean; canMake: boolean; onUpdate: () => void }) {
  const status = render?.status ?? 'none'
  let text: string
  if (status === 'preparing') text = 'Exporting on the Mac and uploading for the link…'
  else if (status === 'ready' && render?.updating) text = 'Uploading the current cut from the Mac. The link plays the earlier one until then.'
  else if (status === 'ready' && render?.stale) text = 'The link plays an earlier cut of this video.'
  else if (status === 'ready') text = 'The link plays the current cut.'
  else text = render?.failed || "The video couldn't be prepared for the link."
  const canUpdate = canMake && !busy && status !== 'preparing' && !render?.updating && (status !== 'ready' || !!render?.stale)
  return (
    <div className="flex items-center gap-2 rounded-md border px-3 py-2" data-share-video-render={status}>
      {status === 'preparing' || render?.updating ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <Film className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="flex-1 text-xs text-muted-foreground">{text}</span>
      {canUpdate && (
        <Button variant="outline" size="sm" className="h-7 shrink-0 gap-1 text-xs" onClick={onUpdate} data-share-video-update="">
          <RefreshCw className="h-3 w-3" />
          {status === 'ready' ? 'Update to the current cut' : 'Try again'}
        </Button>
      )}
    </div>
  )
}

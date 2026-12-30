'use client'

/**
 * A record's files, one list wherever they are: a project's Files tab (where
 * a capture's files show too, each naming its capture) and a deal's or a
 * table row's. Upload and drop attach to the record; a delete asks first; an
 * image opens full screen, any other file downloads.
 */
import * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, FileText, Loader2, Mic, Paperclip, Plus, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EntityIcon } from '@/components/entities/entity-icon'
import { Skeleton } from '@/components/ui/skeleton'
import type { AttachmentItem } from '@/app/account/(dashboard)/views/capture-utils'
import { ATTACHMENT_ACCEPT_ATTR, isAllowedAttachmentFile } from '@/lib/attachments/constants'
import { AttachmentUploadError, uploadAttachment } from '@/lib/attachments/upload-client'
import { downloadFile } from '@/lib/download'
import { createClient } from '@/lib/supabase/client'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** What the files are attached to. */
export type FilesParent = { projectId: string } | { rowId: string }

async function uploadRecordFiles(
  parent: FilesParent,
  files: File[],
): Promise<{ uploaded: number; errors: string[] }> {
  const errors: string[] = []
  const accepted: File[] = []
  for (const file of files) {
    const check = isAllowedAttachmentFile(file)
    if (check.ok) {
      accepted.push(file)
    } else {
      errors.push(check.reason)
    }
  }

  // Sequential on purpose: display_order is derived from a per-parent count on
  // the server, so concurrent registrations would all land on the same order.
  let uploaded = 0
  for (const file of accepted) {
    try {
      await uploadAttachment({ file, ...parent })
      uploaded++
    } catch (err) {
      const message =
        err instanceof AttachmentUploadError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Upload failed. Please try again.'
      errors.push(`${file.name}: ${message}`)
    }
  }

  return { uploaded, errors }
}

/**
 * Drag-and-drop target that uploads dropped files as the record's attachments.
 * Without a drop handler the browser navigates to the dropped file — in the
 * desktop WebView that replaces the whole app.
 */
export function RecordFileDropZone({
  parent,
  noun,
  onUploaded,
  disabled = false,
  className,
  children,
}: {
  parent: FilesParent
  /** What the files are attached to, in words ("project", "deal"). */
  noun: string
  onUploaded?: (count: number) => void
  /** Takes no files (a drop does nothing, and the browser still doesn't open it). */
  disabled?: boolean
  className?: string
  children: React.ReactNode
}) {
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    const files = Array.from(e.dataTransfer.files)
    if (disabled || files.length === 0) return
    const { uploaded, errors } = await uploadRecordFiles(parent, files)
    if (uploaded > 0) {
      toast.success(`Attached ${uploaded} file${uploaded === 1 ? '' : 's'} to this ${noun}`)
      onUploaded?.(uploaded)
    }
    for (const err of errors) toast.error(err)
  }

  return (
    <div
      className={cn('relative h-full', className)}
      data-file-drop-zone=""
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        dragDepth.current += 1
        if (!disabled) setDragActive(true)
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault()
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragActive(false)
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {children}
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-primary/50 bg-background/80">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Paperclip className="h-4 w-4" />
            Drop files to attach to this {noun}
          </div>
        </div>
      )}
    </div>
  )
}

export function RecordFilesList({
  parent,
  noun,
  onOpenCapture,
  readOnly = false,
  stacked = false,
  onCount,
}: {
  parent: FilesParent
  /** What the files are attached to, in words ("project", "deal"). */
  noun: string
  onOpenCapture?: (captureId: string, title: string, event?: React.MouseEvent) => void
  /** The viewer can't change the record: no upload, no delete. */
  readOnly?: boolean
  /** One section of a longer page (a phone): the page scrolls, not the list, and an empty one is a line. */
  stacked?: boolean
  onCount?: (count: number) => void
}) {
  // A project's files come from its captures too, so each row says where from; a deal's are its own.
  const showSource = 'projectId' in parent
  const query = 'projectId' in parent ? `project_id=${encodeURIComponent(parent.projectId)}` : `data_row_id=${encodeURIComponent(parent.rowId)}`
  const [attachments, setAttachments] = useState<AttachmentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})
  const [captureNames, setCaptureNames] = useState<Record<string, string>>({})
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<AttachmentItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const onCountRef = useRef(onCount)
  onCountRef.current = onCount

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    fetch(`/api/account/attachments?${query}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data) => {
        if (cancelled || !data?.attachments) {
          if (!cancelled) setLoading(false)
          return
        }
        const items = data.attachments as AttachmentItem[]
        if (!cancelled) {
          setAttachments(items)
          onCountRef.current?.(items.length)
        }

        // Generate signed URLs for images
        const imageItems = items.filter((item) => item.file_category === 'image' && item.storage_path)
        if (imageItems.length > 0) {
          const supabase = createClient()
          const results = await Promise.all(
            imageItems.map(async (item) => {
              const { data: urlData } = await supabase.storage
                .from('attachments')
                .createSignedUrl(item.storage_path!, 3600)
              return { id: item.id, url: urlData?.signedUrl || null }
            }),
          )
          if (!cancelled) {
            const urls: Record<string, string> = {}
            for (const r of results) {
              if (r.url) urls[r.id] = r.url
            }
            setSignedUrls(urls)
          }
        }

        // Fetch capture names for files that belong to a capture
        const captureIds = [...new Set(items.map((i) => i.note_id || i.capture_id).filter(Boolean))] as string[]
        if (captureIds.length > 0) {
          const supabase = createClient()
          const { data: captures } = await supabase
            .from('captures')
            .select('id, title')
            .in('id', captureIds)
          if (!cancelled && captures) {
            const names: Record<string, string> = {}
            for (const c of captures) {
              names[c.id] = c.title || 'Untitled capture'
            }
            setCaptureNames(names)
          }
        }

        if (!cancelled) setLoading(false)
      })
      .catch(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [query, refreshKey])

  // Only images for the lightbox
  const imageAttachments = attachments.filter((a) => a.file_category === 'image')

  // Keyboard navigation for lightbox
  useEffect(() => {
    if (lightboxIndex === null) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((i) => i !== null && i > 0 ? i - 1 : i)
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((i) => i !== null && i < imageAttachments.length - 1 ? i + 1 : i)
      } else if (e.key === 'Escape') {
        setLightboxIndex(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [lightboxIndex, imageAttachments.length])

  // Storage sends it as a download: a file a stranger sent through a form never opens in place.
  const handleDownload = useCallback(async (item: AttachmentItem) => {
    if (!item.storage_path) return
    const supabase = createClient()
    const { data } = await supabase.storage
      .from('attachments')
      .createSignedUrl(item.storage_path, 60, { download: item.file_name })
    if (data?.signedUrl) {
      try {
        await downloadFile(data.signedUrl, item.file_name)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Download failed')
      }
    }
  }, [])

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), [])

  const handleUpload = useCallback(async (list: FileList | null) => {
    if (!list || list.length === 0) return
    setUploading(true)
    try {
      const { uploaded, errors } = await uploadRecordFiles(parent, Array.from(list))
      if (uploaded > 0) {
        toast.success(`Attached ${uploaded} file${uploaded === 1 ? '' : 's'} to this ${noun}`)
        refresh()
      }
      for (const err of errors) toast.error(err)
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }, [parent, noun, refresh])

  const performDelete = useCallback(async (item: AttachmentItem) => {
    setDeleting(true)
    try {
      const res = await fetch(`/api/account/attachments/${item.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success('File deleted')
        refresh()
      } else {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        toast.error(body?.error ?? 'Delete failed')
      }
    } finally {
      setDeleting(false)
      setPendingDelete(null)
    }
  }, [refresh])

  const formatFileSize = (bytes: number | null) => {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const uploadButton = readOnly ? null : (
    <button
      onClick={() => fileInputRef.current?.click()}
      disabled={uploading}
      className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted hover:border-foreground/30 transition-colors disabled:opacity-50"
    >
      {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
      Upload
    </button>
  )

  if (loading) {
    return (
      <div className={cn('space-y-2', !stacked && 'p-4')}>
        {Array.from({ length: stacked ? 1 : 4 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    )
  }

  if (attachments.length === 0) {
    return (
      <RecordFileDropZone parent={parent} noun={noun} onUploaded={refresh} disabled={readOnly} className={stacked ? 'h-auto' : undefined}>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => void handleUpload(e.target.files)}
        />
        {stacked ? (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">No files yet</p>
            {uploadButton}
          </div>
        ) : (
          <div className="flex flex-col flex-1 items-center justify-center gap-2 h-full">
            <p className="text-sm text-muted-foreground">No files in this {noun}</p>
            {!readOnly && <p className="text-xs text-muted-foreground/60">Drag &amp; drop files here, or</p>}
            {uploadButton}
          </div>
        )}
      </RecordFileDropZone>
    )
  }

  return (
    <RecordFileDropZone parent={parent} noun={noun} onUploaded={refresh} disabled={readOnly} className={stacked ? 'h-auto' : undefined}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => void handleUpload(e.target.files)}
      />
      <div className={stacked ? undefined : 'h-full overflow-y-auto pt-2'}>
        {/* Toolbar */}
        {uploadButton && <div className={cn('flex items-center justify-end pb-2', !stacked && 'pl-10 pr-3.5')}>{uploadButton}</div>}
        {/* Column headers */}
        <div className={cn('sticky top-0 z-10 flex items-center gap-5 bg-background pl-10 pr-3.5 pb-2 text-[11px] font-medium text-muted-foreground uppercase tracking-wide whitespace-nowrap', stacked && 'hidden')}>
          <span className="flex-1 min-w-0">Name</span>
          {showSource && <span className="w-24 text-center shrink-0">Source</span>}
          <span className="w-16 text-center shrink-0">Size</span>
          <span className="w-20 text-center shrink-0">Date</span>
          <span className="w-14 shrink-0" />
        </div>

        <div>
          {attachments.map((item) => {
            const captureId = item.note_id || item.capture_id
            const captureName = captureId ? captureNames[captureId] : null
            return (
              <div
                key={item.id}
                data-record-file={item.id}
                className={cn('flex items-center text-sm hover:bg-muted/50 transition-colors whitespace-nowrap group', stacked ? 'min-h-11 gap-3' : 'gap-5 pl-10 pr-3.5 py-1.5')}
              >
                {/* Preview + Name */}
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  {item.file_category === 'image' && signedUrls[item.id] ? (
                    <button
                      onClick={() => {
                        const imgIdx = imageAttachments.findIndex((a) => a.id === item.id)
                        if (imgIdx >= 0) setLightboxIndex(imgIdx)
                      }}
                      className="h-8 w-8 rounded object-cover shrink-0 overflow-hidden transition-opacity hover:opacity-80"
                    >
                      <img
                        src={signedUrls[item.id]}
                        alt={item.file_name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded bg-muted shrink-0">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                    </div>
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.file_name}</span>
                </div>

                {/* Source capture */}
                {showSource && (
                  <div className="w-24 text-center shrink-0">
                    {captureId && captureName ? (
                      <button
                        onClick={(e) => onOpenCapture?.(captureId, captureName, e)}
                        className="inline-flex items-center gap-1 max-w-full text-[11px] text-muted-foreground hover:text-foreground transition-colors truncate"
                        title={captureName}
                      >
                        <EntityIcon kind="capture" size="xs" strokeWidth={2} />
                        <span className="min-w-0 flex-1 truncate">{captureName}</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-muted-foreground/40">—</span>
                    )}
                  </div>
                )}

                {/* Size */}
                <div className="w-16 text-center shrink-0">
                  <span className="text-[11px] text-muted-foreground">
                    {formatFileSize(item.file_size_bytes)}
                  </span>
                </div>

                {/* Date */}
                <div className={cn('w-20 text-center shrink-0', stacked && 'hidden')}>
                  <span className="text-[11px] text-muted-foreground">
                    {new Date(item.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </span>
                </div>

                {/* Download / Delete */}
                <div className="w-14 shrink-0 flex justify-center gap-2">
                  <button
                    onClick={() => handleDownload(item)}
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
                    aria-label={`Download ${item.file_name}`}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  {!readOnly && (
                    <button
                      onClick={() => setPendingDelete(item)}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${item.file_name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Fullscreen lightbox for images — portalled to body to escape panel stacking context */}
      {lightboxIndex !== null && imageAttachments[lightboxIndex] && createPortal(
        <RecordFilesLightbox
          images={imageAttachments}
          signedUrls={signedUrls}
          captureNames={captureNames}
          currentIndex={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onOpenCapture={onOpenCapture}
        />,
        document.body,
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title="Delete file"
        description={
          pendingDelete
            ? `This permanently deletes "${pendingDelete.file_name}" — the file, its search index, and its knowledge-graph links.${
                pendingDelete.note_id || pendingDelete.capture_id
                  ? ' It will also disappear from its capture.'
                  : ''
              }`
            : ''
        }
        busy={deleting}
        onConfirm={() => {
          if (pendingDelete) void performDelete(pendingDelete)
        }}
      />
    </RecordFileDropZone>
  )
}

// ── The images, full screen ─────────────────────────────────────

const ZOOM_MIN = 0.25
const ZOOM_MAX = 5
const ZOOM_STEP = 0.25

function RecordFilesLightbox({
  images,
  signedUrls,
  captureNames,
  currentIndex,
  onIndexChange,
  onClose,
  onOpenCapture,
}: {
  images: AttachmentItem[]
  signedUrls: Record<string, string>
  captureNames: Record<string, string>
  currentIndex: number
  onIndexChange: (i: number) => void
  onClose: () => void
  onOpenCapture?: (captureId: string, title: string, event?: React.MouseEvent) => void
}) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const imageContainerRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 })

  const current = images[currentIndex]
  const url = current ? signedUrls[current.id] : null
  const hasPrev = currentIndex > 0
  const hasNext = currentIndex < images.length - 1
  const captureId = current ? (current.note_id || current.capture_id) : null
  const captureName = captureId ? captureNames[captureId] : null
  const isZoomed = zoom !== 1

  // Reset zoom/pan when image changes
  useEffect(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [currentIndex])

  const handleZoomIn = useCallback(() => {
    setZoom((z) => Math.min(z + ZOOM_STEP, ZOOM_MAX))
  }, [])

  const handleZoomOut = useCallback(() => {
    setZoom((z) => {
      const next = Math.max(z - ZOOM_STEP, ZOOM_MIN)
      if (next <= 1) setPan({ x: 0, y: 0 })
      return next
    })
  }, [])

  const handleResetZoom = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  // Mouse wheel zoom
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault()
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
    setZoom((z) => {
      const next = Math.min(Math.max(z + delta, ZOOM_MIN), ZOOM_MAX)
      if (next <= 1) setPan({ x: 0, y: 0 })
      return next
    })
  }, [])

  // Pan via drag when zoomed
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (zoom <= 1) return
    e.preventDefault()
    setDragging(true)
    dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }, [zoom, pan])

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging) return
    setPan({
      x: dragStart.current.panX + (e.clientX - dragStart.current.x),
      y: dragStart.current.panY + (e.clientY - dragStart.current.y),
    })
  }, [dragging])

  const handlePointerUp = useCallback(() => {
    setDragging(false)
  }, [])

  // Double-click to toggle zoom
  const handleDoubleClick = useCallback(() => {
    if (zoom > 1) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
    } else {
      setZoom(2)
    }
  }, [zoom])

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
      onClick={(e) => {
        if (e.target === overlayRef.current) onClose()
      }}
    >
      {/* Top-left: zoom + go to capture */}
      <div className="absolute top-8 left-4 flex items-center gap-2">
        {/* Zoom controls */}
        <div className="h-8 inline-flex items-center gap-0.5 rounded-full bg-white/10 px-1">
          <button
            onClick={handleZoomOut}
            disabled={zoom <= ZOOM_MIN}
            className="h-6 w-6 inline-flex items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleResetZoom}
            className="h-6 min-w-[3rem] inline-flex items-center justify-center rounded-full px-1 text-[11px] font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
            title="Reset zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            onClick={handleZoomIn}
            disabled={zoom >= ZOOM_MAX}
            className="h-6 w-6 inline-flex items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Go to capture */}
        {captureId && captureName && onOpenCapture && (
          <button
            onClick={(e) => {
              onClose()
              onOpenCapture(captureId, captureName, e)
            }}
            className="h-8 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs text-white/70 transition-colors hover:bg-white/20 hover:text-white"
          >
            <Mic className="h-3.5 w-3.5" />
            <span className="max-w-[200px] truncate">Go to capture</span>
          </button>
        )}
      </div>

      {/* Top-center: counter */}
      {images.length > 1 && (
        <div className="absolute top-8 left-1/2 -translate-x-1/2 h-8 inline-flex items-center rounded-full bg-white/10 px-3 text-xs text-white/70">
          {currentIndex + 1} / {images.length}
        </div>
      )}

      {/* Top-right: close */}
      <button
        onClick={onClose}
        className="absolute top-8 right-4 h-8 w-8 inline-flex items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>

      {/* Previous */}
      {hasPrev && (
        <button
          onClick={() => onIndexChange(currentIndex - 1)}
          className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}

      {/* Image with zoom + pan */}
      {url ? (
        <div
          ref={imageContainerRef}
          className="flex items-center justify-center overflow-hidden"
          style={{ width: '70vw', height: '70vh' }}
          onWheel={handleWheel}
        >
          <img
            src={url}
            alt={current?.file_name || ''}
            className={cn(
              'max-h-[70vh] max-w-[70vw] rounded-lg object-contain select-none',
              isZoomed ? 'cursor-grab' : 'cursor-zoom-in',
              dragging && 'cursor-grabbing',
            )}
            style={{
              transform: `scale(${zoom}) translate(${pan.x / zoom}px, ${pan.y / zoom}px)`,
              transition: dragging ? 'none' : 'transform 0.15s ease-out',
            }}
            draggable={false}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onDoubleClick={handleDoubleClick}
          />
        </div>
      ) : (
        <div className="flex h-40 w-40 items-center justify-center rounded-lg bg-white/5">
          <div className="h-8 w-8 animate-pulse rounded bg-white/10" />
        </div>
      )}

      {/* Next */}
      {hasNext && (
        <button
          onClick={() => onIndexChange(currentIndex + 1)}
          className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}
    </div>
  )
}

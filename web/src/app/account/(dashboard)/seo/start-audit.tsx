'use client'

/**
 * Starting a check: the first-run screen's one field, and the dialog that
 * also asks how many pages to read. Both start through useStartAudit: what's
 * wrong with the address is said beside the field, and a start while another
 * check runs opens that one instead.
 */
import * as React from 'react'
import { ScanSearch } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/lib/toast'
import type { SiteAuditView } from '@/lib/seo/audit/view'
import { START_FIELD_CODES, errorCode, errorMessage, runningAuditOf, startAudit, type AuditLimits } from './api'
import { B } from './fix-parts'
import { PAGE_PRESETS } from './ui-helpers'

/** Start, or open the one already running. `onOpen` gets either. */
export function useStartAudit(onOpen: (audit: SiteAuditView) => void) {
  const [busy, setBusy] = React.useState(false)
  const [fieldError, setFieldError] = React.useState<string | null>(null)
  const start = React.useCallback(
    async (url: string, maxPages?: number): Promise<boolean> => {
      setBusy(true)
      setFieldError(null)
      try {
        onOpen(await startAudit({ url: url.trim() || null, maxPages }))
        return true
      } catch (err) {
        const running = runningAuditOf(err)
        if (running) {
          toast(`I’m already reading ${running.host}. One at a time.`)
          onOpen(running)
          return true
        }
        if (START_FIELD_CODES.has(errorCode(err) ?? '')) setFieldError(errorMessage(err))
        else toast.error(errorMessage(err, 'I couldn’t start that. Try again in a moment.'))
        return false
      } finally {
        setBusy(false)
      }
    },
    [onOpen],
  )
  return { start, busy, fieldError, clear: React.useCallback(() => setFieldError(null), []) }
}

function Address({ id, value, onChange, error, autoFocus }: { id: string; value: string; onChange: (next: string) => void; error: string | null; autoFocus?: boolean }) {
  return (
    <input
      id={id}
      className="sa-in-field"
      data-seo-start-url=""
      autoFocus={autoFocus}
      value={value}
      placeholder="www.yourbusiness.com"
      aria-label="Website address"
      inputMode="url"
      autoComplete="url"
      spellCheck={false}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

const FieldError = ({ id, error }: { id: string; error: string | null }) =>
  error ? (
    <p id={`${id}-error`} role="alert" data-seo-start-error="" className="sa-hint mt-2" style={{ color: 'var(--pf-amber)' }}>
      {error}
    </p>
  ) : null

export function InlineStartForm({ defaultUrl, limits, onOpen }: { defaultUrl: string | null; limits: AuditLimits; onOpen: (audit: SiteAuditView) => void }) {
  const [url, setUrl] = React.useState(defaultUrl ?? '')
  const { start, busy, fieldError, clear } = useStartAudit(onOpen)
  return (
    <>
      <form
        className="sa-do"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && url.trim()) void start(url, limits.default_pages)
        }}
      >
        <Address id="seo-start-url-inline" value={url} error={fieldError} onChange={(next) => (setUrl(next), clear())} />
        <button type="submit" className="sa-main" data-seo-start="" disabled={busy || !url.trim()}>
          <ScanSearch aria-hidden />
          Check my website
        </button>
      </form>
      <FieldError id="seo-start-url-inline" error={fieldError} />
      <p className="sa-hint mt-3">Free, and it takes a few minutes. Checking only reads your website.</p>
    </>
  )
}

/** The presets this workspace's bounds allow, the default among them. */
export function pagePresets(limits: AuditLimits): number[] {
  const within = PAGE_PRESETS.filter((n) => n >= limits.min_pages && n <= limits.max_pages)
  return within.includes(limits.default_pages) ? within : [...within, limits.default_pages].sort((a, b) => a - b)
}

/** "Check a website": the address and how many pages to read. */
export function StartAuditDialog({ open, defaultUrl, limits, onClose, onOpen }: { open: boolean; defaultUrl: string | null; limits: AuditLimits; onClose: () => void; onOpen: (audit: SiteAuditView) => void }) {
  const [url, setUrl] = React.useState(defaultUrl ?? '')
  const [pages, setPages] = React.useState(limits.default_pages)
  const { start, busy, fieldError, clear } = useStartAudit(onOpen)
  // Each opening starts from the defaults it was given.
  React.useEffect(() => {
    if (!open) return
    setUrl(defaultUrl ?? '')
    setPages(limits.default_pages)
    clear()
  }, [open, defaultUrl, limits.default_pages, clear])
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent data-seo-start-dialog="" className="sa-skin w-[min(29rem,calc(100vw-2rem))] gap-0 rounded-3xl border-0 p-6 sm:rounded-3xl">
        <DialogTitle className="pr-6 text-base font-semibold">Check a website</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed">I read it the way a search engine does. It’s free and changes nothing.</DialogDescription>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (!busy && url.trim() && (await start(url, pages))) onClose()
          }}
        >
          <label htmlFor="seo-start-url-dialog" className="sa-hint mb-1.5 mt-4 block">
            Website address
          </label>
          <div className="flex">
            <Address id="seo-start-url-dialog" autoFocus value={url} error={fieldError} onChange={(next) => (setUrl(next), clear())} />
          </div>
          <FieldError id="seo-start-url-dialog" error={fieldError} />
          <p id="seo-start-pages" className="sa-hint mb-1.5 mt-4">
            Pages to read
          </p>
          <div role="radiogroup" aria-labelledby="seo-start-pages" className="sa-picks">
            {pagePresets(limits).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={pages === n} data-seo-pages={n} onClick={() => setPages(n)} className="sa-pick">
                {n.toLocaleString()}
              </button>
            ))}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <B look="quiet" onClick={onClose} disabled={busy}>
              Cancel
            </B>
            <button type="submit" className="sa-b is-main" data-seo-start="" disabled={busy || !url.trim()}>
              Check it
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

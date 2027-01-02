'use client'

/**
 * SEO's Site audit page: the workspace's checks, and one check opened as a
 * card place (./audit-detail.tsx). Drawn by the page card
 * (components/chat-cards/pages/seo-audit-card.tsx), which keeps where the
 * person is: moves inside the page are card places, never the router.
 *
 *   First run  nothing checked yet: what this is for, and the address.
 *   Your checks  a row per check, newest first: the site, its pages and when,
 *                and what there was to fix, or how it ended.
 */
import * as React from 'react'
import { Plus, TriangleAlert } from 'lucide-react'
import { PageTitle } from '@/components/views/page-title'
import { isLiveAudit, type SiteAuditView } from '@/lib/seo/audit/view'
import { cn } from '@/lib/utils'
import { ViewHeader } from '../views/view-header'
import { fetchAudits, type AuditListPayload } from './api'
import { AuditDetail } from './audit-detail'
import { Good, Head } from './fix-parts'
import { dayWords } from './fix-words'
import { CenteredError, CenteredLoader } from './load-states'
import { SeoHeaderAction, useInCard } from './shared/header-controls'
import { InlineStartForm, StartAuditDialog } from './start-audit'
import { useAuditPoll } from './use-audit-poll'
import { count } from './ui-helpers'

export interface SiteAuditViewProps {
  /** The audit open (the card's place), or null for the list of checks. */
  auditId: string | null
  /** Its site, while the audit itself loads. */
  auditLabel?: string
  /** The audit's tab (PAGE_KINDS.seo_audit.tabs). */
  tab?: string
  onOpenAudit: (audit: Pick<SiteAuditView, 'id' | 'host'>) => void
  onCloseAudit: () => void
  onTab: (tab: string) => void
  /** The card header's count: the checks there are, on their list. */
  onCount?: (count: number | null) => void
}

export function SiteAuditPage(props: SiteAuditViewProps) {
  // "Check another address" leaves a check and opens the dialog on the list.
  const [asking, setAsking] = React.useState(false)
  if (props.auditId) {
    return (
      <AuditDetail
        key={props.auditId}
        auditId={props.auditId}
        label={props.auditLabel}
        tab={props.tab}
        onTab={props.onTab}
        onBack={props.onCloseAudit}
        onOpenAudit={props.onOpenAudit}
        onNew={() => {
          setAsking(true)
          props.onCloseAudit()
        }}
        onCount={props.onCount}
      />
    )
  }
  return <Checks onOpenAudit={props.onOpenAudit} onCount={props.onCount} asking={asking} setAsking={setAsking} />
}

function Checks({ onOpenAudit, onCount, asking, setAsking }: Pick<SiteAuditViewProps, 'onOpenAudit' | 'onCount'> & { asking: boolean; setAsking: (open: boolean) => void }) {
  const inCard = useInCard()
  const [payload, setPayload] = React.useState<AuditListPayload | null>(null)
  const [failed, setFailed] = React.useState(false)
  const asked = React.useRef(0)

  const load = React.useCallback(async () => {
    const ask = ++asked.current
    setFailed(false)
    try {
      const next = await fetchAudits()
      if (ask === asked.current) setPayload(next)
    } catch {
      if (ask === asked.current) setFailed(true)
    }
  }, [])
  React.useEffect(() => {
    void load()
  }, [load])

  const audits = React.useMemo(() => payload?.audits ?? [], [payload])
  React.useEffect(() => {
    onCount?.(payload ? audits.length : null)
  }, [onCount, payload, audits.length])

  const live = audits.find((a) => isLiveAudit(a.status)) ?? null
  useAuditPoll(live?.id ?? null, !!live, ({ audit }) => {
    setPayload((p) => (p ? { ...p, audits: p.audits.map((a) => (a.id === audit.id ? audit : a)) } : p))
    if (!isLiveAudit(audit.status)) void load()
  })

  const opened = React.useCallback(
    (audit: SiteAuditView) => {
      setAsking(false)
      onOpenAudit(audit)
    },
    [onOpenAudit, setAsking],
  )
  const close = React.useCallback(() => setAsking(false), [setAsking])

  const empty = !!payload && !audits.length
  return (
    <div data-seo-index="" className={cn('flex h-full min-h-0 flex-col', inCard && 'pt-2')}>
      <ViewHeader
        title={<PageTitle label="Site audit" as="h1" />}
        actions={
          payload && !empty ? (
            <SeoHeaderAction data-seo-new-audit="" disabled={!!live} title={live ? `I’m reading ${live.host}. One at a time.` : 'Check a website'} onClick={() => setAsking(true)}>
              <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
              New check
            </SeoHeaderAction>
          ) : null
        }
      />
      <div className="min-h-0 flex-1">
        {!payload ? (
          failed ? <CenteredError text="I couldn’t load your checks." onRetry={() => void load()} /> : <CenteredLoader />
        ) : (
          <div className="sa sa-skin">
            {empty ? (
              <div className="sa-col" data-seo-first-run="" style={{ paddingTop: 'min(18vh, 140px)' }}>
                <Head title="See what keeps people from finding you" sub="I read your website, tell you what to fix, and do what I can once you say yes." />
                <InlineStartForm defaultUrl={payload.default_url} limits={payload.limits} onOpen={opened} />
              </div>
            ) : (
              <div className="sa-col">
                <h1 className="sa-h">Your checks</h1>
                <ul className="sa-rows mt-4">
                  {audits.map((a) => (
                    <Check key={a.id} audit={a} onOpen={() => onOpenAudit(a)} />
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
      {payload && <StartAuditDialog open={asking} defaultUrl={payload.default_url} limits={payload.limits} onClose={close} onOpen={opened} />}
    </div>
  )
}

function Check({ audit, onOpen }: { audit: SiteAuditView; onOpen: () => void }) {
  const line = [audit.pages_crawled > 0 ? count(audit.pages_crawled, 'page') : null, dayWords(audit.completed_at ?? audit.created_at)].filter(Boolean).join(', ')
  return (
    <li className="sa-row" data-seo-audit-row={audit.id}>
      <button type="button" className="sa-open" onClick={onOpen}>
        <span className="sa-t">{audit.host}</span>
        <span className="sa-w">{line}</span>
      </button>
      <CheckEnd audit={audit} />
    </li>
  )
}

/** What there was to fix, or how it ended. A check from before the fix list counts its findings. */
function CheckEnd({ audit }: { audit: SiteAuditView }) {
  if (isLiveAudit(audit.status)) return <span className="sa-n is-end">Reading it now</span>
  if (audit.status === 'canceled') return <span className="sa-n is-end">You stopped it</span>
  if (audit.status === 'failed')
    return (
      <span className="sa-no">
        <TriangleAlert aria-hidden />
        Couldn’t be read
      </span>
    )
  const findings = audit.counts.critical + audit.counts.warning
  if (audit.to_fix === 0 || (audit.to_fix == null && !findings)) return <Good>Nothing to fix</Good>
  return <span className="sa-n is-end">{audit.to_fix != null ? `${audit.to_fix} to fix` : count(findings, 'finding')}</span>
}

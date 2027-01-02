'use client'

/**
 * One check, opened: reading the site (its steps), then the fix list with its
 * three other tabs, and the place a batch of fixes is worked on (the card's
 * `change` tab, so the header's Back walks out of it). The master design file,
 * "Site audit: the fix list", is the look; fix-words.ts has the sentences.
 */
import * as React from 'react'
import { ChevronRight, Copy, EyeOff, History, Info, RefreshCw, Trash2, Wrench } from 'lucide-react'
import { PageTitle } from '@/components/views/page-title'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { copyTextToClipboard } from '@/lib/clipboard'
import { isLiveAudit, type SiteAuditDetail, type SiteAuditView } from '@/lib/seo/audit/view'
import type { FixListView, FixWork } from '@/lib/seo/fixes/types'
import { openCard } from '@/lib/chat-cards/open-card'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { ViewHeader } from '../views/view-header'
import { SeoRequestError, cancelAudit, deleteAudit, errorMessage, fetchAuditDetail } from './api'
import { AuditPages } from './audit-pages'
import { FixRows, ListNotes, UndoAsk, mayFix, type MineLook } from './fix-list'
import { Ask, B, Head, MainButton, Note, Step, Tabs, type TabItem } from './fix-parts'
import { LetIn, ReadersTab, readersHeadline } from './fix-readers'
import { QuestionsTab, openQuestions, questionsHeadline, type Drafts } from './fix-questions'
import { WorkPlace, workName } from './fix-work'
import { agentRows, atTime, bigRows, dayWords, freshBatch, headline, isLate, isShown, listNote, onDay, pagesWords } from './fix-words'
import { CenteredError, CenteredLoader } from './load-states'
import { SeoHeaderAction, SeoHeaderMore, useInCard } from './shared/header-controls'
import { useStartAudit } from './start-audit'
import { useAuditPoll } from './use-audit-poll'
import { useFixList } from './use-fix-list'
import { count } from './ui-helpers'

export const WORK_TAB = 'change'

/** The Website page: where a website is connected, and its open change stands. */
const openWebsite = () => void openCard({ kind: 'website', title: 'Website' }, { from: 'seo' })

export function AuditDetail({
  auditId,
  label,
  tab,
  onTab,
  onBack,
  onOpenAudit,
  onNew,
  onCount,
}: {
  auditId: string
  label?: string
  tab?: string
  onTab: (tab: string) => void
  onBack: () => void
  onOpenAudit: (audit: Pick<SiteAuditView, 'id' | 'host'>) => void
  /** Check another address. */
  onNew: () => void
  onCount?: (count: number | null) => void
}) {
  const inCard = useInCard()
  const [detail, setDetail] = React.useState<SiteAuditDetail | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [stopping, setStopping] = React.useState(false)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [asking, setAsking] = React.useState<'delete' | 'ignored' | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  const [undoing, setUndoing] = React.useState<FixWork | null>(null)
  const [openRow, setOpenRow] = React.useState<string | null>(null)
  const [mine, setMine] = React.useState<MineLook | null>(null)
  const [drafts, setDrafts] = React.useState<Drafts>({})
  const asked = React.useRef(0)

  React.useEffect(() => {
    onCount?.(null)
  }, [onCount])

  const load = React.useCallback(async () => {
    const ask = ++asked.current
    setError(null)
    try {
      const next = await fetchAuditDetail(auditId)
      if (ask === asked.current) setDetail(next)
    } catch (err) {
      if (ask === asked.current) setError(err instanceof SeoRequestError && err.apiError.status === 404 ? 'This check is no longer here.' : 'I couldn’t load this check.')
    }
  }, [auditId])
  React.useEffect(() => {
    void load()
  }, [load])

  const audit = detail?.audit ?? null
  const live = !!audit && isLiveAudit(audit.status)
  useAuditPoll(auditId, live, setDetail)
  const ready = !!audit && !live && !(audit.status === 'failed' && !audit.pages_crawled)
  const fix = useFixList(auditId, ready)
  const { list } = fix
  const again = useStartAudit(onOpenAudit)

  const toWork = React.useCallback(() => onTab(WORK_TAB), [onTab])
  const toList = React.useCallback(() => onTab('fixes'), [onTab])
  const showRow = React.useCallback(
    (kind: string) => {
      setOpenRow(kind)
      onTab('fixes')
    },
    [onTab],
  )
  const working = tab === WORK_TAB && !!list?.work && list.work.phase !== 'done'
  // The batch ended while its place was open: the list has its news.
  const over = tab === WORK_TAB && !!list && !list.work
  React.useEffect(() => {
    if (over) onTab('fixes')
  }, [over, onTab])

  const stop = async () => {
    setStopping(true)
    try {
      await cancelAudit(auditId)
      await load()
    } catch (err) {
      toast.error(errorMessage(err, 'I couldn’t stop it. Try again in a moment.'))
    } finally {
      setStopping(false)
    }
  }
  const remove = async () => {
    setDeleting(true)
    try {
      await deleteAudit(auditId)
      setAsking(null)
      onBack()
    } catch (err) {
      toast.error(errorMessage(err, 'I couldn’t delete it. Try again in a moment.'))
    } finally {
      setDeleting(false)
    }
  }
  const undo = async (batch: FixWork) => {
    const out = await fix.fix({ action: 'undo', change_id: batch.changeId })
    setUndoing(null)
    if (out.ok) toWork()
  }

  const host = audit?.host ?? label ?? 'Site audit'
  const checkAgain = () => audit && void again.start(audit.start_url, audit.max_pages)
  const item = 'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-foreground/[0.06] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground'
  const choose = (run: () => void) => () => {
    setMenuOpen(false)
    run()
  }
  const header = (
    <ViewHeader
      className="gap-3"
      title={
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <PageTitle label="Site audit" onClick={onBack} />
          <span className="min-w-0 truncate text-sm font-semibold">{host}</span>
        </div>
      }
      place={{
        label: working && list?.work ? (
          <>
            <button type="button" className="min-w-0 truncate text-muted-foreground hover:text-foreground" title={`Back to ${host}`} onClick={toList}>
              {host}
            </button>
            <ChevronRight aria-hidden className="size-3.5 flex-none text-muted-foreground/70" />
            <span className="min-w-0 truncate font-medium">{workName(list.work)}</span>
          </>
        ) : (
          <span className="min-w-0 truncate font-medium" title={host}>
            {host}
          </span>
        ),
        onBack,
        backLabel: 'Back to your checks',
      }}
      actions={
        audit ? (
          <>
            {!live && !working && (
              <SeoHeaderAction data-seo-run-again="" disabled={again.busy} title={`Read ${host} again, up to ${count(audit.max_pages, 'page')}`} onClick={checkAgain}>
                <RefreshCw aria-hidden className="size-3.5" strokeWidth={1.75} />
                Check again
              </SeoHeaderAction>
            )}
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <SeoHeaderMore data-seo-audit-menu="" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 rounded-2xl p-1.5">
                <button type="button" className={item} onClick={choose(onBack)}>
                  <History aria-hidden />
                  Your checks
                </button>
                {list && (
                  <>
                    <button type="button" className={item} data-seo-ignored="" onClick={choose(() => setAsking('ignored'))}>
                      <EyeOff aria-hidden />
                      Things you ignored
                    </button>
                    <button type="button" className={item} onClick={choose(() => void copyTextToClipboard(listNote(list, audit)).then((ok) => (ok ? toast('Copied the list.') : toast.error('I couldn’t copy that.'))))}>
                      <Copy aria-hidden />
                      Copy the list for someone else
                    </button>
                  </>
                )}
                <div className="my-1 border-t" />
                <button type="button" className={cn(item, 'text-destructive [&_svg]:text-destructive disabled:opacity-50')} data-seo-delete="" disabled={live} title={live ? 'Stop it first' : undefined} onClick={choose(() => setAsking('delete'))}>
                  <Trash2 aria-hidden />
                  Delete this check
                </button>
              </PopoverContent>
            </Popover>
          </>
        ) : null
      }
    />
  )

  const frame = (body: React.ReactNode) => (
    <div data-seo-detail={audit?.id} data-seo-status={audit?.status} className={cn('flex h-full min-h-0 flex-col', inCard && 'pt-2')}>
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  )
  const column = (body: React.ReactNode) =>
    frame(
      <div className="sa sa-skin">
        <div className="sa-col">{body}</div>
      </div>,
    )

  if (!detail || !audit) return frame(error ? <CenteredError text={error} onRetry={() => void load()} /> : <CenteredLoader />)
  if (live) return column(<Checking audit={audit} stopping={stopping} onStop={() => void stop()} />)
  const dialogs = (
    <>
      <Ask open={asking === 'delete'} stop busy={deleting} title="Delete this check?" no="Cancel" yes="Delete" onClose={() => setAsking(null)} onYes={() => void remove()}>
        This deletes what I found {onDay(audit.completed_at ?? audit.created_at)} for {audit.host}. Fixes that are online stay online.
      </Ask>
      {list && <Ignored open={asking === 'ignored'} list={list} held={fix.pressing !== null} onClose={() => setAsking(null)} onBack={(key) => void fix.fix({ action: 'unignore', keys: [key] })} />}
      <UndoAsk batch={undoing} busy={fix.pressing !== null} onClose={() => setUndoing(null)} onYes={(b) => void undo(b)} />
    </>
  )
  if (!ready)
    return column(
      <>
        <Head title={`I couldn’t read ${audit.host}`} sub={audit.error ?? `It didn’t answer ${onDay(audit.completed_at ?? audit.created_at)}.`} />
        <Note
          icon={<Info aria-hidden />}
          title="What to do"
          data-seo-failed=""
          acts={
            <>
              <B look="main" disabled={again.busy} onClick={checkAgain}>
                <RefreshCw aria-hidden />
                Try again
              </B>
              <B onClick={onNew}>Check another address</B>
            </>
          }
        >
          Open the address yourself. If it opens for you, try again. If it doesn’t, your host can tell you why.
        </Note>
        {dialogs}
      </>,
    )
  if (!list) return frame(fix.failed ? <CenteredError text="I couldn’t load the list." onRetry={() => void fix.load()} /> : <CenteredLoader />)
  if (working && list.work)
    return column(
      <>
        <WorkPlace work={list.work} place={list.place} host={list.host} fix={fix} onList={toList} onSteps={showRow} />
        {dialogs}
      </>,
    )

  const tabs: TabItem[] = [
    { value: 'fixes', label: 'Fix list', count: bigRows(list.rows).length },
    { value: 'readers', label: 'Who can read it' },
    ...(list.questions ? [{ value: 'questions', label: 'Questions', count: openQuestions(list).length }] : []),
    { value: 'pages', label: 'Pages', count: audit.pages_crawled },
  ]
  const at = tabs.some((t) => t.value === tab) ? tab! : 'fixes'
  const props = { audit, list, fix, openRow, onOpenRow: setOpenRow, onWork: toWork, onTab, mine, onMine: setMine, undo: setUndoing, onConnect: openWebsite, onOtherChange: openWebsite }
  const worked = mine && !mine.left && mine.fixed ? mine : null
  const head =
    at === 'readers'
      ? readersHeadline(list)
      : at === 'questions'
        ? questionsHeadline(list, drafts)
        : at === 'pages'
          ? { title: `I read ${count(audit.pages_crawled, 'page')}`, sub: `${dayWords(audit.completed_at ?? audit.created_at).replace(/^./, (c) => c.toUpperCase())}.${pagesWords(list.pages)}` }
          : worked
            ? { title: `That worked. ${bigRows(list.rows).length ? `${count(bigRows(list.rows).length, 'thing')} left to fix` : 'Nothing else to fix'}`, sub: `I looked at ${worked.fixed > 1 ? count(worked.fixed, 'page') : worked.kind.startsWith('readers') ? 'your website' : worked.page} again ${atTime(worked.at)}.` }
            : headline(list, audit)
  return column(
    <>
      <Head title={head.title} sub={head.sub} />
      {at === 'fixes' && (
        <>
          {audit.status === 'canceled' ? (
            <div className="sa-do">
              <MainButton disabled={again.busy} onClick={checkAgain}>
                <RefreshCw aria-hidden />
                Check all of it
              </MainButton>
              <p className="sa-hint">Free, and it only reads your website.</p>
            </div>
          ) : (
            <FixAll list={list} held={fix.pressing !== null} onStart={async (kinds) => { if ((await fix.fix({ action: 'start', kinds })).ok) toWork() }} />
          )}
          {!list.rows.length && !list.fixed.length && audit.status === 'completed' && (
            <div className="sa-do">
              <B disabled={again.busy} onClick={checkAgain}>
                <RefreshCw aria-hidden />
                Check again
              </B>
            </div>
          )}
          <ListNotes {...props} />
          {list.cut && audit.status === 'completed' && <p className="sa-hint mt-4">{list.cut}</p>}
        </>
      )}
      {at === 'readers' && <LetIn list={list} fix={fix} onWork={toWork} />}
      <Tabs items={tabs} value={at} onChange={onTab} />
      <div role="tabpanel" id="sa-panel" aria-labelledby={`sa-tab-${at}`}>
        {at === 'fixes' && <FixRows {...props} />}
        {at === 'readers' && <ReadersTab list={list} fix={fix} onWork={toWork} onRow={showRow} />}
        {at === 'questions' && <QuestionsTab list={list} fix={fix} drafts={drafts} setDrafts={setDrafts} onWork={toWork} undo={setUndoing} />}
        {at === 'pages' && <AuditPages auditId={audit.id} />}
      </div>
      {dialogs}
    </>,
  )
}

/** "Fix these 4": every row the agent can do, as one change. */
function FixAll({ list, held, onStart }: { list: FixListView; held: boolean; onStart: (kinds: string[]) => void }) {
  const rows = agentRows(list.rows)
  if (!mayFix(list) || !rows.length || list.work || list.busy) return null
  const after = !!freshBatch(list)?.items.some((i) => isShown(i) || isLate(i))
  return (
    <div className="sa-do">
      <MainButton data-seo-fix-all="" disabled={held} onClick={() => onStart(rows.map((r) => r.kind))}>
        <Wrench aria-hidden />
        {rows.length === 1 ? (after ? 'Fix the other one' : 'Fix it') : `Fix ${after ? 'the other' : 'these'} ${rows.length}`}
      </MainButton>
      <p className="sa-hint">You’ll see every change first. Nothing goes online until you say yes.</p>
    </div>
  )
}

const PHASES = ['discovery', 'crawl', 'readers', 'questions', 'analysis', 'done']

function Checking({ audit, stopping, onStop }: { audit: SiteAuditView; stopping: boolean; onStop: () => void }) {
  const at = PHASES.indexOf(audit.phase)
  const state = (from: number, to: number) => (at > to ? 'done' : at >= from ? 'now' : 'next') as 'done' | 'now' | 'next'
  const read = audit.pages_crawled
  return (
    <>
      <Head working title={`Reading ${audit.host}`} sub="It takes a few minutes. You can leave this page." />
      <ol className="sa-steps" data-seo-checking={audit.phase}>
        <Step state={state(0, 1)} side={read ? (at <= 1 && audit.pages_queued > read ? `${read.toLocaleString()} of about ${audit.pages_queued.toLocaleString()}` : count(read, 'page')) : null}>
          Read the pages
        </Step>
        <Step state={state(2, 2)}>See who can read the site</Step>
        <Step state={state(3, 5)}>Look for questions it doesn’t answer</Step>
      </ol>
      <div className="sa-do">
        <B data-seo-stop="" disabled={stopping} onClick={onStop}>
          Stop
        </B>
      </div>
    </>
  )
}

function Ignored({ open, list, held, onClose, onBack }: { open: boolean; list: FixListView; held: boolean; onClose: () => void; onBack: (key: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sa-skin max-h-[80vh] w-[min(34rem,calc(100vw-2rem))] max-w-none gap-0 overflow-y-auto rounded-3xl border-0 p-6 sm:rounded-3xl">
        <DialogTitle className="pr-6 text-base font-semibold">Things you ignored</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed">{list.ignored.length ? 'I leave these off the list, in every check of this website.' : 'Nothing yet. What you ignore is kept here, so you can bring it back.'}</DialogDescription>
        {list.ignored.length > 0 && (
          <div className="sa-rows mt-4">
            {list.ignored.map((i) => (
              <div key={i.key} className="sa-row">
                <span className="sa-open">
                  <span className="sa-t">{i.title}</span>
                  <span className="sa-w">{i.url}</span>
                </span>
                <B disabled={held} onClick={() => onBack(i.key)}>
                  Bring it back
                </B>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

'use client'

/** An audit's first tab: what to fix, who can, and what was fixed (the master design file: SeoFixList and the frames after it). */
import * as React from 'react'
import { ChevronDown, Clock, Plug, RefreshCw, TriangleAlert, Undo2, Wrench } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import type { SiteAuditView } from '@/lib/seo/audit/view'
import type { FixItem, FixListView, FixRow, FixWork } from '@/lib/seo/fixes/types'
import { Ask, B, CopyButton, Good, Note } from './fix-parts'
import { agentRows, atTime, batchName, batchNoun, bigRows, dayWords, freshBatch, isLate, isOff, isShown, needYou, onDay, rowNote, stillThere } from './fix-words'
import type { FixListHandle } from './use-fix-list'
import { count } from './ui-helpers'

/** What a look at something the person fixed themselves found. */
export interface MineLook {
  kind: string
  title: string
  page: string
  at: string
  fixed: number
  left: number
}

export interface FixListProps {
  audit: SiteAuditView
  list: FixListView
  fix: FixListHandle
  openRow: string | null
  onOpenRow: (kind: string | null) => void
  onWork: () => void
  onTab: (tab: string) => void
  onConnect: () => void
  onOtherChange: () => void
  mine: MineLook | null
  onMine: (look: MineLook | null) => void
}

export const mayFix = (list: FixListView) => list.mode === 'github' && list.canChange

/** What stands between the heading and the tabs: the one thing that matters now. */
export function ListNotes(props: FixListProps & { undo: (batch: FixWork) => void }) {
  const { list, fix, onWork, onConnect, onOtherChange, onOpenRow, mine, onMine, undo } = props
  const held = fix.pressing !== null
  const fresh = freshBatch(list)
  const work = list.work
  const orb = <span className="-my-0.5 shrink-0"><AgentOrb state={work?.phase === 'review' || work?.phase === 'failed' ? 'needs' : 'working'} size={24} /></span>
  const look = async (kind: string) => {
    const row = list.rows.find((r) => r.kind === kind)
    const out = await fix.fix({ action: 'look_mine', kind })
    if (out.ok && row) onMine({ kind, title: row.title, page: row.places[0]?.page ?? '', at: new Date().toISOString(), fixed: Number(out.data.fixed) || 0, left: Number(out.data.left) || 0 })
  }
  if (work) {
    const ready = work.items.filter((i) => i.state === 'ready')
    const { n, noun } = batchNoun(work.phase === 'review' ? ready : work.items)
    const words = {
      preparing: [`Getting ${n} ${noun} ready`, 'Nothing on your website changes while I work.'],
      review: [`${n} ${noun} ${n === 1 ? 'is' : 'are'} ready and waiting for your yes`, `${n === 1 ? 'It’s' : 'They’re'} not online.${work.expiresAt ? ` I’ll keep ${n === 1 ? 'it' : 'them'} until ${dayWords(work.expiresAt)}.` : ''}`],
      going: [work.undo === 'undo' ? `Taking ${n} ${noun} off` : `Putting ${n} ${noun} online`, 'It usually takes a few minutes.'],
      checking: ['Reading your live pages again', 'The change is online. I’m looking whether it worked.'],
      failed: [work.undo ? 'I couldn’t undo that' : `I couldn’t put ${n === 1 ? `the ${noun}` : `the ${n} ${noun}`} online`, 'Your website is the way it was before.'],
      done: ['', ''],
    }[work.phase]
    return (
      <Note
        icon={orb}
        title={words[0]}
        data-seo-fix-work={work.phase}
        acts={
          <>
            <B look="main" onClick={onWork}>
              {work.phase === 'review' ? (n === 1 ? 'Look at it' : 'Look at them') : work.phase === 'failed' ? 'What happened' : 'See how it’s going'}
            </B>
            {work.phase === 'review' && (
              <B look="quiet" disabled={held} onClick={() => void fix.fix({ action: 'dont_use', change_id: work.changeId })}>
                {n === 1 ? 'Don’t use it' : 'Don’t use them'}
              </B>
            )}
          </>
        }
      >
        {words[1]}
      </Note>
    )
  }
  if (list.busy) {
    const waiting = list.busy.state === 'awaiting_yes'
    return (
      <Note icon={orb} title={waiting ? 'Another change is waiting for your yes' : 'Another change is on its way'} data-seo-fix-busy="" acts={<B look="main" onClick={onOtherChange}>Look at it</B>}>
        {waiting ? 'Your website takes one change at a time. Say yes or no to that one, and I can start on these.' : 'Your website takes one change at a time. I can start on these when it’s online.'}
      </Note>
    )
  }
  if (mine && mine.left > 0) {
    return (
      <Note
        warn
        icon={<Clock aria-hidden />}
        title={stillThere(list.rows.find((r) => r.kind === mine.kind)?.title ?? mine.title)}
        data-seo-fix-still=""
        acts={
          <>
            <B look="main" disabled={held} onClick={() => void look(mine.kind)}>
              <RefreshCw aria-hidden />
              Look again
            </B>
            <B onClick={() => onOpenRow(mine.kind)}>See the steps</B>
          </>
        }
      >
        {mine.fixed ? `I looked again ${atTime(mine.at)}. ${mine.fixed} of ${mine.fixed + mine.left} ${mine.fixed === 1 ? 'is' : 'are'} fixed.` : `I looked again ${atTime(mine.at)}, and it’s the same.`} If you just saved it, your website may still be showing the old page.
      </Note>
    )
  }
  const late = fresh?.items.filter(isLate) ?? []
  if (fresh && late.length) {
    const again = late.map((i) => i.lookAgainAt).find(Boolean)
    return (
      <Note
        warn
        icon={<Clock aria-hidden />}
        title={late.length === 1 ? `Not showing yet: ${late[0].done.charAt(0).toLowerCase()}${late[0].done.slice(1)}` : `${late.length} fixes aren’t showing yet`}
        data-seo-fix-late=""
        acts={
          <>
            <B look="main" disabled={held} onClick={() => void fix.fix({ action: 'look', change_id: fresh.changeId })}>
              Look now
            </B>
            {fresh.canUndo && (
              <B look="quiet" disabled={held} onClick={() => undo(fresh)}>
                <Undo2 aria-hidden />
                {undoWords(fresh)}
              </B>
            )}
          </>
        }
      >
        {late.length === 1 ? 'The fix is' : 'They are'} on your website, but the live page hasn’t changed. Websites often keep an old copy for a while.{again ? ` I’ll look again ${onDay(again)}.` : ''}
      </Note>
    )
  }
  if (fresh && fresh.items.length && fresh.items.every(isOff)) {
    return (
      <Note
        icon={<Undo2 aria-hidden />}
        title={`I took ${fresh.items.length === 1 && batchNoun(fresh.items).n === 1 ? 'that one' : `the ${batchName(fresh.items)}`} off your website`}
        data-seo-fix-undone=""
        acts={
          mayFix(list) ? (
            <B disabled={held} onClick={async () => { if ((await fix.fix({ action: 'undo', change_id: fresh.changeId })).ok) onWork() }}>
              {batchNoun(fresh.items).n === 1 ? 'Put it back' : 'Put them back'}
            </B>
          ) : null
        }
      >
        Your website is back to how it was. The problems are on the list again.
      </Note>
    )
  }
  const shown = fresh?.items.filter(isShown) ?? []
  if (shown.length > 1 && !batchNoun(shown).noun.startsWith('answer')) {
    return (
      <Note icon={<Clock aria-hidden />} title="Give it some time">
        Google and the others see the changes the next time they visit. That can take days, sometimes weeks.
      </Note>
    )
  }
  const back = list.rows.find((r) => r.fixedBefore && r.group !== 'small')
  if (back) {
    return (
      <Note
        warn
        icon={<Undo2 aria-hidden />}
        title={`${back.title} again`}
        data-seo-fix-back=""
        acts={
          <>
            {mayFix(list) && back.group === 'agent' && <FixButton row={back} {...props} look="main" label="Fix it again" />}
            {back.canIgnore && (
              <B look="quiet" disabled={held} onClick={() => void fix.fix({ action: 'ignore', kind: back.kind, keys: back.places.map((p) => p.key) })}>
                Ignore this
              </B>
            )}
          </>
        }
      >
        It was fixed {atTime(back.fixedBefore)}. When I read your website {atTime(props.audit.completed_at)}, the problem was there again.
      </Note>
    )
  }
  if (list.mode === 'none') {
    const can = list.couldFix
    if (!can) return null
    return (
      <Note
        icon={<Plug aria-hidden />}
        title={`Connect your website and I can fix ${can === 1 ? 'one' : can} of these`}
        data-seo-fix-connect=""
        acts={
          <B look="main" onClick={onConnect}>
            <Plug aria-hidden />
            Connect your website
          </B>
        }
      >
        For now I can show you what’s wrong and how to fix it. You still say yes to every change.
      </Note>
    )
  }
  if (list.mode === 'other') {
    return (
      <Note icon={<Plug aria-hidden />} title="This isn’t a website you’ve connected">
        You can see what I found. I can only change websites that you connect here.
      </Note>
    )
  }
  if (list.mode === 'github' && !list.canChange && agentRows(list.rows).length) {
    return (
      <Note icon={<Plug aria-hidden />} title="Whoever connected the website can have these fixed">
        Changes go through their GitHub, so the yes is theirs. You can look at everything here.
      </Note>
    )
  }
  return null
}

export function undoWords(batch: FixWork): string {
  const { n, noun } = batchNoun(batch.items.filter((i) => isShown(i) || isLate(i)))
  return n === 1 ? 'Undo' : n === 2 ? 'Undo both' : `Undo all ${n}${noun === 'answers' ? ' answers' : ''}`
}

/** The question before an undo. */
export function UndoAsk({ batch, onClose, onYes, busy }: { batch: FixWork | null; onClose: () => void; onYes: (batch: FixWork) => void; busy: boolean }) {
  // Kept while the dialog closes, so its words don't change under the person.
  const kept = React.useRef(batch)
  if (batch) kept.current = batch
  const on = kept.current
  const { n, noun } = batchNoun(on?.items.filter((i) => isShown(i) || isLate(i)) ?? [])
  const answers = noun.startsWith('answer')
  return (
    <Ask
      open={!!batch}
      onClose={onClose}
      busy={busy}
      title={answers ? `Take ${n === 1 ? 'this answer' : n === 2 ? 'both answers' : `all ${n} answers`} off your website?` : n === 1 ? 'Undo this fix?' : 'Undo these fixes?'}
      no={n === 1 ? 'Keep it' : 'Keep them'}
      yes={answers ? (n === 1 ? 'Take it off' : 'Take them off') : 'Undo'}
      onYes={() => on && onYes(on)}
    >
      {answers
        ? `${n === 1 ? '' : 'They went online together, so they come off together. '}I’ll keep ${n === 1 ? 'it' : 'them'} here in case you want ${n === 1 ? 'it' : 'them'} back.`
        : n === 1
          ? 'I’ll put back what was there before. The problem comes back with it.'
          : `They went online together, so they come off together. Your website goes back to how it was ${atTime(on?.sentAt)}, and the problems come back with it.`}
    </Ask>
  )
}

function FixButton({ row, fix, list, onWork, look, label = 'Fix' }: FixListProps & { row: FixRow; look?: 'main'; label?: string }) {
  return (
    <B
      look={look}
      aria-label={label === 'Fix' ? `Fix: ${row.title}` : undefined}
      disabled={fix.pressing !== null || !!list.busy || !!list.work}
      data-seo-fix-start={row.kind}
      onClick={async () => {
        if ((await fix.fix({ action: 'start', kinds: [row.kind] })).ok) onWork()
      }}
    >
      {look && <Wrench aria-hidden />}
      {label}
    </B>
  )
}

/** The rows, by who does them, then what was fixed. */
export function FixRows(props: FixListProps & { undo: (batch: FixWork) => void }) {
  const { list, audit, undo } = props
  const [small, setSmall] = React.useState(false)
  const openSmall = list.rows.some((r) => r.group === 'small' && r.kind === props.openRow)
  const big = bigRows(list.rows)
  const littles = list.rows.filter((r) => r.group === 'small')
  const agent = agentRows(list.rows)
  const answer = big.filter((r) => r.group === 'answer')
  const owner = big.filter((r) => r.group === 'owner')
  const fresh = freshBatch(list)
  const news = !!fresh?.items.some((i) => isShown(i) || isLate(i))
  const row = (r: FixRow) => <Row key={r.kind} row={r} {...props} />
  const group = (title: string, rows: FixRow[]) => (rows.length ? <Group title={title}>{rows.map(row)}</Group> : null)

  let groups: React.ReactNode
  if (list.mode === 'other') groups = group('What I found', list.rows)
  else if (list.mode === 'none') {
    const more = big.filter((r) => r.kind === 'questions' || r.kind === 'readers_host')
    groups = (
      <>
        {group('What I found', big.filter((r) => !more.includes(r)))}
        {group('More', more)}
      </>
    )
  } else if (news && !agent.length && big.length) groups = group(needYou(big.length, 'left'), big)
  else
    groups = (
      <>
        {group(list.canChange ? 'I can fix these' : 'What I found', agent)}
        {group('Needs an answer from you', answer)}
        {group(list.mode === 'builder' && list.place ? `Yours to do in ${list.place}` : 'Yours to do', owner)}
      </>
    )

  return (
    <>
      {groups}
      {!list.rows.length && !list.fixed.length && audit.status === 'completed' && <Checked list={list} audit={audit} />}
      {list.mode !== 'other' &&
        littles.length > 0 &&
        (small || openSmall ? (
          group('Small things you can leave for later', littles)
        ) : (
          <div className="sa-more">
            <span>
              {littles.length === 1 ? '1 small thing' : `${littles.length} small things`} you can leave for later
            </span>
            <B look="quiet" data-seo-small="" aria-expanded={false} onClick={() => setSmall(true)}>
              <ChevronDown aria-hidden />
              Show
            </B>
          </div>
        ))}
      {list.byHand.length > 0 && (
        <Group title="Fixed by you">
          {list.byHand.map((i) => (
            <div key={i.id} className="sa-row">
              <span className="sa-open">
                <span className="sa-t">{i.done}</span>
                <span className="sa-w">You did this one. Seen on your live website {atTime(i.fixedAt)}</span>
              </span>
              <Good>Fixed</Good>
            </div>
          ))}
        </Group>
      )}
      {list.fixed.map((b) => (
        <Batch key={b.changeId} batch={b} auditAt={audit.completed_at} undo={mayFix(list) && !list.work && !list.busy ? undo : null} held={props.fix.pressing !== null} />
      ))}
    </>
  )
}

export function Group({ title, side, children }: { title: string; side?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="sa-g">
        {title}
        {side}
      </h2>
      <div className="sa-rows">{children}</div>
    </section>
  )
}

/** One batch that went online, and how each fix of it does. */
function Batch({ batch, auditAt, undo, held }: { batch: FixWork; auditAt: string | null; undo: ((batch: FixWork) => void) | null; held: boolean }) {
  const on = batch.items.filter((i) => isShown(i) || isLate(i) || i.state === 'back')
  if (!on.length) return null
  const answers = batchNoun(on).noun.startsWith('answer')
  const day = dayWords(batch.onlineAt)
  const title = `${answers ? 'Added' : 'Fixed'} ${day.startsWith('today') ? 'today' : day.startsWith('yesterday') ? 'yesterday' : `on ${day}`}`
  const button = undo && batch.canUndo ? (
    <B look="quiet" disabled={held} data-seo-fix-undo={batch.changeId} onClick={() => undo(batch)}>
      <Undo2 aria-hidden />
      {undoWords(batch)}
    </B>
  ) : null
  const single = batchNoun(on).n === 1
  const rows = answers ? on.flatMap((i) => i.pages.map((p) => ({ i, key: p.key, title: p.question ?? i.done, why: `On ${p.where.split(', ')[0]}` }))) : on.map((i) => ({ i, key: i.id, title: isShown(i) ? i.done : i.title, why: whyFixed(i, batch, auditAt) }))
  return (
    <Group title={title} side={single ? null : button}>
      {rows.map(({ i, key, title, why }) => (
        <div key={key} className="sa-row" data-seo-fixed={i.kind}>
          <span className="sa-open">
            <span className="sa-t">{title}</span>
            <span className="sa-w">{why}</span>
          </span>
          {isShown(i) ? (
            <Good>{answers ? 'Online' : 'Fixed'}</Good>
          ) : (
            <span className="sa-no">
              {isLate(i) ? <Clock aria-hidden /> : <TriangleAlert aria-hidden />}
              {isLate(i) ? 'Not showing yet' : 'It didn’t work'}
            </span>
          )}
          {single && button}
        </div>
      ))}
    </Group>
  )
}

function whyFixed(i: FixItem, batch: FixWork, auditAt: string | null): string {
  if (isLate(i)) return `Online since ${dayWords(batch.onlineAt).replace(/^today at /, '')}`
  if (i.state === 'back') return 'It went online, and the live page still shows the problem. It’s on the list again.'
  // A later check read the whole site and didn't find it again.
  if (auditAt && i.fixedAt && i.fixedAt < auditAt) return `Still fixed when I read your website ${atTime(auditAt)}`
  return `Seen on your live website ${atTime(i.fixedAt)}`
}

/** Nothing to fix: what was looked at, and that it's good. */
function Checked({ list, audit }: { list: FixListView; audit: SiteAuditView }) {
  const answered = list.questions?.filter((q) => q.state === 'answered').length ?? 0
  const readers = list.readers
  return (
    <Group title="What I checked">
      <div className="sa-row"><span className="sa-open"><span className="sa-t">{list.mode === 'other' ? 'The pages open, and their links work' : 'Your pages open, and their links work'}</span><span className="sa-w">{count(audit.pages_crawled, 'page')}</span></span><Good /></div>
      {readers && readers.rows.every((r) => r.reads) && (
        <div className="sa-row"><span className="sa-open"><span className="sa-t">Search engines and AI search can read {list.mode === 'other' ? 'the' : 'your'} site</span><span className="sa-w">{readers.rows.length} of {readers.rows.length}</span></span><Good /></div>
      )}
      {answered > 0 && (
        <div className="sa-row"><span className="sa-open"><span className="sa-t">Your site answers what customers ask</span><span className="sa-w">{count(answered, 'question')}</span></span><Good /></div>
      )}
    </Group>
  )
}

const WORK_STATE: Partial<Record<FixWork['phase'], string>> = { review: 'Ready', preparing: 'Writing it', going: 'Going online', checking: 'Going online', failed: 'Stopped' }

function Row(props: FixListProps & { row: FixRow }) {
  const { row, list, fix, openRow, onOpenRow, onTab, onMine } = props
  const open = openRow === row.kind
  const id = React.useId()
  const el = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // Opened from elsewhere (See how, Turned away): brought into view.
    if (open) el.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  const held = fix.pressing !== null
  const fixes = mayFix(list)
  const inWork = list.work?.undo ? undefined : list.work?.items.find((i) => i.kind === row.kind && i.state !== 'cant')
  const canFix = fixes && row.plan !== null && row.group !== 'owner' && row.group !== 'answer'
  const asks = row.kind === 'noindex-page' || row.kind === 'canonicalized-page'
  const ignore = () => void fix.fix({ action: 'ignore', kind: row.kind, keys: row.places.map((p) => p.key) })
  const how = (
    <B aria-expanded={open} aria-controls={id} onClick={() => onOpenRow(open ? null : row.kind)}>
      {open ? 'Close' : 'See how'}
    </B>
  )
  const act = inWork && list.work ? (
    <span className="sa-n is-end">{WORK_STATE[list.work.phase]}</span>
  ) : list.mode === 'other' ? null : row.kind === 'questions' ? (
    <B onClick={() => onTab('questions')}>{list.mode === 'github' ? 'Answer' : 'See them'}</B>
  ) : canFix && !asks ? (
    <FixButton {...props} />
  ) : asks && row.group === 'small' && row.canIgnore ? (
    <B disabled={held} aria-label={`Ignore: ${row.title}`} onClick={ignore}>
      Ignore
    </B>
  ) : (
    how
  )
  const steps = !canFix && list.mode !== 'other'
  const words = row.places.flatMap((p) => (p.words ? [p] : []))
  return (
    <>
      <div ref={el} className={open ? 'sa-row is-open' : 'sa-row'} data-seo-row={row.kind}>
        <button type="button" className="sa-open" aria-expanded={open} aria-controls={id} onClick={() => onOpenRow(open ? null : row.kind)}>
          <span className="sa-t">{row.title}</span>
          <span className="sa-w">{row.kind === 'questions' && list.mode !== 'github' ? 'Your website doesn’t answer them' : row.why}</span>
        </button>
        <span className="sa-n">{row.where ?? (row.kind === 'readers' || row.kind === 'readers_host' || row.kind === 'questions' ? '' : '1 page')}</span>
        {act}
      </div>
      {open && (
        <div className="sa-in" id={id}>
          <p>{row.explain}</p>
          {row.kind !== 'readers' && (
            <>
              <h4>{row.kind === 'questions' ? 'The questions' : row.kind === 'readers_host' ? 'Who' : 'Where'}</h4>
              {row.places.map((p) => (
                <p key={p.key} className="sa-path">
                  {row.kind === 'questions' || row.kind === 'readers_host' ? p.page : (
                    <a href={p.url} target="_blank" rel="noreferrer noopener" title={p.url}>
                      {p.page}
                    </a>
                  )}{' '}
                  {p.detail && <span>{row.kind === 'broken-internal-link' ? `links to ${p.detail}` : p.detail}</span>}
                </p>
              ))}
              {row.total > row.places.length && <p className="sa-path"><span>and {(row.total - row.places.length).toLocaleString()} more</span></p>}
            </>
          )}
          {canFix && (
            <>
              <h4>What I’d do</h4>
              <p>{row.plan}</p>
              {row.lines && <pre className="sa-code">{row.lines}</pre>}
            </>
          )}
          {steps && row.kind !== 'questions' && (
            <>
              <h4>How to fix it</h4>
              <ol>
                {row.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              {row.lines && <pre className="sa-code">{row.lines}</pre>}
              {words.length > 0 && <h4>{words.length === 1 ? 'A title you could use, in your site’s own words' : 'Titles you could use, in your site’s own words'}</h4>}
              {words.map((p) => (
                <div key={p.key} className="sa-words">
                  <span>{p.words}</span>
                  <CopyButton text={p.words!} />
                </div>
              ))}
            </>
          )}
          <div className="sa-acts">
            {steps && row.kind !== 'questions' && (
              <B
                look="main"
                disabled={held}
                data-seo-look-mine={row.kind}
                onClick={async () => {
                  const out = await fix.fix({ action: 'look_mine', kind: row.kind })
                  if (!out.ok) return
                  onMine({ kind: row.kind, title: row.title, page: row.places[0]?.page ?? '', at: new Date().toISOString(), fixed: Number(out.data.fixed) || 0, left: Number(out.data.left) || 0 })
                  onOpenRow(null)
                }}
              >
                <RefreshCw aria-hidden />I did it, look again
              </B>
            )}
            {steps && row.kind !== 'questions' && (
              <CopyButton look="quiet" text={() => rowNote(row, list.host)}>
                {list.mode === 'none' ? 'Copy a note for whoever runs the site' : 'Copy the steps'}
              </CopyButton>
            )}
            {canFix && asks && !inWork && <FixButton {...props} label="I want it found, fix it" />}
            {row.canIgnore && !inWork && (
              <B look="quiet" disabled={held} onClick={ignore}>
                Ignore this
              </B>
            )}
          </div>
        </div>
      )}
    </>
  )
}


'use client'

/**
 * A batch of fixes on its way: being written, waiting for the yes, going
 * online, or stopped (the master design file: Preparing, Review, Going,
 * Couldn’t, Changed). What it ended in is the fix list's own news.
 */
import * as React from 'react'
import { ChevronDown, Code, ExternalLink, Pencil, RefreshCw, TriangleAlert } from 'lucide-react'
import type { FixItem, FixPage, FixWork } from '@/lib/seo/fixes/types'
import { cn } from '@/lib/utils'
import { dayWords, atTime, batchName, batchNoun } from './fix-words'
import { B, Head, MainButton, Note, Step } from './fix-parts'
import type { FixListHandle } from './use-fix-list'

/** What the place is called in the header: "4 fixes", "Repair 2 links". */
export function workName(work: FixWork): string {
  const items = work.items.filter((i) => i.state !== 'cant')
  const shown = items.length ? items : work.items
  return shown.length === 1 && shown[0].kind !== 'questions' ? shown[0].title : batchName(shown)
}

export function WorkPlace({ work, place, host, fix, onList, onSteps }: { work: FixWork; place: string | null; host: string; fix: FixListHandle; onList: () => void; onSteps: (kind: string) => void }) {
  switch (work.phase) {
    case 'preparing':
      return <Preparing work={work} fix={fix} onList={onList} />
    case 'review':
      return <Review work={work} host={host} fix={fix} onList={onList} onSteps={onSteps} />
    case 'failed':
      return <Failed work={work} host={host} fix={fix} onList={onList} />
    default:
      return <Going work={work} place={place} />
  }
}

function Preparing({ work, fix, onList }: { work: FixWork; fix: FixListHandle; onList: () => void }) {
  const now = work.items.findIndex((i) => i.state === 'preparing')
  return (
    <>
      <Head working title={`Getting ${batchName(work.items)} ready`} sub="Nothing on your website changes while I work. You can leave this page." />
      <ol className="sa-steps">
        {work.items.map((i, n) => (
          <Step key={i.id} state={i.state === 'ready' ? 'done' : n === now ? 'now' : 'next'} side={i.state === 'ready' ? 'Ready' : i.state === 'cant' ? 'Left out' : n === now ? 'Writing it' : null}>
            {i.title}
          </Step>
        ))}
      </ol>
      <div className="sa-do">
        <B
          disabled={fix.pressing !== null}
          onClick={async () => {
            if ((await fix.fix({ action: 'stop', change_id: work.changeId })).ok) onList()
          }}
        >
          Stop
        </B>
      </div>
    </>
  )
}

function Going({ work, place }: { work: FixWork; place: string | null }) {
  const { n, noun } = batchNoun(work.items)
  const online = work.phase === 'checking'
  const title = work.undo === 'undo' ? `Taking ${n} ${noun} off` : work.undo === 'redo' ? `Putting ${n} ${noun} back` : `Putting ${n} ${noun} online`
  return (
    <>
      <Head working title={title} sub="It usually takes a few minutes. You can leave this page." />
      <ol className="sa-steps">
        <Step state={work.sentAt ? 'done' : 'now'} side={work.sentAt ? dayWords(work.sentAt).replace(/^today at /, '') : null}>
          Sent to your website
        </Step>
        <Step state={online ? 'done' : work.sentAt ? 'now' : 'next'} side={online ? dayWords(work.onlineAt).replace(/^today at /, '') : work.sentAt ? `${place ?? 'Your host'} is building it` : null}>
          Going online
        </Step>
        <Step state={online ? 'now' : 'next'}>Read the live pages again</Step>
      </ol>
    </>
  )
}

function Failed({ work, host, fix, onList }: { work: FixWork; host: string; fix: FixListHandle; onList: () => void }) {
  const [look, setLook] = React.useState(false)
  const items = work.items.filter((i) => i.state === 'ready' || i.state === 'preparing')
  const named = items.length ? items : work.items
  const { n, noun } = batchNoun(named)
  const all = n === 1 ? `the ${noun}` : `the ${n} ${noun}`
  const ready = work.items.filter((i) => i.state === 'ready')
  const title = work.undo === 'undo' ? `I couldn’t take ${all} off` : work.undo === 'redo' ? `I couldn’t put ${all} back` : work.merged || ready.length ? `I couldn’t put ${all} online` : `I couldn’t get ${all} ready`
  const act = async (action: string) => {
    const out = await fix.fix({ action, change_id: work.changeId })
    if (out.ok && action === 'drop') onList()
  }
  return (
    <>
      <Head title={title} sub="Your website is the way it was before." />
      <Note
        warn
        icon={<TriangleAlert aria-hidden />}
        title="What happened"
        data-seo-fix-failed=""
        acts={
          <>
            <B look="main" disabled={fix.pressing !== null} onClick={() => void act(work.undo ? 'undo' : 'try_again')}>
              <RefreshCw aria-hidden />
              Try again
            </B>
            {!work.undo && ready.length > 0 && (
              <B aria-expanded={look} onClick={() => setLook((v) => !v)}>
                {ready.length === 1 ? 'Look at the fix' : 'Look at the fixes'}
              </B>
            )}
            {!work.undo && (
              <B look="quiet" disabled={fix.pressing !== null} onClick={() => void act('drop')}>
                {n === 1 ? 'Leave it out' : 'Leave them out'}
              </B>
            )}
          </>
        }
      >
        {work.failed}
        {!work.undo && ready.length > 0 ? ` Your ${ready.length === 1 ? 'fix is' : `${ready.length} fixes are`} still here.` : ''}
      </Note>
      {look && ready.map((i) => <FixCard key={i.id} item={i} host={host} />)}
    </>
  )
}

function Review({ work, host, fix, onList, onSteps }: { work: FixWork; host: string; fix: FixListHandle; onList: () => void; onSteps: (kind: string) => void }) {
  const ready = work.items.filter((i) => i.state === 'ready')
  const cant = work.items.filter((i) => i.state === 'cant')
  const moved = ready.filter((i) => i.movedAt)
  const { n, noun } = batchNoun(ready)
  const answers = noun.startsWith('answer')
  const one = n === 1
  const held = fix.pressing !== null
  const again = () => void fix.fix({ action: 'prepare_again', change_id: work.changeId })
  const yes = (head: string | null) => void fix.fix({ action: 'put_online', change_id: work.changeId, head_sha: head ?? '' }, ['PAGE_MOVED'])

  if (moved.length) {
    const others = ready.length - moved.length
    const page = moved[0].pages[0]?.where.split(', ')[0] ?? 'the page'
    return (
      <>
        <Head title="Your website changed after I got these ready" sub="I haven’t put anything online." />
        <Note
          warn
          icon={<TriangleAlert aria-hidden />}
          title={`Someone edited ${page} ${atTime(moved[0].movedAt)}`}
          data-seo-fix-moved=""
          acts={
            <>
              <B look="main" disabled={held} onClick={again}>
                <RefreshCw aria-hidden />
                {moved.length + others === 1 ? 'Get it ready again' : 'Get them ready again'}
              </B>
              {others > 0 && (
                <B
                  disabled={held}
                  onClick={async () => {
                    const left = await fix.fix({ action: 'leave_out', change_id: work.changeId, fix_ids: moved.map((i) => i.id) })
                    // The others, as they were shown: the version made without the ones that moved.
                    const now = left.ok ? (await fix.load())?.work : null
                    if (now?.headSha) yes(now.headSha)
                  }}
                >
                  Put the other {others === 1 ? 'one' : others} online
                </B>
              )}
              <B look="quiet" onClick={onList}>
                Not now
              </B>
            </>
          }
        >
          If I used {moved.length === 1 ? 'my fix' : 'these fixes'} now, I could write over what they did. I can get {moved.length + others === 1 ? 'it' : 'them'} ready again from the page as it is now.
        </Note>
      </>
    )
  }

  const title = cant.length && !answers ? `${batchName(ready)} ${one ? 'is' : 'are'} ready, and ${cant.length} ${cant.length === 1 ? 'isn’t' : 'aren’t'}` : `${n} ${noun} ${one ? 'is' : 'are'} ready for you to look at`
  const sub = answers ? 'Nothing is online yet. These are your words, as you wrote them.' : one ? 'Nothing is online yet.' : 'Nothing is online yet. Leave out any you don’t want.'
  const cards = ready.reduce((sum, i) => sum + (i.kind === 'questions' ? i.pages.length : 1), 0)
  return (
    <>
      <Head title={title} sub={sub} />
      {cant.map((i) => (
        <Note
          key={i.id}
          warn
          icon={<TriangleAlert aria-hidden />}
          title={`I left this out: ${i.title.charAt(0).toLowerCase()}${i.title.slice(1)}`}
          acts={
            <>
              <B onClick={() => onSteps(i.kind)}>See how</B>
              <B look="quiet" disabled={held} onClick={again}>
                Try again
              </B>
            </>
          }
        >
          {i.reason ?? 'I couldn’t find where this is set in your website’s code. Whoever built the site can add it.'}
        </Note>
      ))}
      {ready.flatMap((i) =>
        i.kind === 'questions'
          ? i.pages.map((p) => <FixCard key={`${i.id}:${p.key}`} item={{ ...i, title: p.question ?? i.title, pages: [p], diff: null }} host={host} work={work} fix={fix} alone={one} single={p.key} />)
          : [<FixCard key={i.id} item={i} host={host} work={work} fix={fix} alone={one} />],
      )}
      {ready.filter((i) => i.kind === 'questions' && i.diff).map((i) => <Lines key={i.id} text={i.diff!} />)}
      {(work.outside.length > 0 || work.unchecked) && (
        <Note
          warn
          icon={<TriangleAlert aria-hidden />}
          title={work.outside.length ? 'It adds an address outside your website' : 'I couldn’t check all of it'}
          data-seo-fix-warning=""
          acts={
            work.pullUrl ? (
              <a className="sa-b" href={work.pullUrl} target="_blank" rel="noreferrer noopener">
                <ExternalLink aria-hidden />
                See it on GitHub
              </a>
            ) : null
          }
        >
          {[work.outside.length ? `It links to or loads from ${work.outside.join(', ')}.` : '', work.unchecked ? 'GitHub didn’t show me every line, so look at it there before you say yes.' : ''].filter(Boolean).join(' ')}
        </Note>
      )}
      <div className={cn('sa-do', cards > 2 && 'is-bar')}>
        <MainButton data-seo-fix-yes="" disabled={held || !work.headSha || !ready.length} onClick={() => yes(work.headSha)}>
          {one ? 'Put it online' : `Put ${n} ${noun} online`}
        </MainButton>
        {work.previewUrl && (
          <a className="sa-b is-quiet" href={work.previewUrl} target="_blank" rel="noreferrer noopener">
            <ExternalLink aria-hidden />
            See a preview
          </a>
        )}
        <B look="quiet" className="is-later" onClick={onList}>
          Not now
        </B>
      </div>
    </>
  )
}

/** The lines answers put in, which their cards show only as words. */
function Lines({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="mt-3">
      <B look="quiet" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Code aria-hidden />
        See the lines
      </B>
      {open && <pre className="sa-code">{text}</pre>}
    </div>
  )
}

const WORDS = /title|description|missing-h1/
const SHOWN = 3

/** One fix, as what is there now and what would be. */
export function FixCard({ item, host, work, fix, alone, single }: { item: FixItem; host: string; work?: FixWork; fix?: FixListHandle; alone?: boolean; single?: string }) {
  const [editing, setEditing] = React.useState(false)
  const [all, setAll] = React.useState(false)
  const [lines, setLines] = React.useState(false)
  const canEdit = !!fix && (item.kind === 'questions' || item.kind === 'broken-internal-link' || WORDS.test(item.kind))
  const described = /description/.test(item.kind)
  // Many pages with nothing there before: just the page and its new words.
  const flat = !editing && described && item.pages.length > 1 && item.pages.every((p) => /^No /.test(p.now))
  // One file, whoever it names: its two lines say all of them.
  const places = item.kind === 'readers' || item.kind === 'training' ? item.pages.slice(0, 1) : item.pages
  const pages = all || editing ? places : places.slice(0, SHOWN)
  const more = places.length - pages.length
  return (
    <section className="sa-c" aria-label={item.title} data-seo-fix={item.kind}>
      <header>
        <h2>{item.title}</h2>
        {canEdit && !editing && (
          <B look="quiet" disabled={fix.pressing !== null} onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            Change it
          </B>
        )}
        {fix && work && !alone && (
          <B look="quiet" disabled={fix.pressing !== null} onClick={() => void fix.fix({ action: 'leave_out', change_id: work.changeId, ...(single ? { fix_id: item.id, key: single } : { fix_ids: [item.id] }) })}>
            Leave it out
          </B>
        )}
      </header>
      {WORDS.test(item.kind) && <p className="sa-s">{item.pages.every((p) => p.byPerson) ? 'These are your words.' : item.pages.length > 1 ? 'I wrote each one from what the page already says.' : 'I wrote it from what the page already says.'}</p>}
      {flat ? (
        <dl className="sa-nn is-wide">
          {pages.map((p) => (
            <React.Fragment key={p.key}>
              <dt>{p.where}</dt>
              <dd>{p.new}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : (
        <dl className="sa-nn">
          {pages.map((p, n) => (
            <React.Fragment key={p.key}>
              {n > 0 && <hr aria-hidden />}
              <PageLines item={item} page={p} host={host} editing={editing} work={work} fix={fix} />
            </React.Fragment>
          ))}
        </dl>
      )}
      {(more > 0 || (item.diff && !editing) || editing) && (
        <div className="sa-acts">
          {more > 0 && (
            <B look="quiet" onClick={() => setAll(true)}>
              <ChevronDown aria-hidden />
              Show {more} more
            </B>
          )}
          {item.diff && !editing && (
            <B look="quiet" aria-expanded={lines} onClick={() => setLines((v) => !v)}>
              <Code aria-hidden />
              {item.kind === 'readers' ? 'See the lines I’d take out' : 'See the lines'}
            </B>
          )}
          {editing && (
            <B look="quiet" onClick={() => setEditing(false)}>
              Done
            </B>
          )}
        </div>
      )}
      {lines && item.diff && <pre className="sa-code">{item.diff}</pre>}
    </section>
  )
}

/** One page of a fix: where, what is there now, what would be. */
function PageLines({ item, page, host, editing, work, fix }: { item: FixItem; page: FixPage; host: string; editing: boolean; work?: FixWork; fix?: FixListHandle }) {
  const title = /title/.test(item.kind)
  const named = item.pages.length > 1 || !WORDS.test(item.kind)
  return (
    <>
      {named && item.kind !== 'readers' && item.kind !== 'training' && (
        <>
          <dt>Page</dt>
          <dd>{page.where}</dd>
        </>
      )}
      <dt>Now</dt>
      <dd className="is-was">{page.now}</dd>
      <dt>New</dt>
      <dd>
        {editing && fix && work ? (
          <WordsField item={item} page={page} work={work} fix={fix} />
        ) : title ? (
          <div className="sa-hit">
            <small>
              {host}
              {new URL(page.url).pathname}
            </small>
            <b>{page.new}</b>
            <small>About how it can look in search results.</small>
          </div>
        ) : item.kind === 'questions' ? (
          <>
            <b className="font-semibold">{page.question}</b>
            <br />
            {page.new}
          </>
        ) : (
          page.new
        )}
      </dd>
    </>
  )
}

function WordsField({ item, page, work, fix }: { item: FixItem; page: FixPage; work: FixWork; fix: FixListHandle }) {
  const [words, setWords] = React.useState(page.new ?? '')
  const changed = words.trim() !== (page.new ?? '') && !!words.trim()
  return (
    <>
      <textarea className="sa-area !mt-0" rows={item.kind === 'broken-internal-link' || /title|h1/.test(item.kind) ? 1 : 3} value={words} aria-label={`What ${page.question ?? page.where} should say`} onChange={(e) => setWords(e.target.value)} />
      {changed && (
        <div className="sa-acts">
          <B look="main" disabled={fix.pressing !== null} onClick={() => void fix.fix({ action: 'words', change_id: work.changeId, fix_id: item.id, key: page.key, words })}>
            Use these words
          </B>
          <B look="quiet" onClick={() => setWords(page.new ?? '')}>
            Put it back
          </B>
        </div>
      )}
    </>
  )
}

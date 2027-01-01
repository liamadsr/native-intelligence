'use client'

/**
 * Questions customers ask that the site doesn't answer (the master design
 * file: SeoFixAnswers). The person answers in their own words, or takes the
 * line offered from their own notes. What they typed and haven't sent stays in
 * the fields while the list is read again.
 */
import * as React from 'react'
import { Plus, Undo2 } from 'lucide-react'
import type { FixListView, FixWork, QuestionRow } from '@/lib/seo/fixes/types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { B, CopyButton, Good, MainButton } from './fix-parts'
import { Group, mayFix, undoWords } from './fix-list'
import { atTime, batchNoun, dayWords, freshBatch, isLate, isShown, lastLook, numberWord } from './fix-words'
import type { FixListHandle } from './use-fix-list'
import { count } from './ui-helpers'

export type Drafts = Record<string, string>

const waiting = (q: QuestionRow) => q.state === 'open' && q.put !== 'online'
export const openQuestions = (list: FixListView) => list.questions?.filter(waiting) ?? []
/** What stands in a question's field: what was typed now, else the answer given before. */
const words = (q: QuestionRow, drafts: Drafts) => (drafts[q.id] ?? q.answer ?? '').trim()

const answersBatch = (list: FixListView): FixWork | null => {
  const b = freshBatch(list)
  return b && batchNoun(b.items).noun.startsWith('answer') && b.items.some((i) => isShown(i) || isLate(i)) ? b : null
}

export function questionsHeadline(list: FixListView, drafts: Drafts): { title: string; sub: string } {
  const open = openQuestions(list)
  const fresh = answersBatch(list)
  if (fresh) {
    const { n } = batchNoun(fresh.items)
    return { title: n === 1 ? 'Your answer is online' : `Your ${n} answers are online`, sub: `I read ${n === 1 ? 'the page' : n === 2 ? 'both pages' : 'the pages'} again ${atTime(lastLook(fresh.items))}.` }
  }
  if (!open.length) return list.questions?.length ? { title: 'Your site answers every question I found', sub: 'I looked at your messages, your calls and what people typed into Google.' } : { title: 'I haven’t found any questions yet', sub: 'I look at your messages, your calls and what people type into Google. You can add one yourself.' }
  const answered = open.filter((q) => words(q, drafts)).length
  const left = open.length - answered
  return {
    title: open.length === 1 ? '1 question has no answer on your site' : `${open.length} questions have no answer on your site`,
    sub: !answered ? 'Your website doesn’t say, so people have to ask you or look somewhere else.' : left ? `You’ve answered ${answered}. The other ${left === 1 ? 'one' : numberWord(left)} can wait.` : open.length === 1 ? 'You’ve answered it.' : `You’ve answered ${open.length === 2 ? 'both' : 'all of them'}.`,
  }
}

export function QuestionsTab({ list, fix, drafts, setDrafts, onWork, undo }: { list: FixListView; fix: FixListHandle; drafts: Drafts; setDrafts: React.Dispatch<React.SetStateAction<Drafts>>; onWork: () => void; undo: (batch: FixWork) => void }) {
  const open = openQuestions(list)
  const answered = list.questions?.filter((q) => q.state === 'answered' && q.put !== 'online') ?? []
  const given = open.filter((q) => words(q, drafts) && q.put !== 'waiting')
  const held = fix.pressing !== null
  const can = mayFix(list)
  const fresh = list.fixed.find((b) => batchNoun(b.items).noun.startsWith('answer') && b.items.some((i) => isShown(i) || isLate(i)))
  const set = (id: string, text: string) => setDrafts((d) => ({ ...d, [id]: text }))

  /** Each answer that changed, saved as it stands. False when one couldn't be. */
  const save = async (): Promise<boolean> => {
    let kept = false
    for (const q of given) {
      const text = words(q, drafts)
      if (text === (q.answer ?? '').trim()) continue
      const out = await fix.question(q.note && text === q.note.quote.trim() ? { action: 'use_note', id: q.id } : { action: 'answer', id: q.id, answer: text })
      if (!out.ok) return false
      kept ||= out.data.saved === true
    }
    if (kept) toast('I’ll use these when customers ask me, too.')
    return true
  }

  // Under a few questions the buttons follow them; under many they stay in sight at the page's foot.
  const long = open.length > 2
  const acts = open.length > 0 && (
    <div className={cn('sa-do', long && 'is-bar')}>
      {can ? (
        <>
          <MainButton
            data-seo-add-answers=""
            disabled={held || !given.length || !!list.busy || !!list.work}
            onClick={async () => {
              if (!(await save())) return
              if ((await fix.fix({ action: 'start', kinds: ['questions'] })).ok) onWork()
            }}
          >
            {given.length ? `Add ${count(given.length, 'answer')}` : 'Add my answers'}
          </MainButton>
          <p className="sa-hint">{list.busy || list.work ? 'Your website takes one change at a time. I can add these after the one that’s open.' : 'I only use what you tell me or what’s in your notes. You’ll see the change before it goes online.'}</p>
        </>
      ) : (
        <>
          <CopyButton text={() => given.map((q) => `${q.question}\n${words(q, drafts)}`).join('\n\n')}>Copy my answers</CopyButton>
          <B disabled={held || !given.length} onClick={() => void save()}>
            Save them
          </B>
          <p className="sa-hint">{list.mode === 'none' ? 'Paste them into your website, or connect it and I’ll add them once you say yes.' : 'Paste them into the page each one belongs on.'}</p>
        </>
      )}
    </div>
  )

  return (
    <>
      {open.length > 0 && (
        <Group title={fresh ? `${open.length} still ${open.length === 1 ? 'has' : 'have'} no answer` : 'Answer these in your own words'}>
          {open.map((q) => (
            <Question key={q.id} q={q} value={drafts[q.id]} held={held} onChange={(text) => set(q.id, text)} onSkip={() => void fix.question({ action: 'skip', id: q.id })} />
          ))}
        </Group>
      )}
      {!long && acts}
      {fresh && (
        <Group
          title={`Added ${dayWords(fresh.onlineAt).startsWith('today') ? 'today' : `on ${dayWords(fresh.onlineAt)}`}`}
          side={
            can && fresh.canUndo && !list.work && !list.busy ? (
              <B look="quiet" disabled={held} onClick={() => undo(fresh)}>
                <Undo2 aria-hidden />
                {undoWords(fresh)}
              </B>
            ) : null
          }
        >
          {fresh.items.flatMap((i) =>
            i.pages.map((p) => (
              <div key={p.key} className="sa-row">
                <span className="sa-open">
                  <span className="sa-t">{p.question}</span>
                  <span className="sa-w">On {p.where.split(', ')[0]}</span>
                </span>
                {isShown(i) ? <Good>Online</Good> : <span className="sa-no">Not showing yet</span>}
              </div>
            )),
          )}
        </Group>
      )}
      {answered.length > 0 && (
        <Group title={open.length || fresh ? `${answered.length} already answered on your site` : answered.length === 1 ? 'Answered on your site' : `All ${answered.length} are answered on your site`}>
          {answered.map((q) => (
            <div key={q.id} className="sa-row !min-h-[50px]">
              <span className="sa-open">
                <span className="sa-t !font-normal">{q.question}</span>
              </span>
              {q.page && (
                <a className="sa-n hover:underline" href={q.page.url} target="_blank" rel="noreferrer noopener">
                  {q.page.name}
                </a>
              )}
            </div>
          ))}
        </Group>
      )}
      <AddQuestion fix={fix} />
      {long && acts}
    </>
  )
}

function Question({ q, value, held, onChange, onSkip }: { q: QuestionRow; value: string | undefined; held: boolean; onChange: (text: string) => void; onSkip: () => void }) {
  const [own, setOwn] = React.useState(false)
  const id = React.useId()
  const offer = q.note && !own && value === undefined && !q.answer
  return (
    <div className="sa-q" data-seo-question={q.id}>
      <label htmlFor={id} className="sa-t">
        {q.question}
      </label>
      <p className="sa-w">{q.asked}</p>
      {offer && q.note ? (
        <>
          <dl className="sa-nn is-wide">
            <dt>Your notes</dt>
            <dd>
              “{q.note.quote}” <span className="is-was">From {q.note.title}{q.note.where === 'Drive' ? ', in Drive' : ''}</span>
            </dd>
          </dl>
          <div className="sa-acts">
            <B look="main" onClick={() => onChange(q.note!.quote)}>
              Use this
            </B>
            <B onClick={() => setOwn(true)}>Write another</B>
            <B look="quiet" disabled={held} onClick={onSkip}>
              Skip
            </B>
          </div>
        </>
      ) : (
        <>
          <textarea id={id} className="sa-area" rows={2} maxLength={1200} placeholder="Type your answer" disabled={q.put === 'waiting'} value={value ?? q.answer ?? ''} onChange={(e) => onChange(e.target.value)} />
          <div className="sa-acts">
            {q.put === 'waiting' ? (
              <span className="sa-hint">This answer is on its way to your website.</span>
            ) : (
              <B look="quiet" disabled={held} onClick={onSkip}>
                Skip
              </B>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function AddQuestion({ fix }: { fix: FixListHandle }) {
  const [text, setText] = React.useState<string | null>(null)
  if (text === null)
    return (
      <div className="sa-do">
        <B onClick={() => setText('')}>
          <Plus aria-hidden />
          Add a question
        </B>
      </div>
    )
  return (
    <form
      className="sa-do"
      onSubmit={async (e) => {
        e.preventDefault()
        if (text.trim() && (await fix.question({ action: 'add', question: text })).ok) setText(null)
      }}
    >
      <input className="sa-in-field" autoFocus value={text} maxLength={200} aria-label="A question customers ask" placeholder="A question customers ask" onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="sa-b is-main" disabled={!text.trim() || fix.pressing !== null}>
        Add it
      </button>
      <B look="quiet" onClick={() => setText(null)}>
        Cancel
      </B>
    </form>
  )
}

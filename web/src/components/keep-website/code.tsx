'use client'

/** The website's code on GitHub: the change that waits for a yes, the forms in it, and the booking button. */
import * as React from 'react'
import { CalendarDays, FileText, GitPullRequest } from 'lucide-react'
import { SearchableOptionList } from '@/app/account/settings/integrations/[provider]/[capability]/destination-picker-slots'
import { openExternalUrl } from '@/lib/open-external'
import { toast } from '@/lib/toast'
import type { ChangeCard, KeepView } from '@/lib/website-forms/types'
import type { WebsiteRepoView } from '@/lib/website/view'
import { AskCard, Dot, NoteCard, Pill, Row, Rows, Section } from './parts'
import type { StepProps } from './steps'
import { call, postJson } from './use-keep'

const DOING: Record<Exclude<ChangeCard['state'], 'awaiting_yes'>, [title: string, line: string]> = {
  preparing: ['Your agent is writing the change', 'Nothing is online yet. You get to look first.'],
  merging: ['Putting it online', 'Your website’s host takes a few minutes.'],
  deploying: ['Putting it online', 'Your agent checks your website when it’s up.'],
}
const ASK: Record<ChangeCard['kind'], string> = { form: 'Put this change online?', button: 'Put the button online?', edit: 'Put this change online?', undo: 'Undo it on your website?', off: 'Take it off your website?', chat: 'Put the chat on your website?', chat_off: 'Take the chat off your website?' }

export function ChangeAsk({ change, busy, answer, watched, name }: { change: ChangeCard; busy: string | null; answer: (card: string, yes: boolean) => void; watched: boolean; name?: string }) {
  const see = change.previewUrl ?? change.prUrl
  const look = see && <Pill variant="secondary" onClick={() => void openExternalUrl(see)}>{change.previewUrl ? 'See the preview' : 'See it on GitHub'}</Pill>
  if (change.state !== 'awaiting_yes') return <NoteCard title={DOING[change.state][0]}>{DOING[change.state][1]}</NoteCard>
  if (!change.card) return <NoteCard title="A change is waiting for a yes" actions={look}>The person who connected the website’s code gives it.</NoteCard>
  const card = change.card
  return (
    <AskCard
      title={name ? `Put the line back on “${name}”?` : ASK[change.kind]}
      watched={watched}
      actions={
        <>
          <Pill disabled={!!busy} onClick={() => answer(card, true)}>{change.kind === 'off' || change.kind === 'chat_off' ? 'Take it off' : change.kind === 'chat' ? 'Put it on' : change.kind === 'undo' ? 'Undo it' : 'Put it online'}</Pill>
          {look}
          <Pill variant="ghost" disabled={!!busy} onClick={() => answer(card, false)}>Not now</Pill>
        </>
      }
    >
      <p>Your agent wrote it on GitHub, and nothing is online yet.{change.kind === 'form' && ' Your website looks the same after it.'}{change.kind === 'off' && ' The leads you have stay.'}</p>
      <dl className="mt-3 grid grid-cols-[62px_1fr] gap-x-3 gap-y-1 rounded-2xl bg-foreground/[0.04] px-3.5 py-3">
        {change.now && <><dt className="text-muted-foreground">Now</dt><dd className="min-w-0 break-words">{change.now}</dd></>}
        <dt className="text-muted-foreground">New</dt>
        <dd className="min-w-0 break-words">{change.next}</dd>
      </dl>
      {change.warn && <p className="mt-2 text-amber-700 dark:text-amber-400">{change.warn}</p>}
    </AskCard>
  )
}

/** Whoever gives the yes to a change is the one whose GitHub it runs on. */
const mayChange = (view: KeepView) => view.canChange && !!view.code?.yours && !view.change

export function BookingSection({ view, act, busy, onCalendar }: Pick<StepProps, 'view' | 'act' | 'busy'> & { onCalendar: () => void }) {
  const { booking } = view
  const on = booking?.on === 'site'
  return (
    <Section title="Booking">
      <Rows>
        {!booking ? (
          <Row icon={CalendarDays} title="You have no booking page yet" line="Make one in Calendar, and your website can open it."><Pill size="sm" variant="secondary" onClick={onCalendar}>Open Calendar</Pill></Row>
        ) : on ? (
          <Row icon={CalendarDays} title="“Book a time” button" line="It’s on your website, and it opens your booking page."><Pill size="sm" variant="ghost" onClick={() => void openExternalUrl(booking.url)}>Open it</Pill></Row>
        ) : (
          <Row icon={CalendarDays} title="“Book a time” button" line={booking.on === 'open' ? 'Your agent is adding it.' : 'Your agent can add a button that opens your booking page.'}>
            {booking.on === null && mayChange(view) && <Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => void act({ do: 'button' })}>Add the button</Pill>}
          </Row>
        )}
      </Rows>
    </Section>
  )
}

const REPO_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/
export function CodeStep({ view, act, busy, reload, onCalendar, onGithub }: StepProps & { reload: () => Promise<void>; onCalendar: () => void; onGithub: () => void }) {
  const { code, change } = view
  const [picking, setPicking] = React.useState(false)
  const [repos, setRepos] = React.useState<WebsiteRepoView[] | 'failed' | null>(null)
  const [query, setQuery] = React.useState('')
  const [reading, setReading] = React.useState<string | null>(null)
  const pick = view.github && view.canChange && (!code || picking)
  React.useEffect(() => {
    if (pick && repos === null) void call<{ repos: WebsiteRepoView[] }>('/api/account/website/repos').then((r) => setRepos(r.ok ? r.data.repos : 'failed'))
  }, [pick, repos])
  const connect = async (repo: string) => {
    setReading(repo)
    // Its address goes with it, so the change is checked on the website people visit.
    const r = await call('/api/account/website', postJson({ repo, ...(view.site ? { site_url: view.site.url } : {}) }))
    if (!r.ok) toast.error(r.error ?? 'That didn’t work. Try again.')
    else setPicking(false)
    await reload()
    setReading(null)
  }
  const needle = query.trim().toLowerCase()
  const options = (Array.isArray(repos) ? repos : []).filter((r) => r.fullName.toLowerCase().includes(needle)).map((r) => ({ id: r.fullName, name: r.fullName }))
  if (REPO_NAME.test(query.trim()) && !options.some((o) => o.id.toLowerCase() === needle)) options.push({ id: query.trim(), name: `Use ${query.trim()}` })
  return (
    <>
      {!code && !view.github && <NoteCard title="Connect GitHub" actions={<Pill onClick={onGithub}>Connect GitHub</Pill>}>Your agent reads your website’s code there. Nothing on your website changes without your yes.</NoteCard>}
      {pick && (
        <Section title={code ? 'Pick another repository' : 'Which repository is your website?'} line="Your agent reads it and finds the forms. Nothing on your website changes without your yes.">
          {reading ? (
            <p role="status" className="text-sm text-muted-foreground">Reading {reading}…</p>
          ) : repos === 'failed' ? (
            <NoteCard title="Your repositories didn’t load" actions={<Pill onClick={() => setRepos(null)}>Try again</Pill>}>GitHub didn’t answer just now.</NoteCard>
          ) : (
            <div className="rounded-3xl border border-foreground/[0.1] px-4 pb-3 pt-1.5">
              <SearchableOptionList query={query} onQueryChange={setQuery} loading={repos === null} options={options} selectedId={code?.repo ?? null} onSelect={(r) => void connect(r)} emptyMessage={repos === null ? 'Loading your repositories…' : 'No repository matches.'} placeholder="Search repositories" />
            </div>
          )}
          {code && !reading && <div><Pill size="sm" variant="ghost" onClick={() => setPicking(false)}>Keep this one</Pill></div>}
        </Section>
      )}
      {code && !picking && (
        <Section title="What your agent found in the code">
          <Rows>
            <Row icon={GitPullRequest} title={`${code.repo} on GitHub`} line={code.about}>{view.canChange && !change && <Pill size="sm" variant="secondary" disabled={!view.github} onClick={() => setPicking(true)}>Pick another</Pill>}</Row>
            {code.forms.map((f) => (
              <Row key={f.path} icon={FileText} title={f.name} line={f.line}>
                {f.state === 'connected' ? <Dot tone="good">Connected</Dot> : f.state === 'next' ? <Dot tone="idle">Waiting</Dot> : f.state === 'open' ? change?.prUrl && <Pill size="sm" variant="ghost" onClick={() => void openExternalUrl(change.prUrl!)}>See it on GitHub</Pill> : mayChange(view) && <Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => void act({ do: 'connect_code', path: f.path })}>Connect it</Pill>}
              </Row>
            ))}
            {!code.forms.length && <Row icon={FileText} title="No form in the code" line="If your form is made with another tool, paste a link there instead." />}
          </Rows>
          {!code.yours && <p className="text-[13px] text-muted-foreground">Someone else connected this code with their GitHub. Its changes are theirs to start.</p>}
        </Section>
      )}
      {code && !picking && <BookingSection view={view} act={act} busy={busy} onCalendar={onCalendar} />}
    </>
  )
}

'use client'

/** Website › Chat: who answers, what from, what waits, who hears about it, and how it looks. Every change saves by itself. */
import { useId, useState, type ReactNode } from 'react'
import { CalendarDays, Clock, Contact, FileText, Gauge, History, Lightbulb, Plus, Users, X, type LucideIcon } from 'lucide-react'
import { NoteCard, Pill, Rows, Section, StepHead } from '@/components/keep-website/parts'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { shortHoursWords } from '@/lib/site-chat/hours'
import type { SetupView } from '@/lib/site-chat/setup'
import type { Answers, Look } from '@/lib/site-chat/types'
import { cn } from '@/lib/utils'
import { LookPreview } from './look-preview'
import type { SetupAct } from './use-setup'

type Site = NonNullable<SetupView['site']>
export interface ChatStepProps {
  setup: SetupView
  site: Site
  act: SetupAct
  busy: string | null
  go: (step: 'home' | 'chat' | 'try' | 'line') => void
}

const and = (names: string[]) => (names.length < 2 ? (names[0] ?? 'Nobody') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** A row that opens under itself to be changed. */
function Setting({ icon: Icon, title, line, children, open, control }: { icon: LucideIcon; title: string; line: string; children?: ReactNode; open?: boolean; control: ReactNode }) {
  return (
    <li className="px-4 py-2.5">
      <div className="flex min-h-[38px] flex-wrap items-center gap-x-3.5 gap-y-1.5">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <div className="min-w-[150px] flex-1 leading-5">
          <p className="break-words text-sm font-medium">{title}</p>
          <p className="break-words text-[13px] leading-[18px] text-muted-foreground">{line}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center">{control}</div>
      </div>
      {open && <div className="flex flex-col gap-3 pb-1.5 pl-[30px] pt-3">{children}</div>}
    </li>
  )
}

export function SetupStep({ setup, site, act, busy, go }: ChatStepProps) {
  const { agent } = setup
  const [open, setOpen] = useState<'pages' | 'notes' | 'people' | 'hours' | 'look' | null>(null)
  const [phone, setPhone] = useState(false)
  const [look, setLook] = useState<Look | null>(null)
  const toggle = (what: NonNullable<typeof open>) => () => {
    setLook(what === 'look' && open !== 'look' ? site.look : null)
    setOpen((now) => (now === what ? null : what))
  }
  const change = (what: NonNullable<typeof open>, label: string, subject: string) => (
    <Pill size="sm" variant="ghost" aria-expanded={open === what} aria-label={`${open === what ? 'Close' : label}: ${subject}`} onClick={toggle(what)}>
      {open === what ? 'Close' : label}
    </Pill>
  )
  const save = (more: Omit<Extract<Parameters<SetupAct>[0], { do: 'save' }>, 'do'>) => act({ do: 'save', ...more })
  const people = site.answers === 'people'
  const notes = site.notes.split('\n').filter((l) => l.trim()).length
  const told = site.tell.filter((p) => p.on).map((p) => p.name)
  return (
    <>
      <StepHead title="Chat with people on your website">It’s set up from what {agent} already knows. Change what you like.</StepHead>
      <div className="grid gap-x-[26px] gap-y-8 @[680px]:grid-cols-[minmax(0,1fr)_304px]">
        <div className="flex min-w-0 flex-col gap-8">
          <Section title="Who answers first">
            <WhoAnswers value={site.answers} agent={agent} onChange={(answers) => void save({ answers })} />
          </Section>

          {!people && (
            <Section title={`What ${agent} answers from`}>
              <Rows>
                <Setting icon={FileText} title="Your website" line={site.pages.length ? `${site.pages.length} ${site.pages.length === 1 ? 'page' : 'pages'}. It reads them again when they change.` : 'It hasn’t been read yet.'} open={open === 'pages'} control={change('pages', 'See pages', 'your website')}>
                  <ul className="flex flex-col gap-1.5 text-[13px]">
                    {site.pages.map((p) => (
                      <li key={p.url}>
                        <a href={p.url} target="_blank" rel="noreferrer" className="break-words underline-offset-2 hover:underline">{p.title}</a>
                      </li>
                    ))}
                  </ul>
                  <div><Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => void act({ do: 'read' })}>{busy === 'read' ? 'Reading…' : 'Read it again now'}</Pill></div>
                </Setting>
                <Setting icon={Lightbulb} title="What you’ve written for customers" line={notes ? `${notes} ${notes === 1 ? 'note' : 'notes'}` : 'Nothing yet. Parking, how far you deliver, what you charge.'} open={open === 'notes'} control={change('notes', notes ? 'Edit' : 'Write', 'what you’ve written for customers')}>
                  <Notes start={site.notes} busy={busy === 'notes'} onSave={(v) => void act({ do: 'notes', notes: v }).then((ok) => ok && setOpen(null))} />
                </Setting>
                <Setting icon={CalendarDays} title="Your free times" line="It offers times, and you say yes to each one" control={<Switch aria-label="Offer your free times" checked={site.offerTimes} onCheckedChange={(offerTimes) => void save({ offerTimes })} />} />
              </Rows>
            </Section>
          )}

          {!people && (
            <Section title="What always waits for you">
              <Waits list={site.waits} onSave={(waits) => void save({ waits })} />
            </Section>
          )}

          <Section title="How you hear about it">
            <Rows>
              <Setting icon={Users} title={and(told)} line="On the computer and the iPhone. Whoever answers first has it." open={open === 'people'} control={change('people', 'Change', 'who hears about it')}>
                {site.tell.map((p) => (
                  <label key={p.id} className="flex items-center gap-2.5 text-sm">
                    <Checkbox checked={p.on} disabled={p.on && told.length === 1} onCheckedChange={(on) => void save({ tell: site.tell.filter((x) => (x.id === p.id ? on === true : x.on)).map((x) => x.id) })} />
                    {p.name}
                  </label>
                ))}
              </Setting>
              <Setting icon={Clock} title={site.hoursWords} line="Outside these, people leave a name and you see it in the morning" open={open === 'hours'} control={change('hours', 'Change', 'your hours')}>
                <HoursForm start={site.hours} busy={busy === 'save'} onSave={(hours) => void save({ hours }).then((ok) => ok && setOpen(null))} />
              </Setting>
              <Setting
                icon={Contact}
                title="Ask for a name and an email or phone"
                line={people || site.askContact === 'always' ? 'So you can answer after they leave' : 'When you’re needed, so you can answer after they leave'}
                control={
                  people ? (
                    <span className="text-[13px] text-muted-foreground">Always</span>
                  ) : (
                    <Select value={site.askContact} onValueChange={(v) => void save({ askContact: v as Site['askContact'] })}>
                      <SelectTrigger aria-label="When to ask for a name" className="h-7 w-auto gap-1.5 rounded-full border-0 bg-foreground/[0.06] px-3 text-[13px] shadow-none"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="needed">When needed</SelectItem><SelectItem value="always">Always</SelectItem></SelectContent>
                    </Select>
                  )
                }
              />
              <Setting
                icon={History}
                title="Chats without a name"
                line="Deleted after this long. One with a name stays with its contact."
                control={
                  <Select value={String(site.keepDays)} onValueChange={(v) => void save({ keepDays: Number(v) })}>
                    <SelectTrigger aria-label="How long chats without a name are kept" className="h-7 w-auto gap-1.5 rounded-full border-0 bg-foreground/[0.06] px-3 text-[13px] shadow-none"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[...new Set([30, 90, 180, 365, site.keepDays])].sort((a, b) => a - b).map((d) => <SelectItem key={d} value={String(d)}>{d === 365 ? '1 year' : `${d} days`}</SelectItem>)}
                    </SelectContent>
                  </Select>
                }
              />
              {!people && (
                <Setting
                  icon={Gauge}
                  title={`Answers ${agent} can give in a day`}
                  line="After that, people leave a message and you answer."
                  control={
                    <Select value={String(site.agentDailyCap)} onValueChange={(v) => void save({ agentDailyCap: Number(v) })}>
                      <SelectTrigger aria-label="Answers a day" className="h-7 w-auto gap-1.5 rounded-full border-0 bg-foreground/[0.06] px-3 text-[13px] shadow-none"><SelectValue /></SelectTrigger>
                      <SelectContent>{[...new Set([100, 300, 600, 1000, site.agentDailyCap])].sort((a, b) => a - b).map((n) => <SelectItem key={n} value={String(n)}>{n.toLocaleString('en-US')}</SelectItem>)}</SelectContent>
                    </Select>
                  }
                />
              )}
            </Rows>
          </Section>
        </div>

        <aside aria-label="How it looks" className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold leading-5">How it looks</h2>
            <Pill size="sm" variant="ghost" aria-pressed={phone} onClick={() => setPhone((p) => !p)}>{phone ? 'On a computer' : 'On a phone'}</Pill>
          </div>
          <LookPreview look={look ?? site.look} people={people} hours={shortHoursWords(site.hours).replace(/^Every/, 'every')} phone={phone} />
          <p className="text-[13px] leading-[18px] text-muted-foreground">The color and name come from your website.</p>
          <Pill size="sm" variant="secondary" aria-expanded={open === 'look'} onClick={toggle('look')}>{open === 'look' ? 'Close' : 'Change the look'}</Pill>
          {open === 'look' && look && <LookForm look={look} onLook={setLook} busy={busy === 'save'} onSave={() => void save({ look: { ...look, suggestions: look.suggestions.map((s) => s.trim()).filter(Boolean), privacyUrl: look.privacyUrl?.trim() || null } }).then((ok) => ok && (setOpen(null), setLook(null)))} />}
        </aside>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {site.state === 'on' ? <Pill big onClick={() => go('home')}>Done</Pill> : <Pill big onClick={() => go('line')}>Put it on your website</Pill>}
        <Pill big variant="secondary" onClick={() => go('try')}>{site.state === 'on' ? 'Try it' : 'Try it first'}</Pill>
      </div>
    </>
  )
}

function WhoAnswers({ value, agent, onChange }: { value: Answers; agent: string; onChange: (v: Answers) => void }) {
  const name = useId()
  const options: Array<[Answers, string, string]> = [
    ['agent', agent, 'Right away, day and night. People are told it’s an AI, and can ask for a person.'],
    ['people_first', `You, then ${agent}`, `${agent} steps in when nobody has answered for a minute.`],
    ['people', 'Only people', `${agent} answers nothing. Messages wait for you.`],
  ]
  return (
    <div role="radiogroup" aria-label="Who answers first" className="flex flex-col gap-0.5 rounded-3xl border border-foreground/[0.1] p-1">
      {options.map(([id, title, line]) => (
        <label key={id} className={cn('flex cursor-pointer items-start gap-3 rounded-[18px] px-3.5 py-2.5 transition-colors hover:bg-foreground/[0.03] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring motion-reduce:transition-none', value === id && 'bg-[var(--wide-selected,#dfe9fd)] hover:bg-[var(--wide-selected,#dfe9fd)] dark:bg-[var(--wide-selected,#1c2f57)] dark:hover:bg-[var(--wide-selected,#1c2f57)]')}>
          <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} className="sr-only" />
          <span aria-hidden className={cn('mt-px grid size-[18px] shrink-0 place-items-center rounded-full border', value === id ? 'border-foreground bg-foreground' : 'border-foreground/50')}>
            {value === id && <span className="size-2 rounded-full bg-background" />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium leading-5">{title}</span>
            <span className="block text-[13px] leading-[19px] text-muted-foreground">{line}</span>
          </span>
        </label>
      ))}
    </div>
  )
}

/** What the code makes wait whatever this list says stands first, and can't be taken out. */
const ALWAYS = ['A price that isn’t written down', 'Anyone who asks for a person']
function Waits({ list, onSave }: { list: string[]; onSave: (list: string[]) => void }) {
  const [adding, setAdding] = useState<string | null>(null)
  const chip = 'inline-flex min-h-7 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3 py-1 text-[13px]'
  const add = () => {
    const v = adding?.trim()
    if (v && !list.some((w) => w.toLowerCase() === v.toLowerCase())) onSave([...list, v])
    setAdding(null)
  }
  return (
    <ul className="flex flex-wrap items-center gap-2">
      {ALWAYS.map((w) => <li key={w} className={chip}>{w}</li>)}
      {list.map((w) => (
        <li key={w} className={chip}>
          {w}
          <button type="button" aria-label={`Take out: ${w}`} onClick={() => onSave(list.filter((x) => x !== w))} className="-mr-1 grid size-5 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" /></button>
        </li>
      ))}
      <li>
        {adding === null ? (
          <Pill size="sm" variant="ghost" onClick={() => setAdding('')}><Plus />Add one</Pill>
        ) : (
          <Input autoFocus aria-label="What else waits for you" placeholder="Same-day orders" maxLength={80} value={adding} onChange={(e) => setAdding(e.target.value)} onBlur={add} onKeyDown={(e) => (e.key === 'Enter' ? add() : e.key === 'Escape' && setAdding(null))} className="h-7 w-52 rounded-full text-[13px]" />
        )}
      </li>
    </ul>
  )
}

function Notes({ start, busy, onSave }: { start: string; busy: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(start)
  return (
    <>
      <Textarea aria-label="What you’ve written for customers" value={v} maxLength={4000} onChange={(e) => setV(e.target.value)} placeholder={'Parking is behind the shop.\nWe deliver up to 15 miles.'} className="min-h-32 rounded-2xl text-sm leading-[22px]" />
      <div className="flex items-center gap-3">
        <Pill size="sm" disabled={busy || v === start} onClick={() => onSave(v)}>Save</Pill>
        <span className="text-[13px] text-muted-foreground">One thing on each line. Customers may be told any of it.</span>
      </div>
    </>
  )
}

const DAYS = [[1, 'Mon', 'Monday'], [2, 'Tue', 'Tuesday'], [3, 'Wed', 'Wednesday'], [4, 'Thu', 'Thursday'], [5, 'Fri', 'Friday'], [6, 'Sat', 'Saturday'], [0, 'Sun', 'Sunday']] as const
function HoursForm({ start, busy, onSave }: { start: Site['hours']; busy: boolean; onSave: (h: Site['hours']) => void }) {
  const [h, setH] = useState(start)
  const wrong = !h.days.length ? 'Pick at least one day.' : !(h.start < h.end) ? 'The end comes after the start.' : null
  return (
    <>
      <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5">
        {DAYS.map(([d, short, long]) => (
          <button key={d} type="button" aria-pressed={h.days.includes(d)} aria-label={long} onClick={() => setH({ ...h, days: h.days.includes(d) ? h.days.filter((x) => x !== d) : [...h.days, d] })} className="h-7 rounded-full bg-foreground/[0.06] px-2.5 text-[13px] text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background">{short}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Input type="time" aria-label="From" value={h.start} onChange={(e) => setH({ ...h, start: e.target.value })} className="h-8 w-32" />
        to
        <Input type="time" aria-label="To" value={h.end} onChange={(e) => setH({ ...h, end: e.target.value })} className="h-8 w-32" />
        <Pill size="sm" disabled={busy || !!wrong} onClick={() => onSave(h)}>Save</Pill>
      </div>
      {wrong && <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">{wrong}</p>}
    </>
  )
}

function LookForm({ look, onLook, busy, onSave }: { look: Look; onLook: (l: Look) => void; busy: boolean; onSave: () => void }) {
  const set = (more: Partial<Look>) => onLook({ ...look, ...more })
  const label = 'flex flex-col gap-1 text-[13px] font-medium'
  const badLink = !!look.privacyUrl?.trim() && !/^https:\/\/[^\s]+\.[^\s]+/.test(look.privacyUrl.trim())
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave()
      }}
      className="flex flex-col gap-3 rounded-3xl border border-foreground/[0.1] p-4"
    >
      <label className={label}>Name<Input value={look.name} maxLength={60} required onChange={(e) => set({ name: e.target.value })} className="h-8" /></label>
      <label className={label}>Button<Input value={look.label} maxLength={30} required onChange={(e) => set({ label: e.target.value })} className="h-8" /></label>
      <label className={cn(label, 'flex-row items-center justify-between')}>Color<input type="color" value={look.color} onChange={(e) => set({ color: e.target.value })} className="h-8 w-14 cursor-pointer rounded-lg border border-input bg-transparent p-1" /></label>
      <label className={label}>First words<Input value={look.greeting} maxLength={160} required onChange={(e) => set({ greeting: e.target.value })} className="h-8" /></label>
      {[0, 1, 2].map((i) => (
        <label key={i} className={label}>Question {i + 1}<Input value={look.suggestions[i] ?? ''} maxLength={60} onChange={(e) => set({ suggestions: [0, 1, 2].map((j) => (j === i ? e.target.value : (look.suggestions[j] ?? ''))) })} className="h-8" /></label>
      ))}
      <label className={label}>Your privacy page<Input type="url" value={look.privacyUrl ?? ''} maxLength={300} placeholder="https://" onChange={(e) => set({ privacyUrl: e.target.value })} className="h-8" /></label>
      {badLink && <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">That address starts with https://</p>}
      <Pill size="sm" type="submit" disabled={busy || badLink || !look.name.trim() || !look.label.trim() || !look.greeting.trim()}>Save</Pill>
    </form>
  )
}

/** Before there is anything to set up: the website is read first. */
export function SetupStart({ setup, failed, onRetry }: { setup: SetupView | null; failed: boolean; onRetry: () => void }) {
  if (failed) return <NoteCard title="The chat’s setup didn’t load" actions={<Pill onClick={onRetry}>Try again</Pill>}>Nothing changed.</NoteCard>
  if (setup && !setup.website) return <NoteCard title="Add your website’s address first" >Your agent reads its pages, so the chat can answer from them.</NoteCard>
  return <p role="status" className="py-10 text-center text-sm text-muted-foreground">{setup?.agent ?? 'Your agent'} is reading your website. This takes a few seconds.</p>
}

'use client'

/**
 * Bringing in the website a business has: where it is, reading it, choosing
 * what comes over. The old website is shown as itself, in a frame that can run
 * nothing, or as a line when it won't be framed. It is never changed.
 */
import * as React from 'react'
import { Check, Circle, Globe, X } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Input } from '@/components/ui/input'
import { openHomeThread } from '@/lib/chat/home-thread-client'
import type { OldAction, OldFoundView, OldView } from '@/lib/sites/old/types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { AskCard, NoteCard, Pill, clock, when } from './parts'

type Act = (action: OldAction) => Promise<boolean>
interface Props {
  old: OldView | null
  act: Act
  busy: boolean
  canChange: boolean
  inFront: boolean
  narrow: boolean
  /** Back to the page before: nothing was looked at yet. */
  onClose: () => void
  onFresh: () => void
  /** A photo of the old website while they choose. */
  photo: (id: string) => string
  onFiles: (files: File[]) => Promise<void>
}

/** The old website itself, small: it runs nothing here, and a press on it does nothing. */
export function OldFrame({ url, frame, height, width = 1232, className }: { url: string; frame: boolean; height?: number; width?: number; className?: string }) {
  const box = React.useRef<HTMLDivElement>(null)
  const [room, setRoom] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setRoom(el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const scale = room / width
  const tall = height ?? Math.round(room * 1.25)
  return (
    <div ref={box} data-old-frame="" className={cn('relative w-full overflow-hidden rounded-xl border border-foreground/[0.1] bg-white', className)} style={{ height: tall }}>
      {frame && url.startsWith('https:') ? (
        room > 0 && <iframe title="Your old website" src={url} sandbox="" referrerPolicy="no-referrer" loading="lazy" tabIndex={-1} className="pointer-events-none absolute left-0 top-0 origin-top-left border-0" style={{ width, height: tall / scale, transform: `scale(${scale})` }} />
      ) : (
        <div className="grid h-full place-items-center bg-foreground/[0.03] p-4 text-center text-[13px] text-muted-foreground">
          <span className="flex flex-col items-center gap-2">
            <Globe aria-hidden className="size-5" strokeWidth={1.5} />
            It can’t be shown here
          </span>
        </div>
      )}
    </div>
  )
}

function Point({ no = false, children }: { no?: boolean; children: React.ReactNode }) {
  const Icon = no ? X : Check
  return (
    <li className="flex gap-2.5 text-sm leading-[22px]">
      <Icon aria-label={no ? 'No' : 'Yes'} className={cn('mt-1 size-3.5 shrink-0', no ? 'text-muted-foreground' : 'text-emerald-700 dark:text-emerald-400')} />
      <span className={cn(no && 'text-muted-foreground')}>{children}</span>
    </li>
  )
}

const TOOLS = ['WordPress', 'Shopify', 'Webflow', 'Wix'] as const
const keepMine = (tool: string | null, host: string) => openHomeThread({ text: `Keep my website ${host}${tool ? ` on ${tool}` : ''}, and help me connect it so you can change it for me.` })

/** "14 pages and a blog, made with WordPress. The front page doesn't fit a phone…" */
function aboutIt({ look }: OldView): string {
  const pages = `${look.pages} ${look.pages === 1 ? 'page' : 'pages'}${look.posts ? ' and a blog' : ''}`
  const wrong = [look.fitsPhone ? '' : 'The front page doesn’t fit a phone', look.year ? `${look.fitsPhone ? 'The' : 'the'} last change looks to be from ${look.year}` : ''].filter(Boolean).join(', and ')
  return `${pages}${look.madeWith ? `, made with ${look.madeWith}` : ''}.${wrong ? ` ${wrong}.` : ''}`
}

function Have({ old, act, busy: working, canChange, onClose }: Props) {
  const busy = working || !canChange
  const [url, setUrl] = React.useState(old?.host ?? '')
  React.useEffect(() => {
    if (old) setUrl(old.host)
  }, [old])
  const card = 'flex min-w-0 flex-1 basis-[260px] flex-col gap-3 rounded-3xl border border-foreground/[0.1] px-5 py-[18px]'
  return (
    <div className="flex flex-col gap-5">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (url.trim()) void act({ do: 'look', url: url.trim() })
        }}
      >
        <label htmlFor="old-website" className="text-sm font-medium">Where is your website?</label>
        <div className="flex flex-wrap gap-2">
          <Input id="old-website" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="yourshop.com" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={2048} className="h-9 min-w-[200px] flex-1" />
          <Pill type="submit" variant={old ? 'secondary' : 'default'} disabled={busy || !url.trim()}>{working ? 'Looking…' : old ? 'Look again' : 'Look at it'}</Pill>
          {!old && <Pill type="button" variant="ghost" onClick={onClose}>Not now</Pill>}
        </div>
      </form>
      {old && (
        <>
          <section aria-label="Your website" className="flex flex-wrap items-center gap-[18px] rounded-3xl border border-foreground/[0.1] p-3.5">
            <OldFrame url={old.url} frame={old.look.frame} height={140} className="w-[208px] shrink-0" />
            <div className="min-w-[200px] flex-1">
              <h2 className="break-words text-base font-semibold leading-6">{old.look.name}</h2>
              <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{aboutIt(old)}</p>
            </div>
          </section>
          <div className="flex flex-wrap items-stretch gap-4">
            <section className={card}>
              <h2 className="text-base font-semibold leading-6">Keep it, and connect it</h2>
              <p className="text-sm leading-[22px] text-muted-foreground">Your website stays where it is. The people it brings in come here.</p>
              <ul className="flex flex-1 flex-col gap-1.5">
                <Point>Its look, checkout, bookings and blog stay as they are</Point>
                <Point>What people send with its form lands in Leads, once you connect the mailbox it goes to</Point>
                <Point>Your agent can change words and prices, once you sign in{old.look.madeWith ? ` to ${old.look.madeWith}` : ''}</Point>
                {!old.look.fitsPhone && <Point no>It won’t fit a phone unless its design changes there</Point>}
              </ul>
              <Pill variant="secondary" className="self-start" onClick={() => keepMine(old.look.madeWith, old.host)}>Keep mine</Pill>
            </section>
            <section className={card}>
              <h2 className="text-base font-semibold leading-6">Get a new one from us</h2>
              <p className="text-sm leading-[22px] text-muted-foreground">Your agent reads the old one and makes a new website here.</p>
              <ul className="flex flex-1 flex-col gap-1.5">
                <Point>Your words, photos, prices and hours come over</Point>
                <Point>It fits a phone, and has a form and a Book page</Point>
                <Point>The old one stays online until you move your address</Point>
                <Point no>Checkout, member pages and the blog don’t come over</Point>
              </ul>
              <Pill variant="secondary" className="self-start" disabled={busy} onClick={() => void act({ do: 'read' })}>Make a new one</Pill>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

function Reading({ old, act, busy, canChange, inFront, narrow }: Props) {
  const v = old!
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Your agent is reading your website" className="flex items-center gap-4 rounded-3xl border border-foreground/[0.1] px-[18px] py-3.5">
        <AgentOrb state="working" size={40} watched={inFront} />
        <div className="min-w-0 flex-1" role="status">
          <h2 className="text-base font-medium leading-6">{v.read < v.total ? 'Reading your website' : 'Sorting what it found'}</h2>
          <p className="text-sm leading-[22px] text-muted-foreground">{v.read} of {v.total} pages. It only looks, and nothing changes on your website.</p>
        </div>
        {canChange && <Pill size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: 'stop' })}>Stop</Pill>}
      </section>
      <div className={cn('flex gap-6', narrow && 'flex-col')}>
        {!narrow && <OldFrame url={v.url} frame={v.look.frame} className="w-[46%] shrink-0 self-start" />}
        <section className="min-w-0 flex-1">
          <h2 className="pb-1.5 text-sm font-semibold">What it has read</h2>
          <ul>
            {v.pages.map((p, i) => (
              <li key={i} className={cn('flex min-h-9 items-center gap-2.5 border-t border-foreground/[0.08] text-sm', !p.done && 'text-muted-foreground')}>
                {p.done ? <Check aria-label="Read" className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" /> : <Circle aria-label="Not yet" className="size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                <span className="max-w-[45%] shrink-0 truncate text-[13px] text-muted-foreground">{p.line}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

/** A black box with a tick: comes over, or doesn't. */
function Tick({ on, label, disabled, onChange, className }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void; className?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={cn('relative grid size-5 shrink-0 place-items-center rounded-md border transition-colors before:absolute before:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60', on ? 'border-foreground bg-foreground text-background' : 'border-foreground/40 bg-background', className)}>
      {on && <Check aria-hidden className="size-3.5" strokeWidth={2.5} />}
    </button>
  )
}

const PROVEN: Record<string, string> = { google: 'Yours, checked with Google', builder: 'Yours, you signed in to it', email: 'Yours, checked by email' }

/** What comes over: the same list on the Website page and on the owner's phone. A press shows at once and is saved behind it. */
export function OldChoices({ old, act, canChange, photo, compact = false }: { old: { found: OldFoundView; host: string }; act: Act; canChange: boolean; photo: (id: string) => string; compact?: boolean }) {
  // What was pressed and not yet read back.
  const [pressed, setPressed] = React.useState<Record<string, boolean | number>>({})
  const found = old.found
  const press = async (key: string, value: boolean | number, action: OldAction) => {
    setPressed((p) => ({ ...p, [key]: value }))
    await act(action)
    setPressed(({ [key]: _, ...rest }) => rest)
  }
  const on = (id: string, was: boolean) => (typeof pressed[id] === 'boolean' ? (pressed[id] as boolean) : was)
  const section = (title: string, children: React.ReactNode, right?: React.ReactNode) => (
    <section aria-label={title}>
      <h2 className="flex items-center gap-2 pb-2 text-sm font-semibold">{title}{right}</h2>
      {children}
    </section>
  )
  const rows = (kinds: string[]) => (
    <ul>
      {found.items.filter((i) => kinds.includes(i.kind)).map((i) => (
        <li key={i.id} className="flex min-h-[59px] items-center gap-3 border-t border-foreground/[0.08] py-2.5">
          <Tick on={on(i.id, i.on)} label={i.title} disabled={!canChange} onChange={(v) => void press(i.id, v, { do: 'tick', item: i.id, on: v })} />
          <div className={cn('min-w-0 flex-1 text-sm leading-5', !on(i.id, i.on) && 'text-muted-foreground')}>
            <p className="break-words font-medium">{i.title}</p>
            <p className="line-clamp-2 break-words text-muted-foreground">{i.line}</p>
          </div>
          {!compact && <span className="max-w-[26%] shrink-0 truncate max-md:hidden text-[13px] text-muted-foreground">{i.where}</span>}
        </li>
      ))}
    </ul>
  )
  const has = (...kinds: string[]) => found.items.some((i) => kinds.includes(i.kind))
  const stock = found.photos.filter((p) => p.why === 'stock').length
  return (
    <div className="flex flex-col gap-7">
      {!!found.questions.length &&
        section(
          'Which one is right?',
          <ul>
            {found.questions.map((q) => {
              const pick = typeof pressed[q.id] === 'number' ? (pressed[q.id] as number) : q.pick
              return (
                <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-foreground/[0.08] py-2.5">
                  <div className="min-w-[200px] flex-1 text-sm leading-5">
                    <p className="break-words font-medium">{q.title}</p>
                    <p className="break-words text-muted-foreground">{q.line}</p>
                  </div>
                  <div role="radiogroup" aria-label={q.title} className="flex min-h-8 shrink-0 items-center rounded-full bg-foreground/[0.06] p-0.5">
                    {q.options.map((o, n) => (
                      <button key={n} type="button" role="radio" aria-checked={pick === n} disabled={!canChange} onClick={() => void press(q.id, n, { do: 'answer', question: q.id, pick: n })} className="min-h-7 rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-background aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-sm">
                        {o.text}
                      </button>
                    ))}
                  </div>
                </li>
              )
            })}
          </ul>,
          <span className="font-normal text-muted-foreground">{found.questions.length === 1 ? 'This one didn’t match' : `These ${found.questions.length} didn’t match`}</span>,
        )}
      {has('words', 'questions', 'reviews') && section('Words', rows(['words', 'questions', 'reviews']))}
      {has('prices', 'places', 'links') && section('Prices and details', rows(['prices', 'places', 'links']))}
      {!!found.thin.length && (
        <NoteCard title={found.thin.length === 1 ? 'One page came through half empty' : `${found.thin.length} pages came through half empty`}>
          {found.thin.slice(0, 4).join(', ')}: mostly pictures, or a page that only shows itself in a browser. Your agent can’t read words in a picture, so tell it what they say.
        </NoteCard>
      )}
      {!!found.photos.length &&
        section(
          'Photos',
          <>
            <ul className={cn('grid gap-2.5', compact ? 'grid-cols-3' : 'grid-cols-[repeat(auto-fill,minmax(148px,1fr))]')}>
              {found.photos.map((p) => {
                const yes = on(p.id, p.on)
                const name = p.note ?? 'A photo'
                return (
                  <li key={p.id} className="relative">
                    <img src={photo(p.id)} alt={name} loading="lazy" className={cn('aspect-[4/3] w-full rounded-xl object-cover transition-opacity', !yes && 'opacity-45')} />
                    <Tick className="absolute left-2 top-2" on={yes} label={name} disabled={!canChange} onChange={(v) => void press(p.id, v, { do: 'tick', photo: p.id, on: v })} />
                    {p.why && <span className="absolute bottom-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs">{p.why === 'stock' ? 'Stock photo' : 'Logo or icon'}</span>}
                  </li>
                )
              })}
            </ul>
            {!!stock && <p className="pt-2.5 text-[13px] leading-5 text-muted-foreground">{stock === 1 ? 'One looks like a stock photo.' : `${stock} look like stock photos.`} The ones that come with a website builder can often only be used there, so they’re off. Turn one on if you have the right to use it.</p>}
          </>,
          <span className="font-normal text-muted-foreground">{found.photos.filter((p) => on(p.id, p.on)).length} of {found.photos.length}</span>,
        )}
      {!!found.left.length &&
        section(
          'What can’t come over',
          <ul>
            {found.left.map((l) => (
              <li key={l.kind} className="flex min-h-[59px] items-center gap-3 border-t border-foreground/[0.08] py-2.5">
                <div className="min-w-0 flex-1 text-sm leading-5">
                  <p className="font-medium">{l.title}</p>
                  <p className="break-words text-muted-foreground">{l.line}</p>
                </div>
                {canChange && l.kind === 'shop' && <Pill size="sm" variant="secondary" aria-pressed={!!l.done} onClick={() => void act({ do: 'shop' })}>{l.done ? 'Linked' : 'Link to my shop'}</Pill>}
                {canChange && !compact && l.kind === 'blog' && !l.done && <Pill size="sm" variant="secondary" onClick={() => void act({ do: 'blog' })}>Save to Drive</Pill>}
              </li>
            ))}
          </ul>,
        )}
    </div>
  )
}

function Found({ old, act, busy, canChange, inFront, narrow, photo }: Props) {
  const v = old!
  const found = v.found!
  const ask = canChange && (
    <AskCard
      watched={inFront}
      title="Make a new website from this?"
      note={narrow ? undefined : 'Your old website stays as it is'}
      actions={
        <>
          <Pill disabled={busy} onClick={() => void act({ do: 'make' })}>Make my new website</Pill>
          <Pill variant="ghost" disabled={busy} onClick={() => void act({ do: 'aside' })}>Not now</Pill>
        </>
      }
    >
      <p>Everything with a tick comes over. Take out what you don’t want.</p>
    </AskCard>
  )
  return (
    <div className="flex flex-col gap-6">
      {!narrow && ask}
      <div className="flex flex-wrap items-center gap-4">
        <OldFrame url={v.url} frame={v.look.frame} height={84} className="w-[124px] shrink-0" />
        <div className="min-w-[160px] flex-1 text-sm leading-[22px]">
          <p className="break-all font-medium">{v.host}</p>
          <p className="text-muted-foreground">{v.pages.length} {v.pages.length === 1 ? 'page' : 'pages'} read {when(found.readAt).replace(/^Today/, 'today')}</p>
          {v.look.pages > v.total && <p className="text-muted-foreground">It has {v.look.pages}. Your agent reads 50 at most, the ones in the menu first.</p>}
        </div>
        {v.proven && <span className="flex items-center gap-1.5 text-[13px]"><span aria-hidden className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />{PROVEN[v.proven]}</span>}
      </div>
      <OldChoices old={{ found, host: v.host }} act={act} canChange={canChange} photo={photo} />
      {narrow && ask && <div className="sticky bottom-0 -mx-4 bg-background px-4 pb-3 pt-2">{ask}</div>}
    </div>
  )
}

function Cant({ old, act, busy, canChange, inFront, onFresh, onFiles }: Props) {
  const v = old!
  const files = React.useRef<HTMLInputElement>(null)
  const [adding, setAdding] = React.useState(false)
  const down = v.state === 'down'
  const tool = v.look.madeWith && (TOOLS as readonly string[]).includes(v.look.madeWith) ? v.look.madeWith : null
  const row = (title: string, line: string, button: React.ReactNode) => (
    <li className="flex min-h-[64px] items-center gap-3 border-t border-foreground/[0.08] py-2.5">
      <div className="min-w-0 flex-1 text-sm leading-5">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{line}</p>
      </div>
      {canChange && button}
    </li>
  )
  return (
    <div className="mx-auto flex w-full max-w-[600px] flex-col items-center pb-10 pt-8 text-center">
      <AgentOrb state="needs" size={56} watched={inFront} />
      <h1 className="mt-5 text-balance font-heading text-[32px] font-light leading-[38px]">{down ? 'Your old website isn’t answering' : 'I couldn’t read your website'}</h1>
      <p className="mt-3 max-w-[440px] text-base leading-[25px] text-muted-foreground">
        {down ? (v.retryAt ? `Your agent tries again at ${clock(v.retryAt)}, and tells you when it’s back.` : 'Your agent tried for a few hours. Try it again when it’s back.') : `${v.host} keeps out visitors that aren’t people, or shows nothing without a browser. Here are three other ways.`}
      </p>
      <ul className="mt-8 w-full text-left">
        {down && row('Try now', 'It may be back already.', <Pill size="sm" disabled={busy} onClick={() => void act({ do: 'again' })}>Try now</Pill>)}
        {!down && row(tool ? `Sign in to ${tool}` : 'Let your agent in', 'Your website stays where it is, and your agent changes it there.', <Pill size="sm" onClick={() => keepMine(tool, v.host)}>Connect it</Pill>)}
        {row('Send the pages yourself', 'A PDF, web page files or text. Pictures go with your photos.', <Pill size="sm" variant="secondary" disabled={adding} onClick={() => files.current?.click()}>{adding ? 'Adding…' : 'Add files'}</Pill>)}
        {row('Start without it', 'Your agent asks what it needs to know.', <Pill size="sm" variant="secondary" disabled={busy} onClick={onFresh}>Start fresh</Pill>)}
      </ul>
      <p className="mt-6 text-[13px] text-muted-foreground">Nothing changed on your website.</p>
      <input
        ref={files}
        type="file"
        multiple
        hidden
        accept=".pdf,.html,.htm,.txt,.md,.docx,image/*"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ''
          if (!list.length) return
          setAdding(true)
          void onFiles(list).finally(() => setAdding(false))
        }}
      />
    </div>
  )
}

export function BringIn(props: Props) {
  const { old, narrow } = props
  const Screen = !old || old.state === 'looked' ? Have : old.state === 'reading' ? Reading : old.state === 'found' && old.found ? Found : Cant
  return (
    <div data-site-bring={old?.state ?? 'ask'} className={cn('flex flex-col px-[22px] pb-8 pt-4 max-md:px-4', narrow && 'min-h-full')}>
      <Screen {...props} />
    </div>
  )
}

/** "Before it goes online, show it's yours": any one of three. */
export function ProveIt({ host, act, busy }: { host: string; act: Act; busy: boolean }) {
  const [mail, setMail] = React.useState<'no' | 'address' | 'code'>('no')
  const [value, setValue] = React.useState('')
  const domain = host.replace(/^www\./, '')
  const send = async () => {
    if (mail === 'address') {
      if (await act({ do: 'send_code', email: value })) {
        setMail('code')
        setValue('')
      }
    } else if (await act({ do: 'check_code', code: value })) toast.success('Thank you. It’s yours to put online.')
  }
  return (
    <NoteCard
      title="Before it goes online, show it’s yours"
      actions={
        mail === 'no' ? (
          <>
            <Pill disabled={busy} onClick={() => void act({ do: 'proof', how: 'google' })}>Use my Google</Pill>
            <Pill variant="secondary" disabled={busy} onClick={() => setMail('address')}>Email a code</Pill>
            <Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'proof', how: 'builder' })}>I signed in to it</Pill>
          </>
        ) : (
          <form
            className="flex w-full flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <Input
              key={mail}
              autoFocus
              aria-label={mail === 'address' ? `An email address at ${domain}` : 'The code from the email'}
              placeholder={mail === 'address' ? `you@${domain}` : '6 numbers'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              inputMode={mail === 'address' ? 'email' : 'numeric'}
              autoComplete={mail === 'address' ? 'email' : 'one-time-code'}
              maxLength={254}
              className="h-9 w-[240px]"
            />
            <Pill type="submit" disabled={busy || !value.trim()}>{mail === 'address' ? 'Send the code' : 'Check it'}</Pill>
            <Pill type="button" variant="ghost" onClick={() => { setMail('no'); setValue('') }}>Another way</Pill>
          </form>
        )
      }
    >
      {mail === 'code' ? 'We sent you a code. It works for 15 minutes.' : <>Any one of these will do. It was made from <span className="break-all">{host}</span>.</>}
      {mail === 'no' && (
        <>
          {' '}Is this somebody else’s website?{' '}
          <button type="button" disabled={busy} className="underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void act({ do: 'example' })}>Use it as an example</button>, and nothing is copied from it.
        </>
      )}
    </NoteCard>
  )
}

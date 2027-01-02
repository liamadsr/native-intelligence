'use client'

/** The steps of connecting a website: its address, a link for a form tool, the test, and one of its emails. */
import * as React from 'react'
import { CircleCheck, CircleDot, Code2, Copy, FileText, Link2, Mail } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { askInChat, writeInChat } from '@/lib/chat/ask-in-chat'
import { openExternalUrl } from '@/lib/open-external'
import { toast } from '@/lib/toast'
import { LINK_MAKERS, MAKER_LABEL, PART_LABEL, type FormMailView, type FormView, type KeepView, type LinkMaker, type Part } from '@/lib/website-forms/types'
import { cn } from '@/lib/utils'
import { NoteCard, Pill, Row, Rows, Section, StepHead, Switcher, clock, shortDay, when } from './parts'
import { call, type Act } from './use-keep'

export type Step = 'home' | 'connect' | 'link' | 'test' | 'code' | 'email' | 'chat' | 'try' | 'line' | 'visitors' | 'now' | 'visits' | 'touched' | 'from' | 'counted' | 'google'
export interface StepProps {
  view: KeepView
  act: Act
  busy: string | null
  go: (step: Step, form?: string | null) => void
}

export const copyText = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => toast.success(done), () => toast.error('It didn’t copy. Select it and copy it yourself.'))

/** Where a website's address is typed. */
export function AddressForm({ act, busy, onDone, start = '', label = 'Look at it' }: { act: Act; busy: string | null; onDone?: () => void; start?: string; label?: string }) {
  const [url, setUrl] = React.useState(start)
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (url.trim()) void act({ do: 'look', url: url.trim() }).then((ok) => ok && onDone?.())
      }}
    >
      <Input aria-label="Your website’s address" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="yourwebsite.com" value={url} onChange={(e) => setUrl(e.target.value)} className="h-11 min-w-[200px] flex-1 rounded-full px-4 text-base" />
      <Pill big type="submit" disabled={!url.trim() || !!busy}>{busy === 'look' ? 'Looking…' : label}</Pill>
    </form>
  )
}

/** How each form on the website can be connected, and what can't be yet. */
export function ConnectStep({ view, act, busy, go, onGithub }: StepProps & { onGithub: () => void }) {
  const link = (maker: LinkMaker, name?: string, page?: string) => void act({ do: 'connect_link', maker, name, page }).then((done) => done?.form && go('link', done.form))
  const code = () => (view.github || view.code ? go('code') : onGithub())
  const found = (view.site?.look.forms ?? []).filter((f) => !view.forms.some((c) => c.pageUrl === f.url))
  const tools = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Pill size="sm" variant="secondary" disabled={!!busy}>Get a link</Pill>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {LINK_MAKERS.map((m) => <DropdownMenuItem key={m} onSelect={() => link(m)}>{MAKER_LABEL[m]}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <>
      <StepHead title="Connect your forms">Your website stays where it is. A copy of each entry comes here and lands in Leads.</StepHead>
      {found.length > 0 && (
        <Section title="Forms your agent found">
          <Rows>
            {found.map((f) => (
              <Row key={`${f.url}${f.tool}`} icon={f.tool ? Link2 : FileText} title={f.page ? `The form on ${f.page}` : 'A form on your website'} line={f.tool && f.tool !== 'other' ? `Made with ${MAKER_LABEL[f.tool]}. You paste a link there.` : 'Part of the page itself. Pick a way below.'}>
                {f.tool && <Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => link(f.tool!, f.page ? `The form on ${f.page}` : undefined, f.url)}>Get its link</Pill>}
              </Row>
            ))}
          </Rows>
        </Section>
      )}
      <Section title="Ways to connect one">
        <Rows>
          <Row icon={Link2} title="Paste a link" line="For Typeform, Framer, Jotform, or any tool that can send a webhook">{tools}</Row>
          <Row icon={Code2} title="Your website’s code on GitHub" line="Your agent makes the change, and it goes online on your yes">
            <Pill size="sm" variant="secondary" onClick={code}>{view.code ? 'See its forms' : view.github ? 'Pick the repository' : 'Connect GitHub'}</Pill>
          </Row>
          <Row icon={Mail} title="The emails your form sends" line="When nothing else fits. This way can miss one.">
            <Pill size="sm" variant="secondary" onClick={() => go('email')}>Show it one</Pill>
          </Row>
        </Rows>
      </Section>
    </>
  )
}

type LinkStep = React.ReactNode
const B = ({ children }: { children: React.ReactNode }) => <strong className="font-medium">{children}</strong>
const STEPS: Record<LinkMaker, { say: LinkStep[]; plain: string[]; note?: string }> = {
  typeform: {
    say: [<>Open your form and go to <B>Connect</B>, then <B>Webhooks</B>.</>, <>Press <B>Add a webhook</B>, paste the link and save it.</>, 'Turn it on. Typeform leaves a new one off.', 'Come back here and send the form once yourself.'],
    plain: ['Open the form in Typeform and go to Connect, then Webhooks.', 'Press Add a webhook, paste the link and save it.', 'Turn it on. Typeform leaves a new one off.'],
    note: 'If you don’t see Webhooks, your Typeform plan may not have it. Tell your agent, and it finds another way.',
  },
  framer: {
    say: ['Open your website in Framer and select the form.', <>On the right, press <B>Add</B> next to <B>Send To</B> and pick <B>Webhook</B>.</>, 'Paste the link and publish your website.', 'Come back here and send the form once yourself.'],
    plain: ['Open the website in Framer and select the form.', 'On the right, press Add next to Send To and pick Webhook.', 'Paste the link and publish the website.'],
  },
  jotform: {
    say: [<>Open your form and go to <B>Settings</B>, then <B>Integrations</B>.</>, <>Search for <B>Webhooks</B> and open it.</>, <>Paste the link and press <B>Complete Integration</B>.</>, 'Come back here and send the form once yourself.'],
    plain: ['Open the form in Jotform and go to Settings, then Integrations.', 'Search for Webhooks and open it.', 'Paste the link and press Complete Integration.'],
  },
  other: {
    say: [<>Find <B>Webhook</B> in your form’s settings. It’s often under Integrations.</>, 'Paste the link and save it.', 'Come back here and send the form once yourself.'],
    plain: ['Find Webhook in the form’s settings. It’s often under Integrations.', 'Paste the link and save it.'],
    note: 'If your tool has no webhooks, tell your agent, and it finds another way.',
  },
}

export function LinkStep({ form, act, go }: StepProps & { form: FormView }) {
  const [link, setLink] = React.useState<string | null>(null)
  const [missing, setMissing] = React.useState(false)
  const maker = form.maker as LinkMaker
  const steps = STEPS[maker] ?? STEPS.other
  const load = React.useCallback(() => {
    setMissing(false)
    void act({ do: 'link', form: form.id }).then((done) => (done?.link ? setLink(done.link) : setMissing(true)))
  }, [act, form.id])
  React.useEffect(load, [load])
  const came = form.lastEntryAt ?? form.test?.at ?? null
  return (
    <>
      <StepHead title="Paste a link into your form" side={!came && <Switcher label="Your form’s tool" value={maker} options={LINK_MAKERS.map((id) => ({ id, label: id === 'other' ? 'Other' : MAKER_LABEL[id] }))} onChange={(m) => void act({ do: 'maker', form: form.id, maker: m })} />}>
        Each time somebody sends the form, a copy comes here. The form itself doesn’t change.
      </StepHead>
      <section aria-label="Your link for this form" className="rounded-3xl border border-foreground/[0.1] p-5">
        <h2 className="text-[15px] font-medium">Your link for this form <span className="ml-1.5 text-[13px] font-normal text-muted-foreground">Only for this one</span></h2>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-foreground/[0.1] bg-foreground/[0.04] p-2.5 pl-4">
          <code className="min-w-0 flex-1 basis-[200px] break-all font-mono text-[13px]">{link ?? (missing ? 'The link didn’t load.' : 'One moment…')}</code>
          {missing ? <Pill size="sm" onClick={load}>Try again</Pill> : <Pill size="sm" disabled={!link} onClick={() => link && copyText(link, 'Link copied')}><Copy aria-hidden className="mr-1.5 size-3.5" />Copy the link</Pill>}
        </div>
      </section>
      <section aria-label="Steps" className="rounded-3xl border border-foreground/[0.1] px-5 py-4">
        <h2 className="text-[15px] font-medium">{maker === 'other' ? 'In your form’s tool' : `In ${MAKER_LABEL[maker]}`}</h2>
        <ol className="mt-1.5 divide-y divide-foreground/[0.08]">
          {steps.say.map((s, i) => (
            <li key={i} className="flex items-center gap-3.5 py-3 text-sm">
              <span aria-hidden className="grid size-[26px] shrink-0 place-items-center rounded-full bg-foreground/[0.06] text-[13px] font-medium">{i + 1}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        {steps.note && <p className="border-t border-foreground/[0.08] pt-3 text-[13px] leading-[18px] text-muted-foreground">{steps.note}</p>}
      </section>
      <Rows>
        {came ? (
          <Row icon={CircleCheck} tint="text-emerald-700 dark:text-emerald-400" title="It works" line={`One came through ${when(came)}`}><Pill size="sm" onClick={() => go('test', form.id)}>Check it</Pill></Row>
        ) : (
          <Row icon={CircleDot} title="Waiting for the first one" line="This page changes by itself when it arrives.">
            <Pill size="sm" variant="secondary" disabled={!link} onClick={() => link && writeInChat(`Write an email with these steps to the person who looks after my form. Show it to me before it goes.\n\n${steps.plain.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nThe link to paste: ${link}\nIt only sends form entries here. It opens nothing.`)}>Send these steps to someone</Pill>
          </Row>
        )}
      </Rows>
    </>
  )
}

const NONE = '\u0000'
function ReadRight({ form, act, busy }: { form: FormView; act: Act; busy: string | null }) {
  const test = form.test!
  const change = (part: Part, v: string) => void act({ do: 'match', form: form.id, part, question: v === NONE ? null : v })
  return (
    <Section title="Did your agent read it right?" line={`From ${test.mine ? 'the test you sent' : 'the last one that came'} through “${form.name}”`}>
      <div className="divide-y divide-foreground/[0.08] rounded-3xl border border-foreground/[0.1] px-[18px]">
        {test.read.map(({ part, value, question }) => (
          <div key={part} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm">
            <span className="w-[92px] shrink-0 text-muted-foreground">{PART_LABEL[part]}</span>
            <span className={cn('min-w-[120px] flex-1 break-words', value ? 'font-medium' : 'text-muted-foreground')}>{value ?? 'Not in this form'}</span>
            <span className="max-w-[220px] truncate text-[13px] text-muted-foreground max-sm:order-last max-sm:w-full max-sm:max-w-none max-sm:pl-[104px]">{question ? `from “${question}”` : ''}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Pill size="sm" variant="ghost" disabled={!!busy} aria-label={`Change ${PART_LABEL[part]}`}>Change</Pill>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-w-[320px]">
                {[...new Set(test.questions)].map((q) => <DropdownMenuItem key={q} onSelect={() => change(part, q)}><span className="truncate">{q}</span></DropdownMenuItem>)}
                <DropdownMenuItem onSelect={() => change(part, NONE)}>None of them</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
      </div>
    </Section>
  )
}

const LATE_MS = 5 * 60_000
export function TestStep({ view, form, act, busy, go }: StepProps & { form: FormView | null }) {
  const forms = view.forms.filter((f) => f.state !== 'stopped' && f.maker !== 'email')
  const shown = form?.test ? form : forms.find((f) => f.test && !f.checked) ?? null
  const [opened, setOpened] = React.useState<Record<string, number>>({})
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])
  const open = (f: FormView) => {
    setOpened((o) => ({ ...o, [f.id]: Date.now() }))
    void openExternalUrl(f.pageUrl ?? view.site!.url)
  }
  const arrived = (f: FormView) => !!f.test && (!opened[f.id] || Date.parse(f.test.at) >= opened[f.id] - 60_000)
  const late = forms.find((f) => opened[f.id] && !arrived(f) && now - opened[f.id] > LATE_MS)
  return (
    <>
      <StepHead title="Try it once yourself">Send each form the way a customer would. Use your own full name or email, and your agent marks it as a test.</StepHead>
      <Rows>
        {forms.map((f) => {
          const came = arrived(f)
          return (
            <Row key={f.id} icon={came ? CircleCheck : CircleDot} tint={came ? 'text-emerald-700 dark:text-emerald-400' : undefined} title={f.name} line={came ? `${f.test!.mine ? 'Your test' : 'One'} came through ${when(f.test!.at)}` : 'Waiting for yours'}>
              {f.pageUrl || view.site ? <Pill size="sm" variant={came ? 'ghost' : 'secondary'} onClick={() => open(f)}>{came ? 'Send another' : 'Open the page'}</Pill> : null}
              {came && shown?.id !== f.id && <Pill size="sm" variant="ghost" onClick={() => go('test', f.id)}>Check it</Pill>}
            </Row>
          )
        })}
        {view.booking?.on === 'site' && <Row icon={CircleCheck} tint="text-emerald-700 dark:text-emerald-400" title="The “Book a time” button" line="It opens your booking page"><Pill size="sm" variant="ghost" onClick={() => void openExternalUrl(view.booking!.url)}>Look at it</Pill></Row>}
      </Rows>
      {late && (
        <NoteCard warn title={`Nothing from “${late.name}” yet`} actions={<Pill onClick={() => askInChat(`I sent “${late.name}” and it didn’t come`)}>Tell your agent</Pill>}>
          You opened the page at {clock(new Date(opened[late.id]).toISOString())}. If you sent the form, the link may not be saved or turned on yet.
        </NoteCard>
      )}
      {shown && <ReadRight form={shown} act={act} busy={busy} />}
      <div className="flex flex-wrap gap-2">
        {shown && <Pill big disabled={!!busy} onClick={() => void act({ do: 'looks_right', form: shown.id }).then((ok) => ok && go('home'))}>Looks right</Pill>}
        <Pill big variant="ghost" onClick={() => go('home')}>Finish later</Pill>
      </div>
    </>
  )
}

type Mails = { mailbox: { address: string | null; provider: string } | null; mails: FormMailView[] }
const MAIL_URL = '/api/account/website/keep/emails'
export function EmailStep({ act, busy, go, onMailbox }: StepProps & { onMailbox: () => void }) {
  const [got, setGot] = React.useState<Mails | 'failed' | null>(null)
  const [picked, setPicked] = React.useState<string | null>(null)
  const [reads, setReads] = React.useState<{ id: string; text: string | null; failed?: boolean } | null>(null)
  const load = React.useCallback(() => {
    setGot(null)
    void call<Mails>(MAIL_URL).then((r) => setGot(r.ok ? r.data : 'failed'))
  }, [])
  React.useEffect(load, [load])
  React.useEffect(() => {
    if (!picked) return
    let live = true
    void call<{ reads: string | null }>(`${MAIL_URL}?read=${picked}`).then((r) => live && setReads({ id: picked, text: r.ok ? r.data.reads : null, failed: !r.ok }))
    return () => {
      live = false
    }
  }, [picked])
  const read = reads?.id === picked ? reads : null
  return (
    <>
      <StepHead title="Use the emails your form sends">Show your agent one email from the form, and it looks for more like it.</StepHead>
      {got === 'failed' ? (
        <NoteCard title="Your emails didn’t load" actions={<Pill onClick={load}>Try again</Pill>}>Nothing changed.</NoteCard>
      ) : !got ? (
        <p role="status" className="text-sm text-muted-foreground">Looking through your email…</p>
      ) : !got.mailbox ? (
        <NoteCard title="Connect your email first" actions={<Pill onClick={onMailbox}>Connect email</Pill>}>It’s the mailbox your form writes to.</NoteCard>
      ) : (
        <>
          <Rows><Row icon={Mail} title={got.mailbox.address ?? 'Your email'} line="Your agent looks here"><Pill size="sm" variant="secondary" onClick={onMailbox}>Use another</Pill></Row></Rows>
          {got.mails.length ? (
            <Section title="Which one came from your form?">
              <div role="radiogroup" aria-label="Which one came from your form?" className="divide-y divide-foreground/[0.08] overflow-hidden rounded-3xl border border-foreground/[0.1]">
                {got.mails.map((m) => (
                  <label key={m.id} className="flex cursor-pointer items-center gap-3.5 px-4 py-2.5 has-[:checked]:bg-foreground/[0.04]">
                    <input type="radio" name="form-mail" className="size-4 shrink-0 accent-foreground" checked={picked === m.id} onChange={() => setPicked(m.id)} />
                    <span className="min-w-0 flex-1 text-sm leading-5"><span className="block truncate font-medium">{m.subject}</span><span className="block truncate text-[13px] text-muted-foreground">{m.line}</span></span>
                    <span className="shrink-0 text-[13px] text-muted-foreground">{shortDay(m.at)}</span>
                  </label>
                ))}
              </div>
            </Section>
          ) : (
            <NoteCard title="No email here looks like a form’s">Send your form once, wait for its email, then open this page again.</NoteCard>
          )}
          {picked && <NoteCard title="What your agent reads in it">{!read ? 'Reading it…' : read.failed ? 'It didn’t load. Pick it again.' : read.text ?? 'No name with an email or phone number. Pick another one.'}</NoteCard>}
          <NoteCard warn>This way can miss one. An email that lands in spam doesn’t count, and neither does one with a new subject line.</NoteCard>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Pill big disabled={!picked || !read?.text || !!busy} onClick={() => picked && void act({ do: 'use_email', message: picked }).then((ok) => ok && go('home'))}>Use this email</Pill>
        <Pill big variant="ghost" onClick={() => go('connect')}>Not now</Pill>
      </div>
    </>
  )
}

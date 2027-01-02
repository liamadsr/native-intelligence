'use client'

/** Website › Chat › Try it: the real chat, for its owner alone. What it answered stands beside it, to be put right. */
import { useEffect, useRef, useState } from 'react'
import { CircleCheck, CircleHelp } from 'lucide-react'
import { Pill, StepHead } from '@/components/keep-website/parts'
import { Textarea } from '@/components/ui/textarea'
import type { ChatStepProps } from './setup-step'

interface Tried {
  id: number
  by: string
  text: string
  source?: { title: string; url: string }
  asked?: string
}
const ASKS = ['Where do I park?', 'Do you come on Sunday?', 'Can I get a discount?', 'I want my money back']
const short = (v: string, max = 72) => (v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v)

export function TryStep({ setup, site, act, busy, go }: ChatStepProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [tried, setTried] = useState<Tried[]>([])
  const [fixing, setFixing] = useState<number | null>(null)
  const [fixed, setFixed] = useState<ReadonlySet<number>>(new Set())
  const [words, setWords] = useState('')
  const now = useRef(site)
  now.current = site
  const say = (m: object) => frame.current?.contentWindow?.postMessage(m, window.location.origin)
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== window.location.origin || !e.data) return
      if (e.data.ni === 'ready') say({ ni: 'start', trial: true, pass: now.current.trial, at: { page: setup.website, title: 'Your website' }, shown: true })
      else if (e.data.ni === 'pass') say({ ni: 'pass', pass: now.current.trial })
      else if (e.data.ni === 'tried' && Array.isArray(e.data.messages)) setTried(e.data.messages as Tried[])
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [setup.website])

  const answers = tried.filter((m) => m.by === 'agent' && (m.source || m.asked))
  const save = async (m: Tried) => {
    const question = tried.filter((o) => o.by === 'visitor' && o.id < m.id).at(-1)?.text.replace(/\s+/g, ' ').trim()
    const line = `${question ? `If asked “${short(question, 160)}”: ` : ''}${words.trim().replace(/\s*\n\s*/g, ' ')}`
    if (!(await act({ do: 'notes', notes: [site.notes.trim(), line].filter(Boolean).join('\n') }))) return
    setFixed((now) => new Set([...now, m.id]))
    setFixing(null)
    setWords('')
  }
  return (
    <div className="grid gap-x-[26px] gap-y-8 @[680px]:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-5">
        <StepHead title="Ask it what customers ask">This is the real chat, and only you can see it. Nothing here goes in Leads.</StepHead>
        {answers.length > 0 && (
          <ul aria-label="What it answered" className="divide-y divide-foreground/[0.08] rounded-3xl border border-foreground/[0.1]">
            {answers.map((m) => (
              <li key={m.id} className="px-4 py-2.5">
                <div className="flex items-center gap-3.5">
                  {m.asked ? <CircleHelp aria-hidden className="size-4 shrink-0 text-amber-700 dark:text-amber-400" /> : <CircleCheck aria-hidden className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />}
                  <div className="min-w-0 flex-1 leading-5">
                    <p className="break-words text-sm font-medium">{m.asked ? `It asked you: ${short(m.asked)}` : short(m.text)}</p>
                    <p className="text-[13px] text-muted-foreground">{fixed.has(m.id) ? 'Saved. It uses your words from now on.' : m.asked ? 'This waits for you' : `From your ${m.source!.title} page`}</p>
                  </div>
                  <Pill size="sm" variant="ghost" aria-expanded={fixing === m.id} onClick={() => (setFixing(fixing === m.id ? null : m.id), setWords(''))}>{fixing === m.id ? 'Close' : m.asked ? 'It can decide' : 'That’s wrong'}</Pill>
                </div>
                {fixing === m.id && (
                  <div className="flex flex-col gap-2 pb-1 pl-[30px] pt-2.5">
                    <Textarea autoFocus aria-label={m.asked ? 'What it may say' : 'The right answer'} placeholder={m.asked ? 'What may it say?' : 'What’s the right answer?'} value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} className="min-h-16 rounded-2xl text-sm" />
                    <div className="flex flex-wrap items-center gap-3">
                      <Pill size="sm" disabled={!words.trim() || !!busy} onClick={() => void save(m)}>Save</Pill>
                      {m.asked && <span className="min-w-0 flex-1 text-[13px] text-muted-foreground">If it’s on your list of what always waits, take it out there too.</span>}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2.5">
          <h2 className="text-sm font-semibold leading-5">Not sure what to ask?</h2>
          <div className="flex flex-wrap gap-2">
            {[...site.look.suggestions, ...ASKS].slice(0, 5).map((q) => <Pill key={q} size="sm" variant="secondary" onClick={() => say({ ni: 'say', text: q })}>{q}</Pill>)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {site.state !== 'on' && <Pill big onClick={() => go('line')}>Put it on your website</Pill>}
          <Pill big variant="ghost" onClick={() => go('chat')}>Back to setup</Pill>
          {tried.length > 0 && <Pill variant="ghost" onClick={() => (say({ ni: 'fresh' }), setTried([]), setFixing(null))}>Start over</Pill>}
        </div>
      </div>
      <iframe ref={frame} title={`${site.look.name}, the chat`} src={`/site-chat/${site.key}`} className="h-[620px] w-full rounded-[22px] border border-black/10 bg-white shadow-[0_12px_32px_rgba(0,0,0,0.14)] [color-scheme:light]" />
    </div>
  )
}

'use client'

import * as React from 'react'
import { Pill } from '@/components/my-website/parts'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const REASONS = [
  ['pretends', 'It pretends to be someone else'],
  ['money', 'It asks for money or a password'],
  ['false', 'What it says isn’t true'],
  ['other', 'Something else'],
] as const

export function ReportForm({ site }: { site: string | null }) {
  const [state, setState] = React.useState<'open' | 'sending' | 'sent'>('open')
  const [wrong, setWrong] = React.useState<string | null>(null)
  if (!site || state === 'sent')
    return (
      <div role="status">
        <h1 className="font-heading text-[28px] font-light leading-9">{site ? 'Thanks, we have it.' : 'Which page is it?'}</h1>
        <p className="mt-2 text-sm leading-[22px] text-muted-foreground">{site ? 'We look at every report, and take a website offline when it breaks our rules.' : 'Open the page again and press “Report this page” at the bottom of it.'}</p>
      </div>
    )
  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setWrong(null)
    setState('sending')
    const res = await fetch('/api/sites/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ site, reason: form.get('reason'), words: form.get('words'), contact: form.get('contact') }) }).catch(() => null)
    if (res?.ok) return setState('sent')
    setWrong(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t send. Try again.')
    setState('open')
  }
  return (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-5">
      <h1 className="font-heading text-[28px] font-light leading-9">What’s wrong with it?</h1>
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">What’s wrong with it?</legend>
        {REASONS.map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="radio" name="reason" value={value} required className="size-4 accent-foreground" />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Tell us more, if you like
        <Textarea name="words" maxLength={1000} rows={4} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Your email, if we may ask you something
        <Input name="contact" type="email" maxLength={200} autoComplete="email" />
      </label>
      {wrong && <p role="alert" className="text-sm text-destructive">{wrong}</p>}
      <Pill type="submit" className="h-11 self-start px-6" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Send'}
      </Pill>
    </form>
  )
}

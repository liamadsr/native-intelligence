'use client'

/** Looking for a name: what each costs today, and every year after. */
import * as React from 'react'
import { Link2, TriangleAlert } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { money, SELLER, type Found, type FoundNames } from '@/lib/sites/buy/types'
import { cn } from '@/lib/utils'
import { clock, Pill } from '../parts'
import { callAddress } from './use-address'

export function FindName({ few = false, start = null, onChoose, onMine, onMore, children }: { few?: boolean; start?: string | null; onChoose: (name: string) => void; onMine: (name: string) => void; onMore?: (text: string) => void; children?: React.ReactNode }) {
  const [text, setText] = React.useState(start ?? '')
  const [got, setGot] = React.useState<FoundNames | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(true)
  const seq = React.useRef(0)
  const look = React.useCallback(async (what: string | null) => {
    const n = ++seq.current
    setBusy(true)
    const out = await callAddress<FoundNames>({ do: 'find', text: what })
    if (n !== seq.current) return
    setBusy(false)
    setError(out.ok ? null : out.error)
    if (!out.ok) return
    setGot(out.value)
    setText((now) => now || out.value.text)
  }, [])
  React.useEffect(() => {
    void look(start)
    return () => void seq.current++
  }, [look, start])
  const names = got?.names.slice(0, few ? 3 : 5) ?? []
  const asked = got?.asked && got.asked.state !== 'free' ? got.asked : null
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!text.trim()) return
          if (onMore) onMore(text.trim())
          else void look(text.trim())
        }}
      >
        <label className="min-w-[200px] flex-1 text-sm font-medium">
          <span className="mb-1.5 block">Find a name</span>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="yourshop" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={200} className="h-9 font-normal" />
        </label>
        <Pill type="submit" variant="secondary" disabled={!text.trim() || busy}>Search</Pill>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-muted-foreground">{error}</p>}
      {asked?.state === 'special' && (
        <p className="mt-3 text-sm leading-[21px]"><span className="font-medium">{asked.name} has a special price.</span> Some short names cost hundreds a year. You can buy it from {SELLER} and connect it here.</p>
      )}
      {(names.length > 0 || asked) && (
        <div role="table" aria-label="Names you can buy" aria-busy={busy} className={cn('mt-4 text-sm', busy && 'opacity-60')}>
          <div role="row" className="grid grid-cols-[minmax(0,1fr)_84px_116px_84px] gap-x-3 pb-2 text-[13px] text-muted-foreground max-md:hidden">
            <span role="columnheader">Name</span><span role="columnheader">First year</span><span role="columnheader">Each year after</span><span role="columnheader" className="sr-only">Choose</span>
          </div>
          {asked?.state === 'taken' && (
            <Line name={asked.name} muted action={<Pill size="sm" variant="ghost" onClick={() => onMine(asked.name)}>It’s mine</Pill>}>Taken</Line>
          )}
          {names.map((f) => <Line key={f.name} name={f.name} found={f} pick={f.pick} note={f.note} steep={f.steep} action={<Pill size="sm" variant={f.pick ? 'default' : 'secondary'} aria-label={`Choose ${f.name}`} onClick={() => onChoose(f.name)}>Choose</Pill>} />)}
        </div>
      )}
      {!busy && got && !names.length && <p className="mt-3 text-sm text-muted-foreground">Nothing close to it is free. Try another name.</p>}
      {busy && !got && <p className="mt-4 text-sm text-muted-foreground">Looking at names…</p>}
      {children}
      {got && <p className="mt-4 text-[13px] leading-5 text-muted-foreground">Prices from {SELLER}, today at {clock(got.at)}. You pay what {SELLER} charges. We add nothing.</p>}
    </>
  )
}

function Line({ name, found, muted, pick, note, steep, action, children }: { name: string; found?: Found; muted?: boolean; pick?: boolean; note?: string; steep?: boolean; action: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div role="row" className="grid min-h-[52px] grid-cols-[minmax(0,1fr)_84px_116px_84px] items-center gap-x-3 border-t border-foreground/[0.1] py-2 max-md:grid-cols-[minmax(0,1fr)_auto]">
      <span role="cell" className="min-w-0">
        <span className={cn('block break-all', muted ? 'text-muted-foreground' : 'font-medium')}>{name}</span>
        {pick && !note && <span className="block text-[13px] text-muted-foreground">Your agent’s pick</span>}
        {note && <span className="flex items-center gap-1 text-[13px] text-muted-foreground">{steep && <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />}{note}</span>}
        {found && <span className="block text-[13px] md:hidden"><span className="font-medium">{money(found.first)}</span>, then {money(found.renew)} a year</span>}
        {!found && <span className="block text-[13px] text-muted-foreground md:hidden">{children}</span>}
      </span>
      <span role="cell" className="font-medium max-md:hidden">{found ? money(found.first) : <span className="font-normal text-muted-foreground">{children}</span>}</span>
      <span role="cell" className="max-md:hidden">{found && money(found.renew)}</span>
      <span role="cell" className="flex justify-end">{action}</span>
    </div>
  )
}

export function HaveOne({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="flex items-center gap-3 border-t border-foreground/[0.1] pt-3">
      <Link2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 text-sm leading-5"><span className="block font-medium">I already have one</span><span className="text-[13px] text-muted-foreground">You change two lines where you bought it. It stays with that company.</span></p>
      <Pill size="sm" variant="secondary" onClick={onConnect}>Connect it</Pill>
    </div>
  )
}

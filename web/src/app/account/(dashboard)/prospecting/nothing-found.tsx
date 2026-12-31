'use client'

/** A search that found nothing: two wider ones, each a press away with its price. */
import { Globe, MapPin, Pencil, Plus, Ruler } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import type { WiderSearch } from '@/lib/prospecting/press-view'
import { dollars, type Noun } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { LINE } from './look'

export function NothingFound({
  noun,
  line,
  wider,
  cost,
  busy,
  off = false,
  onSearch,
  onChange,
  onAdd,
}: {
  noun: Noun
  line: string
  wider: WiderSearch[]
  /** null where searches cost nothing. */
  cost: number | null
  busy: boolean
  /** No search can start now. */
  off?: boolean
  onSearch: (search: WiderSearch) => void
  onChange: () => void
  onAdd: () => void
}) {
  const option = (key: string, Icon: typeof Globe, title: string, onClick: () => void, price?: string, closed = busy) => (
    <button
      key={key}
      type="button"
      disabled={closed}
      onClick={onClick}
      className={cn(
        'flex min-h-[52px] w-full items-center gap-3 rounded-2xl border bg-background px-4 py-2 text-left text-[15px] leading-[21px] outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:hover:bg-foreground/[0.07]',
        LINE,
      )}
    >
      <Icon aria-hidden strokeWidth={1.75} className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">{title}</span>
      {price && <span className="shrink-0 text-[13px] text-muted-foreground">{price}</span>}
    </button>
  )
  return (
    <div data-nothing-found="" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[560px] px-6 pb-8 pt-14">
        <AgentOrb state="resting" size={40} />
        <h2 className="mt-3 text-xl font-semibold leading-7">No {noun.many} fit all of that</h2>
        <p className="mb-5 mt-1 text-sm leading-[21px] text-muted-foreground">{line}</p>
        <div className="space-y-2">
          {wider.map((w) => option(w.text, w.place ? Ruler : MapPin, w.title, () => onSearch(w), cost === null ? 'No charge' : `About ${dollars(cost)}`, busy || off))}
          {option('change', Pencil, 'Change who to look for', onChange)}
          {option('add', Plus, `Add ${/^[aeiou]/i.test(noun.one) ? 'an' : 'a'} ${noun.one} by its website`, onAdd)}
        </div>
      </div>
    </div>
  )
}

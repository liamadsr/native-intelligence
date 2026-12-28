/**
 * How work moves through Native Intelligence, on the company brain page: from
 * the meetings, into the context, through the agents, out as shipped work, and
 * back again by two-way sync. Drawn with the full-width app's own parts (its
 * columns, thin lines and section colours: ./demo-window.tsx), so it follows
 * the theme and stays real text. Side by side with room, one under the other
 * without.
 */
import type { ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Brain,
  CalendarDays,
  CheckSquare,
  Code2,
  FileText,
  Folder,
  GitPullRequest,
  type LucideIcon,
  Megaphone,
  MessagesSquare,
  Phone,
  Plug,
  Scale,
  ScrollText,
  Sparkles,
  SlidersHorizontal,
  Users,
  Workflow,
} from 'lucide-react'
import { AsanaIcon, JiraIcon, LinearIcon } from '@/components/brand-icons'
import { Mark } from '@/components/logo'
import { cn } from '@/lib/utils'
import { WIDE_TOKENS, WINDOW_EDGE } from './demo-window'

type Section = 'drive' | 'mail' | 'team-chat' | 'actions' | 'reviews' | 'calendar' | 'contacts' | 'agents'
type Item = { label: string; icon: LucideIcon; section: Section }

const MEETINGS: Item[] = [
  { label: 'Calls', icon: Phone, section: 'calendar' },
  { label: 'Standups', icon: CalendarDays, section: 'calendar' },
  { label: 'Discussions', icon: MessagesSquare, section: 'team-chat' },
]
const CONTEXT: Item[] = [
  { label: 'Projects', icon: Folder, section: 'actions' },
  { label: 'Actions', icon: CheckSquare, section: 'actions' },
  { label: 'Decisions', icon: Scale, section: 'drive' },
  { label: 'Summaries', icon: ScrollText, section: 'calendar' },
  { label: 'Knowledge base', icon: Brain, section: 'drive' },
  { label: 'Relationships', icon: Users, section: 'contacts' },
]
const LIVE_AGENTS: Item[] = [
  { label: 'PM agent', icon: Sparkles, section: 'agents' },
  { label: 'Capture agent', icon: AudioLines, section: 'agents' },
  { label: 'Custom agents', icon: SlidersHorizontal, section: 'agents' },
]
const EXECUTION: Item[] = [
  { label: 'AI coding agents', icon: Code2, section: 'agents' },
  { label: 'MCP servers', icon: Plug, section: 'agents' },
  { label: 'Automations', icon: Workflow, section: 'agents' },
]
const SHIPPED: Item[] = [
  { label: 'Pull requests', icon: GitPullRequest, section: 'reviews' },
  { label: 'Documents', icon: FileText, section: 'drive' },
  { label: 'Updates', icon: Megaphone, section: 'mail' },
]

function Items({ items }: { items: Item[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 @3xl:grid-cols-1">
      {items.map(({ label, icon: Icon, section }) => (
        <li key={label} className="flex h-9 min-w-0 items-center gap-2 text-sm text-foreground/90 @3xl:gap-2.5 @3xl:text-[15px]">
          <Icon aria-hidden className="size-[17px] shrink-0" strokeWidth={1.75} style={{ color: `var(--section-${section})` }} />
          <span className="truncate">{label}</span>
        </li>
      ))}
    </ul>
  )
}

/** One step. `next` draws the arrow on the line to the one after it. */
function Step({ title, icon, outer, next, children }: { title: string; icon?: ReactNode; outer?: boolean; next?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'relative min-w-0 px-5 pb-7 pt-5 @3xl:px-6 @3xl:pb-8 @3xl:pt-6',
        outer ? 'bg-[var(--wide-outer)]' : 'bg-[var(--wide-main)]',
        next && 'border-b border-[var(--wide-line)] @3xl:border-b-0 @3xl:border-r',
      )}
    >
      <h3 className="mb-2 flex h-8 items-center gap-2 text-[15px] font-semibold text-foreground">
        {icon}
        {title}
      </h3>
      {children}
      {next && (
        <span
          aria-hidden
          className="absolute -bottom-3.5 left-1/2 z-10 flex size-7 -translate-x-1/2 rotate-90 items-center justify-center rounded-full bg-[var(--wide-main)] text-muted-foreground ring-1 ring-[var(--wide-line)] @3xl:-right-3.5 @3xl:bottom-auto @3xl:left-auto @3xl:top-1/2 @3xl:-translate-y-1/2 @3xl:translate-x-0 @3xl:rotate-0"
        >
          <ArrowRight className="size-3.5" />
        </span>
      )}
    </div>
  )
}

export function WorkSyncMap() {
  return (
    <figure className={cn('@container w-full text-left', WIDE_TOKENS, WINDOW_EDGE)}>
      <figcaption className="sr-only">
        Native Intelligence as the source of truth: meetings become context, agents act on it, work ships, and two-way sync brings every change back.
      </figcaption>
      <div className="grid @3xl:grid-cols-[1fr_1.15fr_1.15fr_1fr]">
        <Step title="Meetings" outer next>
          <Items items={MEETINGS} />
        </Step>
        <Step title="Context" icon={<Mark className="h-[18px]" />} next>
          <Items items={CONTEXT} />
        </Step>
        <Step title="Live agents" next>
          <Items items={LIVE_AGENTS} />
          <h4 className="mb-1 mt-4 flex h-8 items-center border-t border-[var(--wide-line)] pt-4 text-[13px] font-medium text-muted-foreground">Execution</h4>
          <Items items={EXECUTION} />
        </Step>
        <Step title="Shipped work" outer>
          <Items items={SHIPPED} />
        </Step>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--wide-line)] bg-[var(--wide-outer)] px-5 py-4 text-[15px] text-muted-foreground @3xl:px-6">
        <ArrowLeft aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">Two-way sync brings every change back.</span>
        <span className="flex shrink-0 items-center gap-3">
          <LinearIcon className="size-[18px]" />
          <JiraIcon className="size-[18px]" />
          <AsanaIcon className="size-[18px]" />
        </span>
      </div>
    </figure>
  )
}

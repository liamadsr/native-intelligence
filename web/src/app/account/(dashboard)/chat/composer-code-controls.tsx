'use client'

/**
 * What stands above the main chat's box while it talks to a coding agent
 * (composer-code.tsx), each a card in the waiting message's style
 * (queued-turn-row.tsx):
 *
 *   CodeHeldRow      a message sent while the open chat's agent works: it
 *                    goes when the turn ends.
 *   CodeNoticeCard   why nothing can be sent (a cloud environment, no Mac),
 *                    what the last send came back with (an offline Mac, an
 *                    open job: Open it), or that what is attached isn't sent.
 *                    Gone the moment it is no longer true.
 */
import { Clock, Cloud, Code, FileText, FolderGit2, Laptop, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import type { CodeBlockerKind, CodeHeldMessage, ComposerCode } from './composer-code'

const CARD = 'flex items-start gap-2 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-xs'

/**
 * A message sent while the open coding chat's agent works (composer-code.tsx
 * CodeHeldMessage; Liam, 11-20: "the same as the main chat view where we
 * don't show those as an option"): above the box, in the main chat's waiting
 * row's look (queued-turn-row.tsx). It goes when the turn ends; Send now hands
 * it to the agent mid-turn; Edit takes it back into the box. A refused send
 * says why and waits for either.
 */
export function CodeHeldRow({ held, onSendNow, onEdit }: { held: CodeHeldMessage; onSendNow: () => void; onEdit: () => void }) {
  return (
    <div className="relative px-2 pb-1" data-code-held={held.failed ? 'failed' : 'waiting'}>
      <div className={CARD}>
        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className={cn('text-muted-foreground', held.failed && 'text-destructive')} role="status" aria-live="polite">
            {held.failed ? `Not sent: ${held.failed}` : 'Sends when this turn finishes'}
          </div>
          <div className="line-clamp-3 whitespace-pre-wrap break-words text-foreground" data-code-held-text="">
            {held.text}
          </div>
          <button
            type="button"
            data-code-held-send-now=""
            className="mt-0.5 rounded-sm text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
            onClick={onSendNow}
          >
            Send now
          </button>
        </div>
        <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={onEdit} data-code-held-edit="">
          Edit
        </Button>
      </div>
    </div>
  )
}

const BLOCKER_ICON: Record<CodeBlockerKind, LucideIcon> = { cloud: Cloud, mac: Laptop, folder: FolderGit2 }

/** `staged`: something is attached that only the person's own agent takes. `words`: there is something typed to send. */
export function CodeNoticeCard({ code, staged = false, words = false }: { code: ComposerCode; staged?: boolean; words?: boolean }) {
  const { name: agentName } = useAssistantName()
  // No folder is said on the button and in the folder list; here once there are words that can't go.
  const blocker = code.blockerKind === 'folder' && !words ? null : code.blocker
  const line = code.notice ?? blocker ?? (staged ? `The coding agent gets your words only. What’s attached stays for ${agentName}.` : null)
  if (!line) return null
  const actions = code.notice ? code.noticeActions : []
  const Icon = code.notice ? (code.noticeOffline ? Laptop : code.blockerKind ? BLOCKER_ICON[code.blockerKind] : Code) : blocker && code.blockerKind ? BLOCKER_ICON[code.blockerKind] : FileText
  return (
    <div className="relative pb-1" data-code-notice={code.notice ? 'send' : blocker ? 'blocker' : 'staged'}>
      <div className={CARD}>
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 text-muted-foreground">
          <p role="status">{line}</p>
          {actions.length > 0 && (
            <div className="mt-0.5 flex flex-wrap gap-x-3.5 gap-y-0.5">
              {actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  data-code-notice-action={action.id}
                  disabled={code.sending}
                  onClick={action.run}
                  className="rounded-sm font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

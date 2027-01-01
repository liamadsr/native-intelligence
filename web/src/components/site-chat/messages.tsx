'use client'

/** The conversation, as Team chat draws one. New messages are read out as they come. */
import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { ChatMessage, ChatView } from '@/lib/site-chat/people'
import { cn } from '@/lib/utils'
import { AgentFace, Face, SIDE } from './parts'
import type { Unsent } from './use-site-chats'
import { clock, dayWords, noteWords, They } from './words'

const Note = ({ children }: { children: ReactNode }) => <p className="pl-12 text-[13px] leading-5 text-muted-foreground">{children}</p>

function Said({ face, name, tag, at, children, photos }: { face: ReactNode; name: string; tag?: string; at: string; children: ReactNode; photos?: ChatMessage['photos'] }) {
  return (
    <article className="flex gap-3">
      {face}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 leading-5">
          <strong className="text-[14.5px] font-semibold">{name}</strong>
          {tag && <span className="text-[12.5px] text-muted-foreground">{tag}</span>}
          <time dateTime={at} className="text-[12.5px] text-muted-foreground">
            {clock(at)}
          </time>
        </p>
        <div className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-[23px]">{children}</div>
        {!!photos?.length && (
          <div className="mt-2 flex flex-wrap gap-2">
            {photos.map((p, i) => (
              <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <img src={p.url} alt={`Photo ${i + 1} from ${name}`} width={p.width} height={p.height} className="h-auto max-h-52 w-auto max-w-[260px] rounded-2xl object-cover" />
              </a>
            ))}
          </div>
        )}
      </div>
    </article>
  )
}

export function Messages({ chat, unsent, now, me, onRetry, onDrop, onMailbox }: { chat: ChatView; unsent: readonly Unsent[]; now: number; me: string; onRetry: (m: Unsent) => void; onDrop: (m: Unsent) => void; onMailbox: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const last = `${chat.messages.at(-1)?.id}:${unsent.length}:${chat.typing}:${chat.agentWriting}`
  const toEnd = () => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight
  }
  useLayoutEffect(toEnd, [last, chat.id])
  // What stands under it grows and shrinks (a card, a longer field): the newest message stays in sight.
  useEffect(() => {
    if (!box.current) return
    const seen = new ResizeObserver(toEnd)
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [])
  return (
    <div ref={box} tabIndex={0} role="log" aria-label={`Chat with ${chat.label}`} aria-live="polite" onScroll={(e) => void (atEnd.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 60)} className="min-h-0 flex-1 overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <div className={cn('flex min-h-full flex-col justify-end gap-4 pb-3 pt-4', SIDE)}>
        {chat.messages.map((m, i) => {
          const before = chat.messages[i - 1]
          const line = before && new Date(before.at).toDateString() === new Date(m.at).toDateString() ? null : <p className="text-center text-[13px] leading-5 text-muted-foreground">{dayWords(m.at, now)}</p>
          return (
            <Fragment key={m.id}>
              {line}
              {m.author === 'note' ? (
                <Note>{noteWords(m, chat.agent)}</Note>
              ) : (
                <Said face={m.author === 'agent' ? <AgentFace /> : <Face name={m.author === 'visitor' ? chat.name : m.name} />} name={m.mine ? `${m.name} (you)` : m.name} tag={m.author === 'agent' ? 'your agent' : m.via === 'email' ? 'by email' : undefined} at={m.at} photos={m.photos}>
                  {m.text}
                  {m.extra.times?.length ? <span className="mt-1 block text-[13px] text-muted-foreground">Offered {m.extra.times.map((t) => t.label).join(', ')}</span> : null}
                  {m.extra.source && (
                    <a href={m.extra.source.url} target="_blank" rel="noreferrer" className="mt-1 block text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground">
                      From {m.extra.source.title}
                    </a>
                  )}
                  {m.failed && <span className="mt-1 block text-[13px] text-red-600 dark:text-red-400">This email didn’t go out.</span>}
                </Said>
              )}
            </Fragment>
          )
        })}
        {unsent.map((m) => (
          <div key={m.clientId} className="flex flex-col gap-1">
            <Said face={<Face name={me} />} name={`${me} (you)`} at={m.at}>
              <span className={cn(m.state !== 'sending' && 'text-muted-foreground')}>{m.text || 'A photo'}</span>
            </Said>
            <p role={m.state === 'sending' ? undefined : 'alert'} className="flex flex-wrap items-center gap-x-3 pl-12 text-[13px] leading-5">
              {m.state === 'sending' ? (
                <span className="text-muted-foreground">Sending</span>
              ) : (
                <>
                  <span className="text-red-600 dark:text-red-400">{m.state === 'offline' ? 'Not sent. You’re offline.' : `Not sent. ${m.words ?? ''}`}</span>
                  <button type="button" className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onRetry(m)}>
                    Try again
                  </button>
                  {m.code === 'NO_MAILBOX' && (
                    <button type="button" className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={onMailbox}>
                      Connect your email
                    </button>
                  )}
                  <button type="button" className="text-muted-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onDrop(m)}>
                    Don’t send
                  </button>
                </>
              )}
            </p>
          </div>
        ))}
        {chat.leftAt && chat.state !== 'finished' && <Note>{They(chat)} closed the page at {clock(chat.leftAt)}</Note>}
        {chat.agentWriting && chat.state === 'agent' && <Note>{chat.agent} is writing</Note>}
        {chat.typing && !chat.leftAt && <Note>{They(chat)} is typing</Note>}
      </div>
    </div>
  )
}

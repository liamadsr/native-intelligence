'use client'

/** Every chat from the website: who needs you, who is being answered, and the ones that are finished. */
import { useEffect, useRef, useState } from 'react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { CardHeaderSlot, CardHeaderTitle, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { CARD_HEADER_FIELD, CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { openTarget } from '@/lib/chat-cards/open-card'
import type { ChatList, ChatRow } from '@/lib/site-chat/people'
import { cn } from '@/lib/utils'
import { Band, Face, PILL_MAIN, PILL_SOFT, SIDE, State } from './parts'
import { useSiteChats } from './use-site-chats'
import { rowState, rowTime } from './words'

/** The chat's setup, on the Website page. */
export const openChatSetup = () => openTarget({ type: 'page', slug: 'website', tab: 'chat' }, { from: 'website-chat' })

export function ChatsList({ workspaceId, onOpen, onSettings }: { workspaceId: string | null; onOpen: (id: string) => void; onSettings: (path?: string) => void }) {
  const { list, failed, again } = useSiteChats(workspaceId, true)
  const [q, setQ] = useState<string | null>(null)
  const found = useSearch(q)
  const shown = q?.trim() ? found : list
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(t)
  }, [])
  const inHeader = !!useCardHeaderSlots()
  const button = cn(CARD_HEADER_ICON_BUTTON, 'flex size-7 items-center justify-center [&_svg]:size-[17px]')
  const controls = list?.set && (
    <>
      {q === null ? (
        <button type="button" className={button} aria-label="Search the chats" title="Search" onClick={() => setQ('')}>
          <Search strokeWidth={1.75} />
        </button>
      ) : (
        <span className="flex items-center gap-1">
          <input autoFocus aria-label="Search the chats" placeholder="Search the chats" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ(null)} className={cn(CARD_HEADER_FIELD, 'h-7 w-48')} />
          <button type="button" className={button} aria-label="Close search" onClick={() => setQ(null)}>
            <X strokeWidth={1.75} />
          </button>
        </span>
      )}
      {list.canSetUp && (
        <button type="button" className={button} aria-label="The chat’s setup" title="Setup" onClick={openChatSetup}>
          <SlidersHorizontal strokeWidth={1.75} />
        </button>
      )}
    </>
  )
  return (
    <div className="ph-no-capture flex h-full min-h-0 flex-col overflow-y-auto" data-site-chats="">
      <CardHeaderTitle>From your website</CardHeaderTitle>
      {controls && (inHeader ? <CardHeaderSlot side="right">{controls}</CardHeaderSlot> : <div className={cn('flex justify-end gap-1 pt-2', SIDE)}>{controls}</div>)}
      {!list ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          {failed ? (
            <>
              The chats didn’t load.{' '}
              <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={again}>
                Try again
              </button>
            </>
          ) : (
            'Loading'
          )}
        </p>
      ) : !list.set ? (
        <NotSetUp list={list} />
      ) : (
        <div className={cn('flex flex-col gap-7 pb-8 pt-2', SIDE)}>
          {list.paused && (
            <Band label="Your agent is paused" action={<button type="button" className={PILL_SOFT} onClick={() => onSettings('billing')}>See your plan</button>}>
              <p className="font-medium">{list.agent} is paused on your website</p>
              <p className="text-muted-foreground">You used this month’s allowance. People see a form, and you get their messages.</p>
            </Band>
          )}
          {shown && <Group title="Needs you" count={String(shown.waiting.length)} rows={shown.waiting} now={now} onOpen={onOpen} />}
          {shown && <Group title="Being answered" count={String(shown.answering.length)} rows={shown.answering} now={now} onOpen={onOpen} />}
          {shown && <Group title="Finished" count={q?.trim() ? String(shown.finished.length) : `${shown.finishedThisWeek} this week`} rows={shown.finished} now={now} onOpen={onOpen} />}
          {shown && !shown.waiting.length && !shown.answering.length && !shown.finished.length && (
            <p role="status" className="py-10 text-center text-sm text-muted-foreground">
              {q?.trim() ? 'No chat matches that.' : list.live ? 'Nobody has written yet. When somebody does, they show here.' : 'The chat isn’t on your website right now.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function useSearch(q: string | null): ChatList | null {
  const [found, setFound] = useState<ChatList | null>(null)
  const asked = useRef(0)
  const words = q?.trim() ?? ''
  useEffect(() => {
    if (!words) return setFound(null)
    const mine = ++asked.current
    const t = setTimeout(async () => {
      const res = await fetch(`/api/account/site-chat?q=${encodeURIComponent(words)}`).catch(() => null)
      if (res?.ok && mine === asked.current) setFound((await res.json()) as ChatList)
    }, 250)
    return () => clearTimeout(t)
  }, [words])
  return found
}

function Group({ title, count, rows, now, onOpen }: { title: string; count: string; rows: ChatRow[]; now: number; onOpen: (id: string) => void }) {
  if (!rows.length) return null
  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 flex items-baseline gap-2 text-sm font-semibold">
        {title}
        <span className="text-[13px] font-normal text-muted-foreground">{count}</span>
      </h2>
      <ul className="flex flex-col">
        {rows.map((r) => {
          const state = rowState(r, now)
          return (
            <li key={r.id}>
              <button type="button" data-site-chat-row={r.id} onClick={() => onOpen(r.id)} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none">
                <Face name={r.name} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium leading-5">{r.label}</span>
                  <span className="block truncate text-[13.5px] leading-5 text-muted-foreground">{r.line}</span>
                </span>
                {state && <State tone={state.tone} className="max-w-[40%] shrink-0">{state.words}</State>}
                <time dateTime={r.at} className="w-[74px] shrink-0 text-right text-[13px] tabular-nums text-muted-foreground max-sm:hidden">
                  {rowTime(r.at, now)}
                </time>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function NotSetUp({ list }: { list: ChatList }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <h2 className="font-heading text-[28px] font-light leading-9">Talk to people on your website</h2>
      <p className="max-w-[440px] text-[15px] leading-6 text-muted-foreground">
        {list.canSetUp ? `Put a chat on it. ${list.agent} answers what’s on your pages, and asks you about the rest. Everyone who leaves a name lands in Leads.` : 'Someone who runs this workspace can put a chat on your website. Messages from it show here.'}
      </p>
      {list.canSetUp && (
        <button type="button" className={cn(PILL_MAIN, 'mt-2')} onClick={openChatSetup}>
          Set up the chat
        </button>
      )}
    </div>
  )
}

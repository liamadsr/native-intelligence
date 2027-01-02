'use client'

/** One chat from the website: who they are, what was said, and the answer. */
import { useEffect, useState, type ReactNode } from 'react'
import { CalendarDays, ChevronRight, Ellipsis, Globe, Mail, Phone, User } from 'lucide-react'
import { CardHeaderSlot, CardHeaderTitle, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { CARD_HEADER_ICON_BUTTON, CARD_HEADER_PILL_BUTTON } from '@/components/chat-cards/card-header-button'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { openTarget } from '@/lib/chat-cards/open-card'
import type { ChatAction, ChatView } from '@/lib/site-chat/people'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { HowTheyGotHere } from '@/components/site-visits/strip'
import { Composer } from './composer'
import { Messages } from './messages'
import { NeedCard } from './need-card'
import { Band, PILL_SOFT, SIDE, State } from './parts'
import { newClientId, useSiteChat, type Unsent } from './use-site-chats'
import { composerWords, headerState, them, They } from './words'

export function SiteChat({ id, onAll, onSettings }: { id: string; onAll: () => void; onSettings: (path?: string) => void }) {
  const { chat, gone, failed, unsent, act, deliver, drop, again } = useSiteChat(id)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<'block' | 'delete' | null>(null)
  const inHeader = !!useCardHeaderSlots()
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(t)
  }, [])

  const all = (
    <button type="button" onClick={onAll} className="shrink-0 rounded font-normal text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:sr-only">
      From your website
    </button>
  )
  if (gone || !chat) {
    return (
      <div className="flex h-full flex-col">
        <CardHeaderTitle>{all}</CardHeaderTitle>
        <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
          {gone ? 'That chat isn’t here any more.' : failed ? 'The chat didn’t load.' : 'Loading'}
          {(gone || failed) && (
            <button type="button" className={PILL_SOFT} onClick={gone ? onAll : () => void again()}>
              {gone ? 'All website chats' : 'Try again'}
            </button>
          )}
        </div>
      </div>
    )
  }

  const run = async (action: ChatAction, after?: () => void) => {
    setBusy(true)
    const did = await act(action)
    setBusy(false)
    if (!did.ok) toast.error(did.words)
    else {
      if (did.words) toast.success(did.words)
      after?.()
    }
  }
  /** Somebody else has it: this person has read so on the screen, and writes beside them. */
  const other = chat.state === 'person' && !chat.mine
  const send = async (text: string, photos: Unsent['photos'] = []) => {
    if (chat.reply !== 'chat' && chat.reply !== 'email') return
    setBusy(true)
    await deliver({ clientId: newClientId(), text, photos, by: chat.reply, join: other, at: new Date().toISOString(), state: 'sending', words: null, code: null })
    setBusy(false)
  }
  // Tried again the way it would go now: they may have left since.
  const retry = (m: Unsent) => void deliver({ ...m, by: chat.reply === 'email' && !m.photos.length ? 'email' : chat.reply === 'chat' ? 'chat' : m.by, join: m.join || other })
  const state = headerState(chat, now)
  const offline = unsent.some((m) => m.state === 'offline')
  const words = composerWords(chat)
  const title = (
    <span className="flex min-w-0 items-center gap-1.5">
      {all}
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" />
      <span className="truncate font-medium">{chat.label}</span>
      <State tone={state.tone} className="ml-2 font-normal max-sm:hidden">
        {state.words}
      </State>
    </span>
  )
  const controls = (
    <>
      {chat.state === 'person' && chat.mine && (
        <button type="button" disabled={busy} className="h-7 rounded-full px-2.5 text-xs font-medium transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-sm:hidden" onClick={() => void run({ do: 'hand_back' })}>
          Hand back to {chat.agent}
        </button>
      )}
      {chat.state !== 'finished' && (
        <button type="button" disabled={busy} className={cn(CARD_HEADER_PILL_BUTTON, 'h-7 px-3')} onClick={() => void run({ do: 'finish' }, onAll)}>
          Finish
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="More" title="More" className={cn(CARD_HEADER_ICON_BUTTON, 'flex size-7 items-center justify-center [&_svg]:size-[17px]')}>
            <Ellipsis strokeWidth={1.75} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {chat.state === 'person' && chat.mine && (
            <DropdownMenuItem className="sm:hidden" onSelect={() => void run({ do: 'hand_back' })}>
              Hand back to {chat.agent}
            </DropdownMenuItem>
          )}
          {chat.contactId && <DropdownMenuItem onSelect={() => openLead(chat)}>Open in Leads</DropdownMenuItem>}
          {chat.people.length === 1 && <DropdownMenuItem onSelect={() => void run({ do: 'give', to: chat.people[0].id })}>Give it to {chat.people[0].name}</DropdownMenuItem>}
          {chat.people.length > 1 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Give it to</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {chat.people.map((p) => (
                  <DropdownMenuItem key={p.id} onSelect={() => void run({ do: 'give', to: p.id })}>
                    {p.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem onSelect={() => void run({ do: 'not_customer' }, onAll)}>Not a customer</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAsk('block')}>Block this visitor</DropdownMenuItem>
          <DropdownMenuItem className="text-red-600 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400" onSelect={() => setAsk('delete')}>
            Delete the chat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
  return (
    <div className="ph-no-capture flex h-full min-h-0 flex-col" data-site-chat={chat.id} data-state={chat.state}>
      <CardHeaderTitle>{title}</CardHeaderTitle>
      {inHeader ? (
        <CardHeaderSlot side="right">{controls}</CardHeaderSlot>
      ) : (
        <div className={cn('flex items-center gap-2 pt-2', SIDE)}>
          {title}
          <span className="ml-auto" />
          {controls}
        </div>
      )}
      <Facts chat={chat} />
      <div className={cn('shrink-0', SIDE)}><HowTheyGotHere chat={chat.id} name={chat.name?.split(/\s+/)[0] ?? null} live={chat.state !== 'finished'} /></div>
      <Messages chat={chat} unsent={unsent} now={now} me={chat.me} onRetry={retry} onDrop={(m) => drop(m.clientId)} onMailbox={() => onSettings('integrations')} />
      <div className={cn('flex shrink-0 flex-col gap-3.5 pb-3.5', SIDE)}>
        <Above chat={chat} busy={busy} other={other} onSend={(text) => void send(text)} run={run} />
        {(chat.reply === 'chat' || chat.reply === 'email') && (
          <Composer
            key={chat.id}
            id={chat.id}
            field={words.field}
            hint={offline ? `It sends by itself when you’re back online, unless ${them(chat)} ${chat.name ? 'has' : 'have'} left. Then you choose what to do.` : words.hint}
            photosToo={chat.reply === 'chat'}
            disabled={false}
            onTyping={() => void act({ do: 'typing' })}
            onSend={(text, photos) => void send(text, photos)}
          />
        )}
      </div>

      <Sure open={ask === 'block'} onClose={() => setAsk(null)} title="Block this visitor?" text="The chat won’t open for them on this browser. They can still call or email." yes="Block" onYes={() => void run({ do: 'block' }, onAll)} />
      <Sure open={ask === 'delete'} onClose={() => setAsk(null)} title="Delete this chat?" text={`It’s gone for everyone, and the photos in it.${chat.contactId && chat.name ? ` ${them(chat)} stays in Leads.` : ''}`} yes="Delete" onYes={() => void run({ do: 'delete' }, onAll)} />
    </div>
  )
}

const openLead = (chat: ChatView) => {
  if (chat.contactId) openTarget({ type: 'contact', id: chat.contactId, title: chat.name }, { from: 'website-chat' })
}

const Fact = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <span className="inline-flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
    {icon}
    <span className="truncate">{children}</span>
  </span>
)
function Facts({ chat }: { chat: ChatView }) {
  return (
    <div className={cn('shrink-0', SIDE)}>
      <div data-site-chat-facts="" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border pb-3 pt-0.5 text-[13.5px] leading-7">
        {chat.email ? <Fact icon={<Mail />}>{chat.email}</Fact> : chat.phone ? <Fact icon={<Phone />}>{chat.phone}</Fact> : null}
        {!chat.leftAt && chat.page.title && <Fact icon={<Globe />}>Reading {chat.page.title}</Fact>}
        <Fact icon={<User />}>{chat.lead === 'new' ? 'New in Leads' : chat.lead === 'known' ? 'In Leads already' : !chat.name ? 'No name yet' : chat.returning ? 'Was here before' : 'First visit'}</Fact>
        {chat.contactId && (
          <button type="button" onClick={() => openLead(chat)} className="ml-auto h-7 shrink-0 rounded-full px-2.5 text-xs font-medium transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:hidden">
            Open in Leads
          </button>
        )}
      </div>
    </div>
  )
}

/** What stands over the field: the one thing to do next. */
function Above({ chat, busy, other, onSend, run }: { chat: ChatView; busy: boolean; other: boolean; onSend: (text: string) => void; run: (a: ChatAction) => Promise<void> }) {
  const name = them(chat)
  const button = (label: string, action: ChatAction) => (
    <button type="button" className={PILL_SOFT} disabled={busy} onClick={() => void run(action)}>
      {label}
    </button>
  )
  if (chat.reply === 'call') {
    return (
      <Band label="Answer by phone" icon={<Phone />} action={<a className={PILL_SOFT} href={`tel:${chat.phone}`}>Call {name}</a>}>
        <p className="font-medium">{They(chat)} left a number and no email</p>
        <p className="text-muted-foreground">You can call, or ask {name} to text your business number. We don’t text someone who hasn’t texted first.</p>
      </Band>
    )
  }
  if (chat.reply === 'nowhere') {
    return (
      <Band label="They left">
        <p className="text-muted-foreground">They left without an email or a phone number, so there’s nowhere to answer. If they come back, this opens again.</p>
      </Band>
    )
  }
  if (other) {
    return (
      <Band label={`${chat.by} has this chat`}>
        <p className="font-medium">
          {chat.by} is answering {name}
        </p>
        <p className="text-muted-foreground">You can read along. If you write, {name} sees both names.</p>
      </Band>
    )
  }
  if (chat.need && chat.state !== 'finished') {
    // A new question is a new card: nothing typed for the last one stays in it.
    return <NeedCard key={chat.need.question + chat.needSince} need={chat.need} name={name} byEmail={chat.reply === 'email'} busy={busy} onSend={onSend} />
  }
  if (chat.free) {
    return (
      <Band label="A time they asked for" icon={<CalendarDays />} action={button('Book it', { do: 'book', start: chat.free.start })}>
        You’re free {chat.free.label}.
      </Band>
    )
  }
  if (chat.state === 'agent') {
    return (
      <Band label={`${chat.agent} is answering`} icon={<AgentOrb state={chat.agentWriting ? 'working' : 'resting'} size={20} />} action={button('Take over', { do: 'take' })}>
        {chat.agent} is on this one, and asks you if something isn’t on your website.
      </Band>
    )
  }
  return null
}

function Sure({ open, onClose, title, text, yes, onYes }: { open: boolean; onClose: () => void; title: string; text: string; yes: string; onYes: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onYes} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
            {yes}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

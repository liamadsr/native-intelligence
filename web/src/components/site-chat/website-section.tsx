'use client'

/** The chat on the Website page: whether it is on, what it brought, and its switch. */
import { MessagesSquare } from 'lucide-react'
import { AskCard, Dot, Pill, Row, Rows, Section, when } from '@/components/keep-website/parts'
import { Switch } from '@/components/ui/switch'
import { openTarget } from '@/lib/chat-cards/open-card'
import { openExternalUrl } from '@/lib/open-external'
import type { SetupView } from '@/lib/site-chat/setup'
import type { SetupAct } from './use-setup'

const openChats = () => openTarget({ type: 'website_chat', id: 'all' }, { from: 'website' })

export function ChatSection({ setup, act, busy, go }: { setup: SetupView; act: SetupAct; busy: string | null; go: (step: 'chat' | 'line') => void }) {
  const { site, agent } = setup
  if (!setup.on || (!site && !setup.canChange)) return null
  const line = site?.answers === 'people' ? 'Only people answer. Messages come to you in Team chat.' : site?.answers === 'people_first' ? `You answer first. ${agent} steps in after a minute.` : `${agent} answers first. What it can’t answer comes to you in Team chat.`
  if (!site || site.state === 'setup') {
    return (
      <Section title="Chat">
        <Rows>
          <Row icon={MessagesSquare} title="Talk to people on your website" line={`${agent} answers what’s on your pages, and asks you about the rest.`}>
            <Pill size="sm" variant="secondary" onClick={() => go('chat')}>{site ? 'Finish setting it up' : 'Set up the chat'}</Pill>
          </Row>
        </Rows>
      </Section>
    )
  }
  const on = site.state === 'on'
  return (
    <Section title="Chat" line={line} action={<Pill size="sm" variant="ghost" onClick={openChats}>Open the chats</Pill>}>
      <Rows>
        <Row
          icon={MessagesSquare}
          title={`“${site.look.label}”, on every page`}
          line={!on ? 'It’s off. Nobody sees the button.' : !site.live ? 'We haven’t seen it on your website yet.' : site.lastAt ? `Last one ${when(site.lastAt)}. ${site.thisWeek} this week${site.leads ? `, and ${site.leads} of them ${site.leads === 1 ? 'is' : 'are'} in Leads` : ''}.` : 'Nobody has written yet.'}
        >
          <Dot tone={!on ? 'idle' : site.gone ? 'warn' : site.live ? 'good' : 'idle'}>{!on ? 'Off' : site.gone ? 'Needs a look' : site.live ? 'Working' : 'Waiting'}</Dot>
          {on && !site.live && !site.github && <Pill size="sm" variant="ghost" onClick={() => go('line')}>See the line</Pill>}
          <Pill size="sm" variant="ghost" aria-label="Change the chat" onClick={() => go('chat')}>Change</Pill>
          <Switch aria-label="The chat is on" checked={on} disabled={!!busy} onCheckedChange={(to) => void act({ do: to ? 'on' : 'off' })} />
        </Row>
      </Rows>
    </Section>
  )
}

/** Its line left the website, in a redesign or an update. */
export function ChatGone({ setup, act, busy, go, inFront, onChange }: { setup: SetupView; act: SetupAct; busy: string | null; go: (step: 'line') => void; inFront: boolean; onChange: () => void }) {
  const site = setup.site
  if (!site?.gone || site.state !== 'on') return null
  return (
    <AskCard
      title="The chat is gone from your website"
      watched={inFront}
      actions={
        <>
          <Pill disabled={!!busy} onClick={() => (site.github ? void act({ do: 'put_on' }).then((ok) => ok && onChange()) : go('line'))}>Put it back</Pill>
          {setup.website && <Pill variant="secondary" onClick={() => void openExternalUrl(setup.website!)}>Show me the page</Pill>}
        </>
      }
    >
      We haven’t seen its line since {when(site.gone).replace(/^on /, '')}. It’s ready to go back on.
    </AskCard>
  )
}

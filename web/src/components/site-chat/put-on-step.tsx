'use client'

/** Website › Chat › Put it on: a change of the website's own code that waits for a yes, or one line they paste themselves. */
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { AskCard, Dot, Pill, Section, StepHead } from '@/components/keep-website/parts'
import { copyText } from '@/components/keep-website/steps'
import type { ChatStepProps } from './setup-step'

/** Where the line goes, by what the website is made with. */
const STEPS: Array<[RegExp, string, string[]]> = [
  [/wordpress/i, 'WordPress', ['Sign in to WordPress and open Plugins. Add “WPCode”, or any plugin that adds code to your footer.', 'Open its Header & Footer page and paste the line in the Footer box.', 'Save, then open your website. The button is at the bottom right.']],
  [/wix/i, 'Wix', ['Open Settings, then Custom code.', 'Add a code, paste the line, and pick all pages and the end of the body.', 'Apply, then open your website.']],
  [/squarespace/i, 'Squarespace', ['Open Website, then Pages, then Custom code, then Code injection.', 'Paste the line in the Footer box.', 'Save, then open your website.']],
  [/shopify/i, 'Shopify', ['Open Online Store, then Themes, then Edit code.', 'In theme.liquid, paste the line just before </body>.', 'Save, then open your website.']],
  [/./, 'your website', ['Paste the line just before </body>, in the part every page shares.', 'Publish, then open your website. The button is at the bottom right.']],
]

export function PutOnStep({ setup, site, madeWith, act, busy, go, inFront, onChange }: ChatStepProps & { madeWith: string | null; inFront: boolean; /** Its change started: the page reads it. */ onChange: () => void }) {
  const [line, setLine] = useState(site.state === 'on' && !site.github)
  const [, maker, steps] = STEPS.find(([is]) => is.test(madeWith ?? '-'))!
  const putOn = async () => {
    if (!site.github) {
      if (await act({ do: 'line' })) setLine(true)
      return
    }
    if (!(await act({ do: 'put_on' }))) return
    onChange()
    go('home')
  }
  if (line) {
    return (
      <>
        <StepHead title="Put this line on your website" side={site.live ? <Dot tone="good">It’s on</Dot> : <Dot tone="idle">Waiting for it</Dot>}>One line, once, and the chat is on every page. It loads after the page, so your website stays as fast.</StepHead>
        <div className="flex items-start gap-3 rounded-3xl border border-foreground/[0.1] bg-foreground/[0.03] p-4">
          <code className="min-w-0 flex-1 select-all break-all font-mono text-[13px] leading-5">{site.line}</code>
          <Pill size="sm" variant="secondary" onClick={() => copyText(site.line, 'Line copied')}><Copy />Copy</Pill>
        </div>
        <Section title={maker === 'your website' ? 'Where it goes' : `In ${maker}`}>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-[22px]">
            {steps.map((s) => <li key={s}>{s}</li>)}
            {site.otherChat && <li>Take {site.otherChat} off, so people see one chat. Your old chats stay in your {site.otherChat} account until you close it.</li>}
          </ol>
        </Section>
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          To open the chat from a button of your own, give it <code className="font-mono">data-ni-chat</code>. On phones, our round button then stays out of its way.
        </p>
        <div className="flex flex-wrap gap-2">
          <Pill big onClick={() => go('home')}>{site.live ? 'Done' : 'I’ll do it later'}</Pill>
        </div>
      </>
    )
  }
  const rows: Array<[string, string]> = [
    ['On a computer', `A “${site.look.label}” button at the bottom right of every page`],
    ['On a phone', 'A round button. A Chat button of your own can open it instead'],
    ...(site.otherChat ? [[site.otherChat, site.github ? 'Comes off in the same change, so people see one chat' : 'You take it off yourself, so people see one chat'] as [string, string]] : []),
  ]
  return (
    <AskCard
      title="Put the chat on your website?"
      watched={inFront}
      actions={
        <>
          <Pill disabled={!!busy} onClick={() => void putOn()}>Put it on</Pill>
          <Pill variant="secondary" onClick={() => go('try')}>Look at it</Pill>
          <Pill variant="ghost" onClick={() => go('home')}>Not now</Pill>
          <span className="ml-auto text-[13px] text-muted-foreground">You can take it off again</span>
        </>
      }
    >
      <p>It’s ready and only you can see it.{site.otherChat && ` Your old chats stay in your ${site.otherChat} account until you close it.`}{site.github ? ` ${setup.agent} writes the change on GitHub, and you see it before it goes online.` : ''}</p>
      <dl className="mt-3 grid grid-cols-[minmax(90px,164px)_1fr] gap-x-3 gap-y-1.5 rounded-2xl bg-foreground/[0.04] px-3.5 py-3">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-medium">{k}</dt>
            <dd className="min-w-0 break-words text-muted-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </AskCard>
  )
}

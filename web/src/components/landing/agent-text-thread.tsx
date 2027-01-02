'use client'

/**
 * The landing page's picture of texting with the agent: one plain card with a
 * thread in it, played out as it would arrive. The agent types, its message
 * lands, the person answers yes, the agent types again and says it is done;
 * later the person asks it something and it answers. Then the thread rests,
 * clears and plays again.
 *
 * Made up (the hair salon of the page, components/landing/shops.ts), but every
 * beat is how the product works today: the agent texts the person's verified
 * phone when they are away (lib/reach), asks for a plain yes or no before
 * anything leaves the workspace (lib/sms/approvals.ts), does it once they
 * answer, and holds routine messages through quiet hours.
 *
 * NO PHONE AROUND IT (the owner's decision, January 1, 2027): no frame, no
 * status bar, no typing box, no tails on the bubbles, and nothing floating
 * beside it. The words are the picture. The person's texts stay green, which
 * is what a text message (SMS) is on a phone.
 *
 * THE CARD NEVER CHANGES SIZE. Every text holds its place from the start and
 * only its look arrives, so nothing on the page moves as the thread plays.
 *
 * It only plays while it is on screen (one timer per beat, none otherwise).
 * The server, and a visitor who asked for reduced motion, get the whole
 * thread, still. Decorative, so it is hidden from assistive technology.
 */
import { useEffect, useState } from 'react'
import { IN_CSS } from './motion'
import { useInView, useReducedMotion } from './use-in-view'

interface Message {
  from: 'agent' | 'you'
  text: string
  /** Shown above the message, centred, when it starts a new moment. */
  time?: string
}

const THREAD: readonly Message[] = [
  { from: 'agent', time: '9:12 AM', text: 'Priya wants to move Saturday’s cut from 2:00 to 4:30. You’re open then. Should I say yes? Reply yes or no.' },
  { from: 'you', text: 'yes' },
  { from: 'agent', text: 'Sent. Priya is at 4:30 on Saturday now.' },
  { from: 'you', time: '4:40 PM', text: 'who’s in tomorrow' },
  { from: 'agent', text: 'Three clients and the color supplier. Marcus is first, at 9:30, and Amira’s color at 2:30 is last.' },
]

// The scene, as (message index, is the agent still typing it) frames with how
// long each holds, in milliseconds. A typing frame shows the three dots where
// the message is about to land.
const FRAMES: readonly { shown: number; typing: boolean; hold: number }[] = [
  { shown: 0, typing: true, hold: 1500 },
  { shown: 1, typing: false, hold: 2300 },
  { shown: 2, typing: false, hold: 900 },
  { shown: 2, typing: true, hold: 1100 },
  { shown: 3, typing: false, hold: 2200 },
  { shown: 4, typing: false, hold: 1100 },
  { shown: 4, typing: true, hold: 1300 },
  { shown: 5, typing: false, hold: 4600 },
]

const CSS = `
.ni-texts { --in: #e9e9eb; --out: #1f7a37; border: 1px solid rgb(13 13 13 / .14); background: #fff; color: #0d0d0d; box-shadow: 0 2px 5px -1px rgb(0 0 0 / .03), 0 12px 28px -8px rgb(0 0 0 / .09), 0 32px 60px -20px rgb(0 0 0 / .12); }
.dark .ni-texts { --in: #2a2a2c; border-color: rgb(237 237 237 / .16); background: #141414; color: #ededed; }
.ni-text { position: relative; }
.ni-text[data-waiting] > :not(.ni-typing) { visibility: hidden; }
.ni-typing { position: absolute; left: 0; top: 0; }
@media (prefers-reduced-motion: no-preference) {
  .ni-text:not([data-waiting]) > *, .ni-typing { animation: ni-thread-in 0.32s ${IN_CSS} both; }
  .ni-thread-dot { animation: ni-thread-dot 1.1s ease-in-out infinite; }
}
@keyframes ni-thread-in {
  from { opacity: 0; transform: translateY(0.5em) scale(0.97); }
  to { opacity: 1; transform: none; }
}
@keyframes ni-thread-dot {
  0%, 60%, 100% { opacity: 0.35; }
  30% { opacity: 1; }
}
`

const BUBBLE = 'max-w-[84%] rounded-[19px] px-3.5 py-[9px]'

export function AgentTextThread() {
  const [ref, inView] = useInView<HTMLDivElement>()
  const reduced = useReducedMotion()
  // null: nothing is playing, so the whole thread shows (the server's markup,
  // reduced motion, and before the scene first comes into view).
  const [frame, setFrame] = useState<number | null>(null)

  useEffect(() => {
    if (!inView || reduced) {
      setFrame(null)
      return
    }
    let at = 0
    let timer: ReturnType<typeof setTimeout>
    const step = () => {
      setFrame(at)
      timer = setTimeout(() => {
        at = (at + 1) % FRAMES.length
        step()
      }, FRAMES[at].hold)
    }
    step()
    return () => clearTimeout(timer)
  }, [inView, reduced])

  const now =
    frame === null ? { shown: THREAD.length, typing: false } : FRAMES[frame]

  return (
    <div ref={ref} aria-hidden className="ni-texts mx-auto w-full max-w-[380px] rounded-[38px] px-3.5 pt-[18px] pb-[26px] text-left text-base/[21.6px]">
      <style>{CSS}</style>
      <p className="border-b border-foreground/[0.08] pb-2.5 text-center text-sm/5 font-medium">Your agent</p>
      <ul className="mt-2 flex flex-col gap-2">
        {THREAD.map((message, i) => {
          const here = i < now.shown
          const typing = now.typing && i === now.shown
          return (
            <li key={message.text} data-waiting={here ? undefined : true} className={`ni-text flex flex-col gap-2 ${message.from === 'you' ? 'items-end' : 'items-start'}`}>
              {message.time && <span className="mt-2 self-center text-[13px]/[18px] text-muted-foreground">{message.time}</span>}
              <span className={`${BUBBLE} ${message.from === 'you' ? 'bg-[var(--out)] text-white' : 'bg-[var(--in)]'}`}>{message.text}</span>
              {typing && (
                <span className={`ni-typing flex h-[39px] w-[4.1rem] items-center justify-center gap-[0.3rem] rounded-full bg-[var(--in)] ${message.time ? '!top-[34px]' : ''}`}>
                  {[0, 1, 2].map((dot) => (
                    <span key={dot} className="ni-thread-dot block h-2 w-2 rounded-full bg-black/45 dark:bg-white/55" style={{ animationDelay: `${dot * 0.18}s` }} />
                  ))}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

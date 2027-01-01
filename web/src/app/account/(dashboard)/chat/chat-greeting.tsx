'use client'

/**
 * The empty chat's greeting: one quiet line for the hour, centred in the space
 * above the composer. Client only: the hour is this device's, which the server
 * doesn't know, so nothing renders until it's mounted and hydration agrees. It
 * fades in once, with a CSS transition, and changes only when the hour does.
 */

import { createContext, useContext, useEffect, useState } from 'react'
import { greetingLine } from '@/lib/chat/greeting'

/** The person's display name, as the dashboard shell has it, for the greeting. */
const GreetingNameContext = createContext<string | null>(null)
export const GreetingNameProvider = GreetingNameContext.Provider

/** How often an open, empty chat looks at the clock again. */
const CLOCK_MS = 5 * 60_000

export function ChatGreeting() {
  const name = useContext(GreetingNameContext)
  const [hour, setHour] = useState<number | null>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const read = () => setHour(new Date().getHours())
    read()
    const clock = setInterval(read, CLOCK_MS)
    // Back after a while away (a sleeping Mac runs no timer): the hour may be another.
    document.addEventListener('visibilitychange', read)
    // One frame at opacity 0 first, so the transition has somewhere to start.
    // A timeout, not rAF: a hidden pane never runs rAF.
    const fade = setTimeout(() => setShown(true), 30)
    return () => {
      clearInterval(clock)
      clearTimeout(fade)
      document.removeEventListener('visibilitychange', read)
    }
  }, [])

  if (hour === null) return null
  return (
    <div data-chat-greeting="" className="select-none px-6 text-center transition-opacity duration-1000 ease-out" style={{ opacity: shown ? 1 : 0 }}>
      <p className="text-[22px] font-medium leading-tight tracking-tight text-foreground">{greetingLine(hour, name)}</p>
    </div>
  )
}

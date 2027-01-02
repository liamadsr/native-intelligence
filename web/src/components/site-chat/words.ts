/** The words and times of the website chat's screens. Pure. */
import { firstName } from '@/lib/site-chat/types'
import type { ChatMessage, ChatRow, ChatView } from '@/lib/site-chat/people'

export const clock = (iso: string): string => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const dayStart = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)
const daysAgo = (iso: string, now: number) => Math.round((dayStart(now) - dayStart(Date.parse(iso))) / 86_400_000)

/** A row's time: 10:45 AM, Yesterday, Wed, Jan 3. */
export function rowTime(iso: string, now: number): string {
  const days = daysAgo(iso, now)
  if (days <= 0) return clock(iso)
  if (days === 1) return 'Yesterday'
  return new Date(iso).toLocaleDateString('en-US', days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
}
/** The line between two days. */
export function dayWords(iso: string, now: number): string {
  const days = daysAgo(iso, now)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}
export function waited(since: string | null, now: number): string {
  const min = since ? Math.max(0, Math.floor((now - Date.parse(since)) / 60_000)) : 0
  return min < 1 ? 'just now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} hr` : `${Math.floor(min / 1440)} ${min < 2880 ? 'day' : 'days'}`
}
export const initials = (name: string | null): string =>
  (name ?? 'V').trim().split(/\s+/).filter((_, i, all) => i === 0 || i === all.length - 1).map((w) => w[0]?.toUpperCase() ?? '').join('') || 'V'

/** Their first name, or "them" where a sentence needs a word. */
export const them = (c: Pick<ChatRow, 'name'>): string => firstName(c.name) || 'them'
export const They = (c: Pick<ChatRow, 'name'>): string => firstName(c.name) || 'The visitor'

export type Tone = 'amber' | 'blue' | 'green' | 'gray'
export function headerState(c: ChatView, now: number): { tone: Tone; words: string } {
  if (c.state === 'finished') return { tone: 'gray', words: 'Finished' }
  if (c.leftAt) return { tone: 'gray', words: daysAgo(c.leftAt, now) > 0 ? `Left ${rowTime(c.leftAt, now)}` : `Left at ${clock(c.leftAt)}` }
  if (c.state === 'waiting') return { tone: 'amber', words: `Waiting for you, ${waited(c.needSince, now)}` }
  if (c.state === 'agent') return { tone: 'blue', words: `${c.agent} is answering` }
  return { tone: 'green', words: c.mine ? 'You’re answering' : `${c.by} is answering` }
}
export function rowState(r: ChatRow, now: number): { tone: Tone; words: string } | null {
  if (r.state === 'waiting') return { tone: 'amber', words: `Waiting ${waited(r.needSince, now)}` }
  if (r.state === 'agent') return { tone: 'blue', words: r.by ?? 'Your agent' }
  return r.state === 'person' ? { tone: 'green', words: r.mine ? 'You' : (r.by ?? 'Someone') } : null
}
export function noteWords(m: ChatMessage, agent: string): string {
  const who = m.mine ? 'You' : m.name
  switch (m.extra.note) {
    case 'joined':
      return `${who} joined at ${clock(m.at)}`
    case 'handed_back':
      return `${who} handed this back to ${agent} at ${clock(m.at)}`
    case 'finished':
      return `${who} finished this at ${clock(m.at)}`
    default:
      return m.text || clock(m.at)
  }
}
/** What stands in the field, and under it. */
export function composerWords(c: ChatView): { field: string; hint: string } {
  const name = them(c)
  const field = c.state === 'person' && c.mine ? `Write to ${name}` : c.need ? `Or write to ${name} yourself` : `Write to ${name}`
  if (c.reply === 'email') return { field, hint: `It goes by email from your own address. When ${c.name ? firstName(c.name) : 'they'} ${c.name ? 'answers' : 'answer'}, it lands here.` }
  if (c.state === 'person') return { field, hint: c.mine ? `${c.agent} is quiet until you hand this back or finish.` : `${They(c)} will see both your names if you write.` }
  if (c.state === 'agent') return { field, hint: 'Writing also takes over.' }
  return { field, hint: `${They(c)} sees your first name. ${c.agent} stops answering here once you write.` }
}

/**
 * The Book page: the site's own shell, saved with its version
 * (../render.ts renderFiles), and what goes in it, made at each visit from
 * the times the app sent. The websites' host and the app's preview use this
 * same code. It keeps the site's rules: every word escaped, no script, and
 * nothing about the visitor in an address. A day and a time are plain links;
 * the details are a plain form. Pure, and safe on the host: no Node import.
 */
import { addDays, dayKey, localDate, parseDayKey } from '../../availability/zone'
import { escapeHtml as e, TRAP_FIELD } from '../render'
import { BOOK_PATH, type BookShell } from './shell'
import type { BookAnswer, Booked, BookThing, OpenWeek, TimesAnswer } from './wire'

/** What they typed, to put back in the form. Only ever in an answer to their own post. */
export interface Typed {
  name?: string
  email?: string
  phone?: string
  contact?: string
  days?: string
  answers?: Record<string, string>
}
export interface Picked {
  day?: string
  at?: string
}
/** A form names a link's question with this in front, so it can't be mistaken for a field of ours. */
export const ANSWER_FIELD = 'q_'

// ── Words ────────────────────────────────────────────────────────────────────

const fmt = (at: number, timeZone: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone, ...o }).format(at).replace(/\u202f/g, ' ')
const dayAt = (key: string) => Date.parse(`${key}T12:00:00Z`)
const dayWords = (key: string, o: Intl.DateTimeFormatOptions) => fmt(dayAt(key), 'UTC', o)
export const clock = (iso: string, zone: string) => fmt(Date.parse(iso), zone, { hour: 'numeric', minute: '2-digit' })
/** "Wednesday at 11", "Friday at 2:30". */
export const shortWhen = (iso: string, zone: string) => `${fmt(Date.parse(iso), zone, { weekday: 'long' })} at ${clock(iso, zone).replace(/ [AP]M$/, '').replace(/:00$/, '')}`
/** "11:00 to 11:45 AM", "11:30 AM to 12:15 PM". */
export function span(start: string, end: string, zone: string): string {
  const [a, b] = [clock(start, zone), clock(end, zone)]
  return `${a.slice(-2) === b.slice(-2) ? a.replace(/ [AP]M$/, '') : a} to ${b}`
}
export function weekWords(first: string, last: string): string {
  const [a, b] = [dayWords(first, { month: 'long', day: 'numeric' }), dayWords(last, { month: 'long', day: 'numeric' })]
  return a.split(' ')[0] === b.split(' ')[0] ? `${a} to ${b.split(' ')[1]}` : `${a} to ${b}`
}
export const dateWords = (key: string) => dayWords(key, { month: 'long', day: 'numeric' })
/** "Eastern Time": the shop's, whoever asks from wherever. */
export function zoneWords(zone: string, at: number): string {
  const part = (timeZoneName: 'longGeneric' | 'short') => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value
  try {
    return part('longGeneric') ?? zone
  } catch {
    return part('short') ?? zone
  }
}
const lengthWords = (minutes: number) => (minutes % 60 ? (minutes > 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} minutes`) : minutes === 60 ? '1 hour' : `${minutes / 60} hours`)
/** "45 minutes at Elm Street", "30 minutes online", "1 hour, we come to you". */
export function thingLine(t: Pick<BookThing, 'minutes' | 'place' | 'video'>): string {
  const long = lengthWords(t.minutes)
  if (t.video) return `${long} online`
  if (!t.place) return long
  const short = t.place.split(',')[0].trim()
  const named = /^\d|\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|way|square|place|court|boulevard|blvd|shop|store|studio|office|house|home|hall|center|centre)\.?$/i.test(short)
  return named ? `${long} at ${/^(?:Our|The|Your) /.test(short) ? short[0].toLowerCase() + short.slice(1) : short}` : `${long}, ${short}`
}
const firstName = (name: string) => name.trim().split(/\s+/)[0]

// ── Pieces ───────────────────────────────────────────────────────────────────

const link = (preview: boolean, q: Record<string, string>, to = '') => (preview ? '#' : `${BOOK_PATH}?${new URLSearchParams(q).toString().replace(/&/g, '&amp;')}${to}`)
const orCall = (phone: BookShell['phone'], tail = '.') => (phone ? `Or call <a class="tel" href="${e(phone.href)}">${e(phone.text)}</a>${tail}` : '')
const arrow = (d: string) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
const trap = `<div class="trap" aria-hidden="true"><label>Leave this empty<input name="${TRAP_FIELD}" tabindex="-1" autocomplete="off"></label></div>`
const oops = (title: string, line: string) => `<div class="oops" role="alert"><strong>${e(title)}</strong>${line}</div>`

/** The choice of what to book; nothing to choose when it is one. */
function choices(things: readonly BookThing[], what: string | null, preview: boolean): string {
  const picked = things.find((t) => t.id === what)
  const about = picked?.description ? `<p class="about-it">${e(picked.description)}</p>` : ''
  return things.length ? `<ul class="what" aria-label="What to book">${things.map((t) => `<li><a href="${link(preview, { what: t.id })}"${t.id === what ? ' aria-current="true"' : ''}><strong>${e(t.title)}</strong><span>${e(thingLine(t))}</span></a></li>`).join('')}</ul>${about}` : ''
}

interface FieldArgs {
  name: string
  label: string
  value?: string
  bad?: boolean
  extra?: string
}
const input = ({ name, label, value, bad, extra = '' }: FieldArgs) => `<label>${e(label)}<input name="${e(name)}" value="${e(value ?? '')}"${bad ? ' aria-invalid="true"' : ''}${extra}></label>`
const area = ({ name, label, value, bad, extra = '' }: FieldArgs) => `<label class="full">${e(label)}<textarea name="${e(name)}"${bad ? ' aria-invalid="true"' : ''}${extra}>${e(value ?? '')}</textarea></label>`

/** Name, email, a phone if they like, and the link's own questions. The email isn't marked as required: without one the page says what they can do instead. */
function details(thing: BookThing, typed: Typed, bad?: string): string {
  return [
    input({ name: 'name', label: 'Your name', value: typed.name, bad: bad === 'name', extra: ' autocomplete="name" maxlength="120" required' }),
    input({ name: 'email', label: 'Email', value: typed.email, bad: bad === 'email', extra: ' type="email" autocomplete="email" maxlength="200"' }),
    input({ name: 'phone', label: 'Phone, if you like', value: typed.phone, bad: bad === 'phone', extra: ' type="tel" autocomplete="tel" maxlength="40"' }),
    ...thing.questions.map((q) => {
      const f = { name: `${ANSWER_FIELD}${q.id}`, label: q.required ? q.label : `${q.label} (if you like)`, value: typed.answers?.[q.id], bad: bad === q.id, extra: `${q.required ? ' required' : ''} maxlength="${q.kind === 'long' ? 2000 : 500}"` }
      return q.kind === 'long' ? area(f) : input(f)
    }),
  ].join('')
}
const button = (label: string, preview: boolean) => `<button class="btn" name="do" value="book"${preview ? ' type="button"' : ''}>${e(label)}</button>`
const fine = (t: BookThing) => `<p class="fine">${t.asksFirst ? 'You’ll get an email when it’s confirmed, with a link to change or cancel it.' : 'You’ll get an email with the time and a link to change or cancel it.'}</p>`

const askForm = (what: string | null, typed: Typed, bad: string | undefined, preview: boolean) =>
  `<form method="post" action="${preview ? '#' : BOOK_PATH}">${what ? `<input type="hidden" name="what" value="${e(what)}">` : ''}${input({ name: 'name', label: 'Your name', value: typed.name, bad: bad === 'name', extra: ' autocomplete="name" maxlength="120" required' })}${input({ name: 'contact', label: 'Phone or email', value: typed.contact ?? typed.email ?? typed.phone, bad: bad === 'contact', extra: ' maxlength="200" required' })}${area({ name: 'days', label: 'Which days and times suit you?', value: typed.days, bad: bad === 'days', extra: ' maxlength="1500" required' })}${trap}<button class="btn" name="do" value="ask"${preview ? ' type="button"' : ''}>Ask for a time</button></form>`

export interface AskWords {
  title: string
  line: string
}
export const ASK: AskWords = { title: 'Tell us when you’re free.', line: 'We’ll write back with a time that works for both of us.' }
export const AWAY: AskWords = { title: 'We can’t show times right now', line: 'Leave your details and the days that suit you, and we’ll write back.' }
/** The app never said how a booking ended: it may have been made. */
export const UNSURE: AskWords = { title: 'We can’t tell if that worked', line: 'If you get an email with your time, it’s booked. If you don’t, leave your details and the days that suit you, and we’ll write back.' }
export const NOT_NOW: AskWords = { title: 'We can’t book that right now', line: 'Leave your details and the days that suit you, and we’ll write back with a time.' }

export function askPage(s: BookShell, things: readonly BookThing[], what: string | null, words: AskWords, opts: { typed?: Typed; bad?: string; preview?: boolean } = {}): string {
  const preview = !!opts.preview
  return `<div class="w book"><h1>Book a time</h1>${things.length ? `<div class="cols"><div>${choices(things, what, preview)}</div></div>` : ''}<div class="ask none-left" id="you"><div><h2>${e(words.title)}</h2><p class="soft">${e(words.line)}</p>${s.phone ? `<p>${orCall(s.phone, '')}</p>` : ''}</div>${opts.bad ? `<div>${oops('Something is missing', 'We need your name, a phone number or an email to answer you, and the days that suit you.')}${askForm(what, opts.typed ?? {}, opts.bad, preview)}</div>` : askForm(what, opts.typed ?? {}, undefined, preview)}</div></div>`
}

/** The week a visitor looks at, one day of it, and the form once a time is picked. */
function weekPage(s: BookShell, t: OpenWeek, picked: Picked, opts: { typed?: Typed; bad?: { field: string; say: string }; taken?: boolean; preview?: boolean }): string {
  const preview = !!opts.preview
  const thing = t.things.find((x) => x.id === t.what)!
  const typed = opts.typed ?? {}
  const open = (d: string | undefined) => t.days.find((x) => x.day === d)
  const first = t.days.find((d) => d.starts.length)
  const day = open(picked.at ? dayKey(localDate(Date.parse(picked.at), t.zone)) : undefined) ?? open(picked.day) ?? first ?? t.days[0]
  const at = day.starts.find((x) => Date.parse(x) === Date.parse(picked.at ?? ''))
  const week = { what: t.what, week: t.days[0].day }
  const days = t.days
    .map((d) => {
      const [weekday, number] = [dayWords(d.day, { weekday: 'short' }), String(parseDayKey(d.day)!.d)]
      return `<li><a href="${link(preview, { ...week, day: d.day })}" aria-label="${weekday} ${number}${d.starts.length ? '' : ', no times'}"${d.starts.length ? '' : ' class="none"'}${d === day ? ' aria-current="date"' : ''}><span>${weekday}</span><b>${number}</b></a></li>`
    })
    .join('')
  const dayName = dayWords(day.day, { weekday: 'long' })
  const times = day.starts.map((x) => `<li><a href="${link(preview, { ...week, day: day.day, at: x }, '#you')}"${x === at ? ' aria-current="true"' : ''}>${clock(x, t.zone)}</a></li>`).join('')
  const left = `<div>${choices(t.things, t.what, preview)}<div class="wk"><h2>${weekWords(t.days[0].day, t.days[6].day)}</h2>${t.before ? `<a class="go" href="${link(preview, { what: t.what, week: t.before })}" aria-label="The week before">${arrow('m15 18-6-6 6-6')}</a>` : ''}${t.after ? `<a class="go" href="${link(preview, { what: t.what, week: t.after })}" aria-label="The week after">${arrow('m9 18 6-6-6-6')}</a>` : ''}</div><ul class="days">${days}</ul><h2 class="day">${dayWords(day.day, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>${times ? `<ul class="times">${times}</ul>` : `<p class="soft">No times on ${dayName}.${first ? '' : ' Try another week.'}</p>`}<p class="zone">Times are in ${e(zoneWords(t.zone, dayAt(day.day)))}, where we are.</p></div>`
  const form = (inner: string) => `<form method="post" action="${preview ? '#' : BOOK_PATH}"><input type="hidden" name="what" value="${e(t.what)}">${inner}${trap}</form>`
  const place = thing.video ? 'Online' : thing.place
  let you: string
  if (opts.taken) {
    // What they typed can't travel in a link, so the other times are part of the form.
    const others = day.starts.length ? `<fieldset><legend>Other times on ${dayName}</legend><div class="times">${day.starts.map((x) => `<label><input type="radio" name="at" value="${e(x)}" required><span>${clock(x, t.zone)}</span></label>`).join('')}</div></fieldset>${details(thing, typed)}${button('Book this time', preview)}${fine(thing)}` : ''
    you = `<h2>That time was just taken</h2><p>${day.starts.length ? `Here are the other times on ${dayName}. What you typed is still here.` : `Nothing else is free on ${dayName}. Pick another day, or tell us which days suit you.`}</p>${day.starts.length ? form(others) : askForm(t.what, typed, undefined, preview)}`
  } else if (at) {
    const end = new Date(Date.parse(at) + thing.minutes * 60_000).toISOString()
    const say = opts.bad ? oops(opts.bad.field === 'email' && !typed.email ? 'Email is needed to book' : 'Look at this again', opts.bad.field === 'email' && !typed.email ? `That’s where the time and the link to change it go. Without one, you can ask for a time${s.phone ? ` or call <a class="tel" href="${e(s.phone.href)}">${e(s.phone.text)}</a>` : ''}.` : e(opts.bad.say)) : ''
    const instead = opts.bad?.field === 'email' && typed.phone ? '<button class="or" name="do" value="ask" formnovalidate>Ask for this time instead</button>' : ''
    you = `<h2>${shortWhen(at, t.zone)}</h2><p>${e(thing.title)}, ${span(at, end, t.zone)}${place ? `<br>${e(place)}` : ''}</p>${form(`<input type="hidden" name="at" value="${e(at)}">${say}${details(thing, typed, opts.bad?.field)}${button(`Book ${shortWhen(at, t.zone)}`, preview)}${instead}${fine(thing)}`)}`
  } else {
    you = `<h2>Pick a time</h2><p>${first ? 'Then leave your name and email here.' : `Nothing is free this week. ${t.after ? 'Look at the week after' : 'Call us'}, and leave your name and email here.`}</p>`
  }
  return `<div class="w book"><h1>Book a time</h1><p>Pick a time that suits you, ${thing.asksFirst ? 'and we’ll confirm it' : 'and it’s yours'}. ${orCall(s.phone)}</p><div class="cols">${left}<section class="you" id="you" aria-label="Your time">${you}</section></div></div>`
}

const noneFree = (until: string): AskWords => ({ title: `Every time is taken until ${dateWords(until)}.`, line: 'Tell us which days suit you, and we’ll write back with a time.' })

/** The page for what the app answered. Null: the website has no Book page. */
export function timesPage(s: BookShell, t: TimesAnswer, picked: Picked = {}, opts: { typed?: Typed; bad?: { field: string; say: string }; preview?: boolean } = {}): string | null {
  switch (t.answer) {
    case 'ok':
      return weekPage(s, t, picked, opts)
    case 'none_free':
      return askPage(s, t.things, t.what, noneFree(t.until), { typed: opts.typed, preview: opts.preview })
    case 'ask':
      return askPage(s, t.things, t.what, ASK, { typed: opts.typed, preview: opts.preview })
    case 'off':
      return null
  }
}

export function bookedPage(b: Booked, phone: BookShell['phone']): string {
  const when = `${fmt(Date.parse(b.start), b.zone, { weekday: 'long', month: 'long', day: 'numeric' })}, ${span(b.start, b.end, b.zone)}`
  const rows: Array<[string, string]> = [['What', b.title], ['When', `${when} (${zoneWords(b.zone, Date.parse(b.start))})`], ...(b.video ? [['Where', 'Online'] as [string, string]] : b.place ? [['Where', b.place] as [string, string]] : [])]
  const weekday = fmt(Date.parse(b.start), b.zone, { weekday: 'long' })
  return `<div class="w book done"><span class="tick" aria-hidden="true">${arrow('M5 12.5l4.5 4.5L19 7.5')}</span><h1>${b.asked ? `Thanks, ${e(firstName(b.name))}.` : `See you ${weekday}, ${e(firstName(b.name))}.`}</h1><p>${b.asked ? `We have your request, and the time is held for you. You’ll get an email at ${e(b.email)} when it’s confirmed.` : b.pending ? `The time is held for you. You’ll get an email at ${e(b.email)} when it’s confirmed.` : `Your time is booked. An email is on its way to ${e(b.email)}.`}</p><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${e(v)}</dd></div>`).join('')}</dl><p class="after">Something came up? ${b.change ? `<a href="${e(b.change)}" rel="noopener nofollow">Change or cancel</a>` : 'The link to change or cancel is in that email.'}${phone ? ` ${orCall(phone)}` : ''}</p></div>`
}

/** The answer to a post, as a page. */
export function answerPage(s: BookShell, a: BookAnswer, sent: { at: string; typed: Typed }, week: TimesAnswer | null): string | null {
  switch (a.answer) {
    case 'ok':
      return bookedPage(a.booked, s.phone)
    case 'taken':
      return weekPage(s, a.times, { day: a.day }, { typed: sent.typed, taken: true })
    case 'fix':
      return week ? timesPage(s, week, { at: sent.at }, { typed: sent.typed, bad: a }) : askPage(s, [], null, AWAY, { typed: sent.typed })
    case 'none_free':
      return askPage(s, a.things, a.what, { ...noneFree(a.until), title: `That time was just taken, and so is every other until ${dateWords(a.until)}.` }, { typed: sent.typed })
    case 'ask':
      return askPage(s, a.things, a.what, NOT_NOW, { typed: sent.typed })
    case 'off':
      return null
  }
}

/** The day `n` days after `key`. */
export const dayPlus = (key: string, n: number) => dayKey(addDays(parseDayKey(key)!, n))

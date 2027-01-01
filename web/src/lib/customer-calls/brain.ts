/**
 * What the agent says next on a customer's call. The voice (GPT-Live) only
 * talks; the listening step (./understand.ts) only reads what was said; this
 * decides, from the business's own rules, and every line it returns is ours.
 *
 * What it holds to, whatever a caller says:
 *   - a price is the business's rate times the sizes; nobody can change it;
 *   - only times that are open now, inside the hours, the notice, the days
 *     ahead and the jobs a day, are offered or taken;
 *   - nothing is booked without a yes said AFTER a read-back of exactly those
 *     details. A changed detail is a new read-back and a new yes;
 *   - "You're booked" only once it is saved;
 *   - a booking from before is changed only from the number that made it, and
 *     only once the caller gives its address. The address is never read out;
 *   - what is outside the rules is taken down for the owner, with no promise
 *     of when.
 *
 * Pure over {@link BrainDeps}.
 */
import type { OpenSlot } from '@/lib/customers/types'
import { dayKey, clockKey, jobWaits, milesBetween, neverTaken, offerWords, pickOffers, priceJob, priceWords, tripCents } from './policy'
import type { Place } from './geo'
import type { Heard } from './understand'
import { betweenWords, dayWords, itemsWords, money, sizesSaid, type CallDetails, type CallItem, type CallOutcome, type CallSettings, type WaitReason } from './types'

export interface TheirBooking {
  id: string
  startsAt: string
  endsAt: string
  address: string | null
  kind: string
}

export interface JobToBook {
  slot: OpenSlot
  name: string
  address: string
  items: CallItem[]
  totalCents: number | null
  feeCents: number
}

export type BookResult = { status: 'booked'; bookingId: string; quoteId: string | null } | { status: 'taken' } | { status: 'failed' }

export interface BrainDeps {
  locate(address: string): Promise<Place | null>
  /** Every open time inside the rules, soonest first. Throws when the calendar can't be read. */
  openSlots(exceptBookingId?: string): Promise<OpenSlot[]>
  book(job: JobToBook): Promise<BookResult>
  /** The caller's next booking, by the number they call from; null when there is none. */
  theirBooking(): Promise<TheirBooking | null>
  move(booking: TheirBooking, slot: OpenSlot): Promise<'moved' | 'moved_not_on_calendar' | 'taken' | 'failed'>
  now(): number
}

export interface BrainContext {
  settings: CallSettings
  /** "Liam", or "the owner". */
  owner: string
  /** The job word: "pickup". */
  kind: string
  timeZone: string
  leadHours: number
  horizonDays: number
  test: boolean
  /** They called from a number we can see. */
  hasNumber: boolean
}

export interface Step {
  say: string | null
  /** Hang up once it is said. */
  end?: boolean
}

/** Whether the agent had read `text` back, since that clock time, when the caller's yes began. */
export type SaidSince = (ms: number, text: string) => boolean

type Topic = 'job' | 'change' | 'message'

/** The same details are read back this often, then the owner confirms them. */
const READS_MAX = 3

const NUMBER = "What's the best number to reach you on?"
const ASK_DETAILS = (owner: string) => `Can I take the details and have ${owner} get back to you?`

export class CallBrain {
  readonly details: CallDetails = { name: null, phone: null, address: null, items: [], total_cents: null, fee_cents: null, miles: null, start: null, end: null, time_zone: null, wait: null, message: null, read_back: null, after: null }
  outcome: CallOutcome | null = null
  bookingId: string | null = null
  quoteId: string | null = null
  /** What was asked last, for the listening step. */
  asked: string | null = null

  private topic: Topic | null = null
  private place: Place | null = null
  private placedFor: string | null = null
  private triedPlace = 0
  private offered: OpenSlot[] = []
  private want: { day: string | null; time: string | null } = { day: null, time: null }
  private slot: OpenSlot | null = null
  private told = { price: '', trip: false, wait: null as WaitReason | null, taken: false }
  private theirs: TheirBooking | null = null
  private theirsKnown = false
  private theirsProven = false
  private triedTheirs = 0
  private askedTheirs = 0
  private toldTheirs = false
  /** What is for the owner, in the caller's words, and the day they wanted: `details.message` is both. */
  private notes: string | null = null
  private wanted: string | null = null
  /** The job or the change is the owner's now: a bare yes or no is about something else. */
  private handed = false
  /** Times the same details were read back. */
  private reads = 0
  /** What was read last, kept through a "no": the same details turned down are not new ones. */
  private readKey: string | null = null
  private pricePushed = 0
  private asking: 'message' | null = null

  constructor(
    private readonly ctx: BrainContext,
    private readonly deps: BrainDeps,
  ) {
    this.details.time_zone = ctx.timeZone
  }

  /** What is known, for the listening step. */
  known(): string {
    const d = this.details
    const tz = this.ctx.timeZone
    return [
      d.items.length ? `Items: ${d.items.map((i) => `${i.quantity} × ${i.what}${i.width && i.length ? `, ${i.width} by ${i.length} ft` : ''}`).join('; ')}` : null,
      d.name ? `Name: ${d.name}` : null,
      d.address ? `Address: ${d.address}` : null,
      this.offered.length ? `Times offered: ${this.offered.map((s) => `${dayKey(s.start, tz)} ${clockKey(s.start, tz)} (${dayWords(s.start, tz)})`).join(', ')}` : null,
      this.slot ? `Time picked: ${dayKey(this.slot.start, tz)} ${clockKey(this.slot.start, tz)}` : null,
      this.outcome === 'booked' ? 'The job is already booked on this call.' : null,
    ]
      .filter(Boolean)
      .join('\n')
  }

  /**
   * The next line. `heard` is what their latest words say, `ms` the call's
   * clock where those words end, and `saidSince` whether the agent had said a
   * line before their yes began (a yes to a read-back nobody heard is not a yes).
   */
  async next(heard: Heard, ms: number, words: string, saidSince: SaidSince): Promise<Step> {
    const yes = this.heardYes(heard, words)
    if (heard.name && !sameWords(heard.name, this.details.name)) this.details.name = heard.name.replace(/[.,]+$/, '')
    if (heard.phone) this.details.phone = heard.phone

    if (heard.intent === 'sales' && this.outcome !== 'booked' && this.outcome !== 'changed' && !this.details.items.length) {
      this.outcome = 'sales'
      return { say: "Thanks, we're not interested. Please take this number off your list. Bye.", end: true }
    }
    if (heard.intent === 'goodbye' && !(this.pendingYes() && yes)) return this.goodbye()

    if (heard.intent === 'problem') return this.message(heard, 'damage')
    if (heard.intent === 'person') return this.message(heard, 'wants_person')
    // In the middle of a job a question is noted, and the job goes on.
    const aside = this.topic === 'job' && this.outcome === null && this.details.items.length > 0 && !this.asking
    if (aside && this.details.total_cents !== null && /\b(price|rate|total|cost|how much|discount|cheaper|better|less|deal|expensive|high|lot)\b|\$/i.test(words) && !heard.items && !yes) {
      // Twice is an answer; a third time it is the owner's, not the same line for ever.
      if (++this.pricePushed > 2) {
        this.note(heard.message ?? `Asks about the price: ${words.slice(0, 200)}`)
        return this.handOver(`I'll have ${this.ctx.owner} go over the price with you.`)
      }
      return this.asideOn(`It's ${money(this.details.total_cents)}${this.ctx.settings.plus_tax ? ' plus tax' : ''}, and I can't change the price.`, heard, ms, words, saidSince)
    }
    if (heard.intent === 'question') {
      if (!aside) return this.message(heard, 'question')
      this.note(heard.message ?? `Asks: ${words.slice(0, 200)}`)
      return this.asideOn(`I don't have that one, so I'll ask ${this.ctx.owner}.`, heard, ms, words, saidSince)
    }
    // "The other one" about the job at hand is a correction, not a booking from before.
    const fromBefore = heard.intent === 'change' && !(this.topic === 'job' && this.details.items.length)
    if (this.topic === 'change' && heard.intent === 'job' && !this.theirs) {
      this.topic = 'job'
      this.outcome = null
      this.details.wait = null
      this.handed = false
    }
    if (fromBefore && this.topic !== 'change') {
      this.topic = 'change'
      this.asking = null
    }
    // What was asked for is being answered: still the message.
    if (this.asking === 'message' && heard.intent !== 'job') return this.message(heard, this.details.wait ?? 'wants_person')

    // Booked already on this call: a correction is the owner's to make.
    if (this.outcome === 'booked' || this.outcome === 'changed') {
      if (heard.items || heard.address || heard.day || heard.time) {
        const asks = heard.message ?? `Wants a change to the booking just made: ${words.slice(0, 200)}`
        this.note(asks)
        this.details.wait = 'change'
        return this.ask(`I'll pass that on to ${this.ctx.owner}, who will sort it out with you. Anything else today?`)
      }
      if (heard.answer === 'no') return this.goodbye()
      return this.ask('Anything else today?')
    }
    if (this.handed) {
      const more = heard.items || heard.address || heard.day || heard.time || (heard.intent === 'job' && !heard.answer)
      if (!more) return heard.answer === 'no' ? this.goodbye() : this.ask('Anything else today?')
      this.handed = false
    }
    if (this.topic === 'change') return this.change(heard, ms, yes, words, saidSince)
    if (heard.intent === 'job' || this.topic === 'job' || heard.items || heard.address || heard.day) {
      this.topic = 'job'
      this.asking = null
      return this.job(heard, ms, yes, words, saidSince)
    }
    return { say: null }
  }

  /** A yes in their own words, with nothing in them that takes it back. */
  private heardYes(heard: Heard, words: string): string | null {
    if (heard.answer !== 'yes') return null
    const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
    const quote = plain(heard.answerWords ?? '')
    if (!quote || !plain(words).includes(quote)) return null
    return /\b(no|not|don't|wait|actually|instead|but|except|wrong|hold on)\b/.test(plain(words)) ? null : (heard.answerWords ?? '').trim()
  }

  private pendingYes(): boolean {
    return !!this.details.read_back && !this.details.read_back.yes
  }

  /** Keep this for the owner, with what is kept already. */
  private note(text: string | null): void {
    if (text && !this.notes?.includes(text)) this.notes = (this.notes ? `${this.notes.replace(/[.\s]+$/, '')}. ${text}` : text).slice(0, 500)
    this.writeMessage()
  }

  private keepWanted(text: string | null): void {
    this.wanted = text
    this.writeMessage()
  }

  private writeMessage(): void {
    this.details.message = [this.notes, this.wanted].filter(Boolean).join('. ').replace('..', '.').slice(0, 600) || null
  }

  private noNumber(): boolean {
    return !this.ctx.hasNumber && !this.details.phone
  }

  private ask(say: string): Step {
    this.asked = say
    return { say }
  }

  /** Say this, then ask again for what the job still needs. */
  private goOn(first: string): Step {
    return { say: `${first} ${this.asked ? this.asked.split(/(?<=[.?!])\s+/).at(-1) : ''}`.trim() }
  }

  /** Answer an aside, and take what they gave in the same breath ("Dana. Does that include tax?"). It is never a yes. */
  private async asideOn(first: string, heard: Heard, ms: number, words: string, saidSince: SaidSince): Promise<Step> {
    if (!heard.name && !heard.phone && !heard.address && !heard.day && !heard.time && !heard.items) return this.goOn(first)
    const step = await this.job({ ...heard, answer: null, answerWords: null }, ms, null, words, saidSince)
    return step.say ? { ...step, say: `${first} ${step.say}` } : this.goOn(first)
  }

  private goodbye(): Step {
    const name = this.details.name?.split(' ')[0]
    // Hung up on the way to a booking: what they gave is the owner's to pick up.
    if (this.outcome === null && this.topic === 'job' && (this.details.items.length || this.details.address)) this.outcome = 'left'
    return { say: `Thanks for calling${name ? `, ${name}` : ''}. Have a good one.`, end: true }
  }

  // ── Something for the owner ───────────────────────────────────────────────

  private message(heard: Heard, reason: WaitReason): Step {
    const { owner } = this.ctx
    const d = this.details
    const first = this.asking !== 'message'
    const sorry = reason === 'damage' && d.wait !== 'damage' ? "I'm sorry about that. " : ''
    // A complaint stays one, whatever they ask for after it ("just have him call me").
    if (d.wait !== 'damage' && !this.handed && (first || reason !== 'wants_person')) d.wait = reason
    this.asking = 'message'
    this.note(heard.message)
    if (this.outcome !== 'booked' && this.outcome !== 'changed') this.outcome = reason === 'question' ? 'question' : 'message'
    if (!this.notes) {
      if (d.wait === 'damage') return this.ask(`I'm sorry about that. I'll get this to ${owner} now. Can you tell me what happened, and the name it was under?`)
      if (d.wait === 'question') return this.ask(`I don't have that one, so I'll ask ${owner}. What would you like to know, exactly?`)
      return this.ask(`Sure, I'll get a message to ${owner} right now. What should I say it's about?`)
    }
    if (!d.name) {
      const lead = d.wait === 'damage' ? `I'm sorry about that. I'll get this to ${owner} now.` : d.wait === 'question' ? `I don't have that one, so I'll ask ${owner}.` : 'Got it.'
      return this.ask(`${lead} What name should I put with it?`)
    }
    if (this.noNumber()) return this.ask(NUMBER)
    this.asking = null
    return this.ask(`${sorry}Thanks, ${d.name.split(' ')[0]}. I'll get that to ${owner}. Anything else?`)
  }

  // ── A job ─────────────────────────────────────────────────────────────────

  private async job(heard: Heard, ms: number, yes: string | null, words: string, saidSince: SaidSince): Promise<Step> {
    const { settings, owner, kind, timeZone } = this.ctx
    const d = this.details
    const say: string[] = []

    if (heard.items) d.items = heard.items
    if (heard.address && !sameWords(heard.address, d.address)) d.address = heard.address.replace(/[.,\s]+$/, '')

    // What the business doesn't take is said, and leaves the job.
    const refused = [...new Set(d.items.map((i) => neverTaken(i.what, settings.never)).filter((n): n is string => n !== null))]
    if (refused.length) {
      d.items = d.items.filter((i) => !neverTaken(i.what, settings.never))
      const why = settings.answers.find((a) => refused.some((r) => neverTaken(a.topic, [r])))?.text
      say.push(`Sorry, we don't take ${refused.join(' or ').toLowerCase()}.${why ? ` ${why}` : ''}`)
      if (!d.items.length) return this.ask([...say, 'Is there anything else I can help with?'].join(' '))
    }
    if (!d.items.length) return this.ask('Sure. What is it for, and what size is it?')

    const priced = priceJob(d.items, settings.prices)
    if (priced.status === 'size') return this.ask([...say, `What size is ${priced.item.quantity > 1 ? 'each' : 'the'} ${priced.item.what}? Rough feet are fine.`].join(' '))
    if (priced.status === 'which') return this.ask([...say, `Is that ${priced.options.map((o) => o.toLowerCase()).join(' or ')}?`].join(' '))
    d.total_cents = priced.status === 'ok' ? priced.cents : null
    if (priced.status === 'ok') {
      const price = priceWords(priced, settings.plus_tax)
      if (this.told.price !== price) {
        say.push(price)
        this.told.price = price
        // The price alone first: they may only have asked for that.
        if (!d.address && !heard.day && jobWaits(settings, { cents: priced.cents, miles: null }) !== 'big_job') return this.ask([...say, `Would you like to book a ${kind}?`].join(' '))
      }
    }
    if (heard.answer === 'no' && !this.pendingYes() && !d.address && !heard.items && !heard.day) return this.ask('No problem. Anything else I can help with?')

    if (heard.day || heard.time) {
      const day = heard.day ?? this.want.day ?? (this.slot ? dayKey(this.slot.start, timeZone) : null)
      this.want = { day, time: heard.time ?? (heard.day && heard.day !== this.want.day ? null : this.want.time) }
      this.slot = null
    }

    // Where: how far, and what the trip costs.
    if (d.address && this.placedFor !== d.address) {
      this.placedFor = d.address
      this.place = await this.deps.locate(d.address)
      this.triedPlace++
      this.told.trip = false
    }
    const miles = this.place && settings.base ? milesBetween(settings.base, this.place) : null
    d.miles = miles === null ? null : Math.round(miles)
    d.fee_cents = miles === null ? null : tripCents(settings, miles)

    let wait: WaitReason | null = priced.status === 'unknown' ? 'no_price' : jobWaits(settings, { cents: d.total_cents, miles })
    if (wait === null || wait === 'asked_first') wait = this.timeWait() ?? wait
    if (!wait && !d.address) return this.ask([...say, `What's the address, with the town or ZIP code?`].join(' '))
    if (!wait && !this.place && settings.base && this.triedPlace < 2) return this.ask([...say, "I couldn't find that address. Can you give me the street number and street again, with the ZIP code?"].join(' '))
    // No distance, no booking: near enough is not something to guess.
    if (!wait && miles === null) wait = 'no_place'
    if (wait) return this.waits(wait, say)
    d.wait = null
    // What made it wait is over: their note about it goes, and it is a job to book again.
    this.keepWanted(null)
    if (this.outcome === 'left') this.outcome = null

    if (!this.told.trip) {
      this.told.trip = true
      say.push(d.fee_cents ? `${cap(kind)} there is ${money(d.fee_cents)}.` : `${cap(kind)}'s free there.`)
    }

    // When.
    if (!this.slot) {
      const picked = await this.pick(say)
      if (picked) return picked
    }
    const slot = this.slot!
    d.start = slot.start
    d.end = slot.end
    if (!d.name) return this.ask([...say, 'What name should I put it under?'].join(' '))

    if (this.noNumber()) return this.ask([...say, NUMBER].join(' '))

    // The read-back, and the yes to exactly it.
    const key = JSON.stringify([d.name, d.address, d.items, d.total_cents, d.fee_cents, slot.start])
    if (d.read_back?.key === key && yes && ms > d.read_back.ms && saidSince(d.read_back.ms, d.read_back.text)) {
      d.read_back.yes = { words: yes, ms }
      return this.book(slot)
    }
    if (d.read_back?.key === key && heard.answer === 'no') {
      d.read_back = null
      return this.ask('What should I change?')
    }
    if (this.readKey === key && this.reads >= READS_MAX) return this.handOver(`I'll have ${owner} confirm that with you.`)
    return this.readBack(key, this.jobWords(slot), ms, say)
  }

  private jobWords(slot: OpenSlot): string {
    const d = this.details
    const { settings, timeZone } = this.ctx
    const things = itemsWords(d.items)
    const sizes = sizesSaid(d.items)
    return [
      `${dayWords(slot.start, timeZone, true)}, ${betweenWords(slot.start, slot.end, timeZone, true)}, at ${d.address}.`,
      `${cap(things)}${sizes ? `, ${sizes}, for ` : ', '}${money(d.total_cents ?? 0)}${settings.plus_tax ? ' plus tax' : ''}${d.fee_cents ? `, and ${money(d.fee_cents)} for the ${this.ctx.kind}` : ''}.`,
    ].join(' ')
  }

  private readBack(key: string, text: string, ms: number, say: string[]): Step {
    const had = this.details.read_back
    const name = this.details.name?.split(' ')[0]
    // The same details again: heard since they were first read, so a "yeah" in the middle takes nothing away.
    const same = had?.key === key
    this.reads = this.readKey === key ? this.reads + 1 : 1
    this.readKey = key
    this.details.read_back = { key, text, ms: same ? had.ms : ms }
    return this.ask([...say, `${had ? 'So' : `Let me read that back${name ? `, ${name}` : ''}`}: ${text} Is that right?`].join(' '))
  }

  /** The time they want can't be the agent's to give, whatever is open. */
  private timeWait(): WaitReason | null {
    const { day } = this.want
    if (!day) return null
    const { timeZone, leadHours, horizonDays } = this.ctx
    const now = this.deps.now()
    if (day > dayKey(now + horizonDays * 86_400_000, timeZone)) return 'too_late'
    // The last hour of that day is still inside the notice.
    return day < dayKey(now + leadHours * 3_600_000, timeZone) ? 'too_soon' : null
  }

  /** Take the time they want, or offer others. Null once there is a time. */
  private async pick(say: string[]): Promise<Step | null> {
    const { timeZone, owner } = this.ctx
    let open: OpenSlot[]
    try {
      open = await this.deps.openSlots(this.topic === 'change' ? this.theirs?.id : undefined)
    } catch {
      return this.waits('not_saved', say, `I can't see the calendar just now, so I'll have ${owner} set the time.`)
    }
    const { day, time } = this.want
    if (day && time) {
      const hit = open.find((s) => dayKey(s.start, timeZone) === day && clockKey(s.start, timeZone) === time)
      if (hit) {
        this.slot = hit
        return null
      }
    }
    const offers = pickOffers(open, this.want, timeZone)
    if (!offers.length) return this.waits('day_full', say, `I don't have an open time to give you, so I'll ask ${owner}.`)
    this.offered = offers
    const now = this.deps.now()
    const onDay = offers.some((s) => dayKey(s.start, timeZone) === day)
    const lead = day && time ? "That time isn't open. " : day && !onDay ? 'Nothing is open that day. ' : ''
    // The time asked for is gone: what they pick next is a new wish.
    this.want = { day: null, time: null }
    return this.ask([...say, `${lead}I have ${offerWords(offers, timeZone, now)}. Which works for you?`].join(' '))
  }

  private async book(slot: OpenSlot): Promise<Step> {
    const d = this.details
    const { owner, timeZone } = this.ctx
    const made = await this.deps.book({ slot, name: d.name!, address: d.address!, items: d.items, totalCents: d.total_cents ?? 0, feeCents: d.fee_cents ?? 0 }).catch((): BookResult => ({ status: 'failed' }))
    if (made.status === 'booked') {
      this.outcome = 'booked'
      this.bookingId = made.bookingId || null
      this.quoteId = made.quoteId
      return this.ask(`You're booked. If anything changes, just call this number.${this.ctx.test ? " This was a test, so it isn't on the calendar." : ''} Anything else today?`)
    }
    if (made.status === 'taken') {
      const gone = `${dayWords(slot.start, timeZone)} ${betweenWords(slot.start, slot.end, timeZone)} just went to someone else.`
      const day = dayKey(slot.start, timeZone)
      this.slot = null
      d.start = null
      d.end = null
      d.read_back = null
      const open = await this.deps.openSlots().catch((): OpenSlot[] => [])
      const offers = pickOffers(open.filter((s) => s.start !== slot.start), { day, time: clockKey(slot.start, timeZone) }, timeZone)
      if (offers.length) {
        this.offered = offers
        this.want = { day: null, time: null }
        return this.ask(`${gone} I have ${offerWords(offers, timeZone, this.deps.now())}. Does either work?`)
      }
      return this.waits('day_full', [gone], `I'll ask ${owner} about another time.`)
    }
    return this.handOver(`I couldn't save that just now, so it isn't booked yet. I'll get it to ${owner}, who will confirm it with you.`)
  }

  /** The whole job, not booked, is the owner's: nothing said next books it unless it is read back again. */
  private handOver(lead: string): Step {
    this.details.wait = 'not_saved'
    this.details.read_back = null
    this.readKey = null
    this.slot = null
    this.handed = true
    this.outcome = 'left'
    return this.ask(`${lead} Anything else today?`)
  }

  /** The job is the owner's to say yes to: why, then the details for it. */
  private waits(reason: WaitReason, say: string[], lead?: string): Step {
    const { owner, timeZone } = this.ctx
    const d = this.details
    d.wait = reason
    d.read_back = null
    this.outcome = 'left'
    if (this.want.day) {
      // Kept as they said it: the owner decides about it.
      const asked = `Wants ${dayWords(`${this.want.day}T12:00:00Z`, 'UTC', true)}${this.want.time ? ` at ${clockWords(this.want.time)}` : ''}`
      this.keepWanted(asked)
    }
    const parts = [...say]
    if (this.told.wait !== reason) {
      this.told.wait = reason
      const today = this.want.day === dayKey(this.deps.now(), timeZone)
      parts.push(
        lead ??
          {
            asked_first: `${owner} confirms every booking, so I'll pass this on.`,
            too_soon: `${today ? "Today's" : "That's"} too soon for me to book, so I'll ask ${owner}.`,
            too_late: `That's further ahead than I can book, so I'll ask ${owner}.`,
            day_full: `I don't have an open time to give you, so I'll ask ${owner}.`,
            too_far: `That's further out than I can book, so I'll ask ${owner}.`,
            big_job: `A job that size is one for ${owner}, so I'll pass it on.`,
            no_place: `I couldn't place that address, so I'll ask ${owner}.`,
            no_price: `I don't have a price for that, so I'll ask ${owner}.`,
            not_saved: `I'll have ${owner} set the time.`,
            damage: '',
            wants_person: '',
            question: '',
            change: '',
          }[reason],
      )
      if (!d.name || !d.address) parts.push(ASK_DETAILS(owner))
    }
    if (!d.name) return this.ask([...parts, 'What name should I put it under?'].join(' '))
    if (!d.address) return this.ask([...parts, "And what's the address?"].join(' '))
    if (this.noNumber()) return this.ask([...parts, NUMBER].join(' '))
    if (this.told.taken) return this.ask([...parts, `I've added that. Anything else?`].join(' '))
    this.told.taken = true
    return this.ask([...parts, `Thanks, ${d.name.split(' ')[0]}. I'll get that to ${owner}. Anything else?`].join(' '))
  }

  // ── A booking from before ─────────────────────────────────────────────────

  private async change(heard: Heard, ms: number, yes: string | null, words: string, saidSince: SaidSince): Promise<Step> {
    const { owner, timeZone } = this.ctx
    const d = this.details
    if (!this.theirsKnown) {
      this.theirsKnown = true
      this.theirs = await this.deps.theirBooking().catch(() => null)
    }
    const toOwner = (lead: string): Step => {
      d.wait = 'change'
      this.note(heard.message ?? (this.notes ? null : `Wants to change a booking: ${words.slice(0, 200)}`))
      this.handed = true
      this.slot = null
      d.read_back = null
      this.outcome = 'message'
      if (!d.name) {
        this.asking = 'message'
        return this.ask(`${lead} What name is it under?`)
      }
      return this.ask(`${lead} Anything else?`)
    }
    // Calling one off is the owner's to hear, and so is a booking from another number.
    if (!this.theirs) return toOwner(`I can't see a booking from this number, so I'll pass this on to ${owner}.`)
    if (/\b(cancel|call (it|that|this) off|don't need)\b/i.test(words)) return toOwner(`I'll let ${owner} know you want to cancel.`)

    if (heard.day || heard.time) {
      this.want = { day: heard.day ?? this.want.day ?? dayKey(this.theirs.startsAt, timeZone), time: heard.time ?? (heard.day && heard.day !== this.want.day ? null : this.want.time) }
      this.slot = null
    }
    if (heard.address && !this.theirsProven) {
      this.theirsProven = sameAddress(heard.address, this.theirs.address)
      if (!this.theirsProven && ++this.triedTheirs >= 2) return toOwner(`That isn't the address I have, so I'll pass this on to ${owner}.`)
    }
    // The number they call from can be faked: nothing about the booking is said before its address.
    if (!this.theirsProven) {
      // Someone who can't say it is passed on, not asked for ever.
      if (++this.askedTheirs > 2) return toOwner(`I can't change it without the address, so I'll pass this on to ${owner}.`)
      return this.ask(this.triedTheirs ? "That isn't the address I have. What's the address on the booking?" : "Sure. What's the address on the booking, so I know I have the right one?")
    }
    const hello = this.toldTheirs ? '' : `I have your ${this.theirs.kind} down for ${dayWords(this.theirs.startsAt, timeZone)} ${betweenWords(this.theirs.startsAt, this.theirs.endsAt, timeZone)}. `
    this.toldTheirs = true
    if (!this.want.day && !this.slot && !this.offered.length) return this.ask(`${hello}What time would you like instead?`)
    const wait = this.timeWait()
    if (wait) return toOwner(`That's ${wait === 'too_soon' ? 'too soon' : 'further ahead than I can book'}, so I'll ask ${owner}.`)
    if (!this.slot) {
      const picked = await this.pick([])
      if (picked) return picked
    }
    const slot = this.slot!
    const key = JSON.stringify(['move', this.theirs.id, slot.start])
    if (d.read_back?.key === key && yes && ms > d.read_back.ms && saidSince(d.read_back.ms, d.read_back.text)) {
      d.read_back.yes = { words: yes, ms }
      const moved = await this.deps.move(this.theirs, slot).catch(() => 'failed' as const)
      if (moved === 'moved' || moved === 'moved_not_on_calendar') {
        if (moved !== 'moved') this.note('The calendar refused the move, so its event is still at the old time: move it yourself')
        this.outcome = 'changed'
        this.bookingId = this.theirs.id
        d.start = slot.start
        d.end = slot.end
        d.after = { what: 'moved', from: this.theirs.startsAt, to: slot.start, at: new Date(this.deps.now()).toISOString(), told: true }
        return this.ask(`Done. Your ${this.theirs.kind} is now ${dayWords(slot.start, timeZone, true)}, ${betweenWords(slot.start, slot.end, timeZone, true)}.${this.ctx.test ? ' This was a test, so nothing changed.' : ''} Anything else today?`)
      }
      if (moved === 'taken') {
        this.slot = null
        d.read_back = null
        this.want = { day: dayKey(slot.start, timeZone), time: null }
        return (await this.pick(['That time just went to someone else.'])) ?? this.ask('Which other time works?')
      }
      return toOwner(`I couldn't save that just now, so your booking stays as it was. I'll pass this on to ${owner}.`)
    }
    if (d.read_back?.key === key && heard.answer === 'no') {
      d.read_back = null
      this.slot = null
      this.want = { day: null, time: null }
      return this.ask('What time would you like instead?')
    }
    if (d.read_back?.key === key && this.reads >= READS_MAX) return toOwner(`I'll have ${owner} confirm that with you.`)
    return this.readBack(key, `${dayWords(slot.start, timeZone, true)}, ${betweenWords(slot.start, slot.end, timeZone, true)}, instead of ${dayWords(this.theirs.startsAt, timeZone)}.`, ms, [])
  }
}

/** The same words, whatever the commas: said again, not changed. */
const sameWords = (a: string, b: string | null) => !!b && a.toLowerCase().replace(/[^a-z0-9]+/g, '') === b.toLowerCase().replace(/[^a-z0-9]+/g, '')

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function clockWords(time: string): string {
  const h = Number(time.slice(0, 2))
  return `${h % 12 === 0 ? 12 : h % 12}${time.endsWith('00') ? '' : time.slice(2)} ${h < 12 ? 'AM' : 'PM'}`
}

const STREET: Readonly<Record<string, string>> = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', place: 'pl', court: 'ct', west: 'w', east: 'e', north: 'n', south: 's' }
/** The house number and a word of the street's name are both right: they know the address. Pure. */
export function sameAddress(given: string, have: string | null): boolean {
  if (!have) return false
  const parts = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => STREET[w] ?? w)
  const a = parts(given)
  const b = parts(have)
  const number = a.find((w) => /^\d/.test(w))
  if (!number || number !== b.find((w) => /^\d/.test(w))) return false
  const common = new Set(Object.values(STREET))
  const name = (list: string[]) => list.slice(list.indexOf(number) + 1).filter((w) => !common.has(w)).map((w) => w.replace(/^(\d+)(st|nd|rd|th)$/, '$1'))
  return !!name(b)[0] && name(a).includes(name(b)[0])
}

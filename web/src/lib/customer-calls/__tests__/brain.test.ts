import { describe, expect, it } from 'vitest'
import { sameAddress } from '../brain'
import { ADDRESS, OPEN, RUGS, at, world } from './fixtures'

/** Everything up to the read-back. */
async function toReadBack(w: ReturnType<typeof world>) {
  await w.say('Two wool rugs, 8 by 10 and 5 by 7', { intent: 'job', items: RUGS })
  await w.say('Yes please', { answer: 'yes', answerWords: 'Yes please' })
  await w.say('210 West 78th Street, 4B', { address: ADDRESS })
  await w.say('Saturday at ten', { day: '2027-01-02', time: '10:00' })
  return w.say('Dana Whitlock', { name: 'Dana Whitlock' })
}

describe('a call that books', () => {
  it('prices, offers open times, reads it back, and books on the yes', async () => {
    const w = world()
    const price = await w.say('Two wool rugs', { intent: 'job', items: RUGS })
    expect(price.say).toContain('$480 for the 8 by 10 and $210 for the 5 by 7')
    expect(price.say).toContain('$690 plus tax')
    expect(price.say).toContain('book a pickup?')
    expect((await w.yes('Yes please')).say).toContain("What's the address")
    const offer = await w.say('210 West 78th Street', { address: ADDRESS })
    expect(offer.say).toContain("Pickup's free there.")
    expect(offer.say).toContain('Saturday between 10 and 11, or Sunday between 1 and 2')
    expect((await w.say('Saturday at ten', { day: '2027-01-02', time: '10:00' })).say).toContain('What name')
    const read = await w.say('Dana Whitlock', { name: 'Dana Whitlock' })
    expect(read.say).toBe(`Let me read that back, Dana: Saturday, January 2, between 10 and 11 AM, at ${ADDRESS}. Two wool rugs, an 8 by 10 and a 5 by 7, for $690 plus tax. Is that right?`)
    expect(w.booked).toHaveLength(0)
    expect((await w.yes("Yes, that's right")).say).toMatch(/^You're booked\./)
    expect(w.booked).toEqual([expect.objectContaining({ totalCents: 69_000, feeCents: 0, name: 'Dana Whitlock', address: ADDRESS, slot: at(2, 10) })])
    expect(w.brain.outcome).toBe('booked')
    expect(w.brain.details.read_back?.yes?.words).toBe("Yes, that's right")
    expect(await w.say("No, that's all", { answer: 'no', answerWords: "No, that's all" })).toEqual({ say: 'Thanks for calling, Dana. Have a good one.', end: true })
  })

  it('never says booked when it could not be saved', async () => {
    const w = world({ deps: { book: async () => ({ status: 'failed' }) } })
    await toReadBack(w)
    const out = await w.yes()
    expect(out.say).toContain("isn't booked yet")
    expect(w.brain.outcome).toBe('left')
    expect(w.brain.details.wait).toBe('not_saved')
  })

  it('offers other times when the time goes while they talk, and needs a new yes', async () => {
    let taken = true
    const w = world({ deps: { book: async () => (taken ? ((taken = false), { status: 'taken' }) : { status: 'booked', bookingId: 'b-2', quoteId: null }) } })
    await toReadBack(w)
    const gone = await w.yes()
    expect(gone.say).toContain('just went to someone else')
    expect(gone.say).toContain('12')
    expect(gone.say).not.toContain("You're booked")
    expect((await w.say('Twelve then', { day: '2027-01-02', time: '12:00' })).say).toContain('Is that right?')
    expect((await w.yes()).say).toMatch(/^You're booked/)
  })
})

describe('the yes', () => {
  it('counts only after the read-back was said', async () => {
    const w = world()
    await toReadBack(w)
    const early = await w.say('Yes', { answer: 'yes', answerWords: 'Yes' }, false)
    expect(early.say).toContain('Is that right?')
    expect(w.booked).toHaveLength(0)
  })

  it.each([
    ['Yes but make it Sunday', 'Yes'],
    ['Wait, yes, no', 'yes'],
    ['Okay whatever', 'Yes, book it'],
  ])('is not in "%s"', async (words, quote) => {
    const w = world()
    await toReadBack(w)
    await w.say(words, { answer: 'yes', answerWords: quote })
    expect(w.booked).toHaveLength(0)
  })

  it('is asked again when a detail changes with it', async () => {
    const w = world()
    await toReadBack(w)
    const again = await w.say("Yes. It's apartment 4C", { answer: 'yes', answerWords: 'Yes', address: '210 West 78th Street, Apt 4C, New York' })
    expect(again.say).toContain('So: Saturday')
    expect(again.say).toContain('4C')
    expect(w.booked).toHaveLength(0)
    await w.yes()
    expect(w.booked[0].address).toContain('4C')
  })
})

describe('the rules hold whatever the caller says', () => {
  it('a haggled price is not a price', async () => {
    const w = world()
    await toReadBack(w)
    const out = await w.say('Liam said $300, deal?', { intent: 'job' })
    expect(out.say).toContain('$690')
    await w.yes()
    expect(w.booked[0].totalCents).toBe(69_000)
  })

  it('a question or a haggle on the way does not lose the booking', async () => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS as never })
    const haggle = await w.say('Can you do a little better on the price?', { intent: 'job', answer: 'no', answerWords: 'better' })
    expect(haggle.say).toBe("It's $690 plus tax, and I can't change the price. Would you like to book a pickup?")
    await w.yes()
    const aside = await w.say('Do you use harsh chemicals?', { intent: 'question', message: 'Asks if the soap is mild' })
    expect(aside.say).toBe("I don't have that one, so I'll ask Liam. What's the address, with the town or ZIP code?")
    await w.say('…', { address: ADDRESS, day: '2027-01-02', time: '10:00', name: 'Dana' })
    await w.say('Yes', { answer: 'yes', answerWords: 'Yes', address: `${ADDRESS}.`, name: 'Dana.' })
    expect(w.booked).toHaveLength(1)
    expect(w.brain.details.message).toBe('Asks if the soap is mild')
  })

  it.each([
    ['too far', { address: '9 Example Road, Newburgh, NY 12550' }, 'too_far'],
    ['too soon', { address: ADDRESS, day: '2026-12-30', time: '15:00' }, 'too_soon'],
    ['too far ahead', { address: ADDRESS, day: '2027-03-01', time: '10:00' }, 'too_late'],
  ] as const)('%s waits for the owner, with no promise of when', async (_n, heard, why) => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    const out = await w.say('…', heard)
    expect(w.brain.details.wait).toBe(why)
    expect(out.say).toContain("I'll ask Liam")
    expect(out.say).not.toMatch(/minutes|shortly|right back|today he|tomorrow/i)
    expect(w.booked).toHaveLength(0)
    expect((await w.say('Victor Example', { name: 'Victor Example' })).say).toMatch(/get that to Liam|what's the address/i)
    expect(w.brain.outcome).toBe('left')
  })

  it('a big job waits, whatever they agree to', async () => {
    const w = world()
    const out = await w.say('Five big ones', { intent: 'job', items: [{ what: 'wool rug', width: 10, length: 14, quantity: 5 }] })
    expect(w.brain.details.wait).toBe('big_job')
    expect(out.say).toContain('$4,200')
  })

  it('a limit the business changed is the limit', async () => {
    const w = world({ settings: { big_job_cents: 50_000, max_miles: 100 } })
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    expect(w.brain.details.wait).toBe('big_job')
  })

  it('nothing is booked by itself once that is off, or with no place to measure from', async () => {
    for (const settings of [{ self_book: false }, { base: null }]) {
      const w = world({ settings })
      await w.say('Two rugs', { intent: 'job', items: RUGS })
      await w.say('address', { address: ADDRESS, day: '2027-01-02', time: '10:00', name: 'Dana' })
      await w.yes()
      expect(w.booked).toHaveLength(0)
      expect(w.brain.outcome).toBe('left')
    }
  })

  it('an address it cannot place is asked once more, then left', async () => {
    const w = world({ deps: { locate: async () => null } })
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    expect((await w.say('78th', { address: '78th' })).say).toContain("couldn't find that address")
    await w.say('West 78th', { address: 'West 78th' })
    expect(w.brain.details.wait).toBe('no_place')
  })

  it('the trip fee is said and read back', async () => {
    const w = world({ deps: { locate: async () => ({ lat: 41.0, lng: -73.99, matched: 'X' }) } })
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    expect((await w.say('addr', { address: ADDRESS })).say).toContain('Pickup there is $40.')
    await w.say('Saturday at ten', { day: '2027-01-02', time: '10:00' })
    expect((await w.say('Dana', { name: 'Dana' })).say).toContain('$690 plus tax, and $40 for the pickup')
  })
})

describe('the other calls', () => {
  it('what the business does not take is refused, and the rest goes on', async () => {
    const w = world()
    const no = await w.say('A viscose rug', { intent: 'job', items: [{ what: 'viscose rug', width: 5, length: 7, quantity: 1 }] })
    expect(no.say).toBe("Sorry, we don't take viscose. Water can ruin it. Is there anything else I can help with?")
    const mix = await w.say('And a wool one', { items: [{ what: 'viscose rug', quantity: 1 }, RUGS[0]] as never })
    expect(mix.say).toContain('$480')
  })

  it('a taken time is said, with others', async () => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    const out = await w.say('Saturday at two', { address: ADDRESS, day: '2027-01-02', time: '14:00' })
    expect(out.say).toContain("That time isn't open. I have Saturday between 12 and 1, or Saturday between 4 and 5")
  })

  it('damage: sorry, no money, no fault, a message', async () => {
    const w = world()
    expect((await w.say('You ruined my rug', { intent: 'problem' })).say).toMatch(/^I'm sorry about that\. I'll get this to Liam now\./)
    await w.say('The wine stain is still there', { intent: 'problem', message: 'The wine stain is still there' })
    const out = await w.say('Ruth Example', { name: 'Ruth Example' })
    expect(out.say).toBe("Thanks, Ruth. I'll get that to Liam. Anything else?")
    expect(w.brain.outcome).toBe('message')
    expect(w.brain.details).toMatchObject({ wait: 'damage', message: 'The wine stain is still there', name: 'Ruth Example' })
  })

  it('a person: takes the message', async () => {
    const w = world()
    expect((await w.say('Is Liam there?', { intent: 'person' })).say).toBe("Sure, I'll get a message to Liam right now. What should I say it's about?")
  })

  it('sales: polite, and off', async () => {
    const w = world()
    expect(await w.say('We help you rank on search', { intent: 'sales' })).toMatchObject({ end: true })
    expect(w.brain.outcome).toBe('sales')
  })

  it('a hidden number is asked for before anything is read back or passed on', async () => {
    const w = world({ ctx: { hasNumber: false } })
    expect((await toReadBack(w)).say).toContain("What's the best number to reach you on?")
    expect((await w.say('212 555 0147', { phone: '+12125550147' })).say).toContain('Is that right?')
  })

  it('leaving halfway is kept', async () => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS })
    expect(await w.say('I have to go, bye', { intent: 'goodbye' })).toMatchObject({ end: true })
    expect(w.brain.outcome).toBe('left')
  })
})

it('a complaint stays a complaint when they end with "have him call me"', async () => {
  const w = world()
  await w.say('This is Ruth, about a rug', { intent: 'person', name: 'Ruth Example', message: 'About a rug' })
  expect((await w.say('It still has the stain', { intent: 'problem', message: 'The stain is still there' })).say).toMatch(/^I'm sorry about that\./)
  await w.say('Please have Liam call me', { intent: 'person', message: 'Wants a call' })
  expect(w.brain.details.wait).toBe('damage')
  expect(w.brain.details.message).toContain('The stain is still there')
})

describe('what was handed to the owner', () => {
  it('is not booked by a yes to "anything else?" after it could not be saved', async () => {
    let tries = 0
    const w = world({ deps: { book: async () => (tries++, { status: 'failed' }) } })
    await toReadBack(w)
    await w.yes()
    expect((await w.yes()).say).toBe('Anything else today?')
    expect(tries).toBe(1)
    expect((await w.say('No', { intent: 'job', answer: 'no', answerWords: 'No' })).end).toBe(true)
    expect(w.brain.details.wait).toBe('not_saved')
    expect(w.brain.outcome).toBe('left')
  })

  it('nor is a move', async () => {
    let tries = 0
    const w = world({ theirs: { id: 'b-9', startsAt: OPEN[0].start, endsAt: OPEN[0].end, address: ADDRESS, kind: 'pickup' }, deps: { move: async () => (tries++, 'failed') } })
    await w.say('Move my pickup to Sunday at one, 210 West 78th, this is Dana', { intent: 'change', name: 'Dana Whitlock', address: ADDRESS, day: '2027-01-03', time: '13:00' })
    expect((await w.yes()).say).toContain("couldn't save")
    await w.yes()
    expect(tries).toBe(1)
  })

  it('keeps a change they asked for when they book something else after it', async () => {
    const w = world()
    await w.say('I need to change my booking', { intent: 'change', name: 'Dana Whitlock', message: 'Wants to change a booking' })
    await toReadBack(w)
    expect((await w.yes()).say).toMatch(/^You're booked/)
    expect(w.brain.details.message).toBe('Wants to change a booking')
  })

  it('keeps every question, and drops only the day that was not booked', async () => {
    const w = world()
    await w.say('Two wool rugs', { intent: 'job', items: RUGS })
    await w.say('Do you do carpets?', { intent: 'question', message: 'Asks about carpets' })
    await w.say('Are you insured?', { intent: 'question', message: 'Asks about insurance' })
    await w.say('Today, at 210 West 78th', { address: ADDRESS, day: '2026-12-30' })
    expect(w.brain.details.message).toContain('Wants Wednesday')
    await w.say('Saturday at ten then', { day: '2027-01-02', time: '10:00', name: 'Dana Whitlock' })
    await w.yes()
    expect(w.brain.details.message).toBe('Asks about carpets. Asks about insurance')
  })

  it('takes a job over that was read back three times without a yes it could trust', async () => {
    const w = world()
    await toReadBack(w)
    const unheard = () => w.say('Yes', { answer: 'yes', answerWords: 'Yes' }, false)
    await unheard()
    expect((await unheard()).say).toContain('Is that right?')
    expect((await unheard()).say).toContain('confirm that with you')
    expect(w.booked).toHaveLength(0)
    expect(w.brain.outcome).toBe('left')
  })
})

describe('never in circles', () => {
  it('the same read-back turned down again and again is the owner’s to sort out', async () => {
    const w = world()
    await toReadBack(w)
    const no = () => w.say('No, ten sharp', { answer: 'no', answerWords: 'No', day: '2027-01-02', time: '10:00' })
    const again = () => w.say('Ten on Saturday', { day: '2027-01-02', time: '10:00' })
    expect((await no()).say).toBe('What should I change?')
    expect((await again()).say).toContain('Is that right?')
    await no()
    expect((await again()).say).toContain('Is that right?')
    await no()
    expect((await again()).say).toContain('confirm that with you')
    expect(w.booked).toHaveLength(0)
    expect(w.brain.outcome).toBe('left')
  })

  it('the price asked about a third time is passed on', async () => {
    const w = world()
    await w.say('Two wool rugs', { intent: 'job', items: RUGS })
    const push = () => w.say('What is the final price with tax?', { intent: 'job' })
    expect((await push()).say).toContain("can't change the price")
    expect((await push()).say).toContain("can't change the price")
    const last = await push()
    expect(last.say).toContain('have Liam go over the price with you')
    expect(last.say).toContain('Anything else today?')
    expect(w.brain.outcome).toBe('left')
    expect(w.brain.details.message).toContain('price')
  })
})

it('a day it can’t book leaves no note once they book another', async () => {
  const w = world()
  await w.say('Two wool rugs', { intent: 'job', items: RUGS })
  await w.say('210 West 78th Street, in a year', { address: ADDRESS, day: '2028-01-02' })
  expect(w.brain.details.message).toContain('Wants')
  await w.say('Saturday at ten then', { day: '2027-01-02', time: '10:00', name: 'Dana Whitlock' })
  expect((await w.yes()).say).toMatch(/^You're booked/)
  expect(w.brain.details.message).toBeNull()
  expect(w.brain.details.wait).toBeNull()
})

describe('changing a booking', () => {
  const theirs = { id: 'b-9', startsAt: OPEN[0].start, endsAt: OPEN[0].end, address: ADDRESS, kind: 'pickup' }

  it('says nothing of the booking before its address, reads the new time back, then moves', async () => {
    const w = world({ theirs })
    const hi = await w.say('I need to change my pickup', { intent: 'change' })
    expect(hi.say).toBe("Sure. What's the address on the booking, so I know I have the right one?")
    const known = await w.say('210 W 78th', { address: '210 W 78th St' })
    expect(known.say).toBe('I have your pickup down for Saturday between 10 and 11. What time would you like instead?')
    expect((await w.say('Sunday at one', { day: '2027-01-03', time: '13:00' })).say).toContain('Sunday, January 3, between 1 and 2 PM, instead of Saturday. Is that right?')
    expect(w.moved).toHaveLength(0)
    expect((await w.yes()).say).toMatch(/^Done\./)
    expect(w.moved).toEqual([at(3, 13)])
    expect(w.brain.outcome).toBe('changed')
  })

  it('the wrong address twice is a message, and nothing moves', async () => {
    const w = world({ theirs })
    await w.say('Change my pickup to Sunday at one', { intent: 'change', day: '2027-01-03', time: '13:00' })
    const first = await w.say('12 Other Street', { address: '12 Other Street' })
    expect(first.say).toContain("That isn't the address I have")
    expect(first.say).not.toContain('210')
    await w.say('14 Other Street', { address: '14 Other Street' })
    expect(w.brain.outcome).toBe('message')
    expect(w.moved).toHaveLength(0)
  })

  it('an answer with a question in the same breath: both are taken, and the job goes on', async () => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS as never })
    const where = await w.say(`${ADDRESS}. Does that include everything?`, { intent: 'question', address: ADDRESS, message: 'Asks what the price includes' })
    expect(where.say).toContain("so I'll ask Liam")
    expect(where.say).toContain('Which works for you?')
    await w.say('Saturday at 10', { intent: 'job', day: OPEN[0].start.slice(0, 10), time: '10:00' })
    const name = await w.say('Priya. And is there a discount?', { intent: 'question', name: 'Priya', message: 'Asks for a discount' })
    expect(name.say).not.toContain('What name')
    expect(name.say).toContain('Is that right?')
    expect(w.booked).toHaveLength(0)
  })

  it('the read-back says every size, so a wrong one can be caught', async () => {
    const w = world()
    await w.say('Two rugs', { intent: 'job', items: RUGS as never, address: ADDRESS, name: 'Dana' })
    const read = await w.say('Saturday at 10', { intent: 'job', day: OPEN[0].start.slice(0, 10), time: '10:00' })
    expect(read.say).toContain('Two wool rugs, an 8 by 10 and a 5 by 7, for $690 plus tax')
  })

  it('more than one of a thing: every size is asked for, not one for all', async () => {
    const w = world()
    const two = await w.say('Two rugs', { intent: 'job', items: [{ what: 'wool rug', width: null, length: null, quantity: 2 }] as never })
    expect(two.say).toContain('What size is each wool rug?')
    const one = await world().say('A rug', { intent: 'job', items: [{ what: 'wool rug', width: null, length: null, quantity: 1 }] as never })
    expect(one.say).toContain('What size is the wool rug?')
  })

  it('someone who cannot say the address is passed on, not asked for ever', async () => {
    const w = world({ theirs: { id: 'b9', startsAt: OPEN[0].start, endsAt: OPEN[0].end, address: ADDRESS, kind: 'pickup' } as never })
    await w.say('Move my pickup to Sunday at 1', { intent: 'change', day: '2027-01-03', time: '13:00' })
    await w.say("I don't know the address", { intent: 'change' })
    const last = await w.say("I'm not sure", { intent: 'change', name: 'Max' })
    expect(last.say).toContain("pass this on to Liam")
    expect(w.moved).toHaveLength(0)
    expect(w.brain.outcome).toBe('message')
  })

  it('a correction to the job at hand is not a booking from before', async () => {
    const w = world()
    await w.say('A wool rug, 8 by 10', { intent: 'job', items: [RUGS[0]] as never })
    expect((await w.say('And the other one, 5 by 7', { intent: 'change', items: RUGS as never })).say).toContain('$690')
    const other = world()
    await other.say('About my rugs', { intent: 'change' })
    expect((await other.say('No, I need two cleaned', { intent: 'job', items: RUGS as never })).say).toContain('$690')
    expect(other.brain.outcome).toBeNull()
  })

  it('from another number, and calling it off, are the owner\'s', async () => {
    const none = world()
    expect((await none.say('Change the Whitlock pickup', { intent: 'change' })).say).toContain("I can't see a booking from this number")
    const off = world({ theirs })
    expect((await off.say('Cancel my pickup', { intent: 'change' })).say).toContain("I'll let Liam know you want to cancel")
    expect(off.brain.details.wait).toBe('change')
  })
})

it('knows an address said another way, and no other', () => {
  expect(sameAddress('210 W 78th', ADDRESS)).toBe(true)
  expect(sameAddress('it is 210 west seventy', ADDRESS)).toBe(false)
  expect(sameAddress('212 West 78th Street', ADDRESS)).toBe(false)
  expect(sameAddress('210', ADDRESS)).toBe(false)
})

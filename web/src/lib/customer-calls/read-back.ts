/**
 * Whether the voice really read a booking back. It speaks in its own way, and
 * its transcript writes numbers as figures or as words, so what is held to is
 * the content: the day, the hour it starts, the street number and every price,
 * and no price that isn't ours. Pure.
 */
const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const WORDS: ReadonlyMap<string, number> = new Map([...UNITS.map((w, i): [string, number] => [w, i]), ...TENS.map((w, i): [string, number] => [w, (i + 2) * 10]), ['oh', 0], ['noon', 12]])
const DAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi

const SIZE = /\S+ by \S+|\d+'?\s*[x×]\s*\d+'?/gi

interface Said {
  /** What the number may be: "six ninety" is 690, and so is "six hundred ninety". */
  values: number[]
  /** Said as an amount of money. */
  money: boolean
}

/** The amounts written in a text: "$1,200.50". Pure. */
export function amountsIn(text: string): number[] {
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g)].map((m) => Number(m[1].replace(/,/g, '')))
}

/** Every number in a text, in figures or words, in order. Pure. */
export function numbersSaid(text: string): Said[] {
  const tokens = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\$|\d+(?:\.\d+)?|[a-z]+/g) ?? []
  const out: Said[] = []
  for (let i = 0; i < tokens.length; i++) {
    const dollar = tokens[i - 1] === '$'
    const run: string[] = []
    let j = i
    for (; j < tokens.length; j++) {
      const t = tokens[j]
      const scale = t === 'hundred' || t === 'thousand'
      if (scale ? run.length > 0 || tokens[j - 1] === 'a' : /^\d/.test(t) ? run.length === 0 : WORDS.has(t) && !/^\d+$/.test(run.length === 1 ? run[0] : '')) run.push(t)
      // "six hundred and ninety", but not "ten and eleven".
      else if (t === 'and' && /^(hundred|thousand)$/.test(run.at(-1) ?? '') && WORDS.has(tokens[j + 1] ?? '')) continue
      else break
    }
    if (!run.length) continue
    let total = 0
    let part = 0
    for (const t of run) {
      if (t === 'hundred') part = (part || 1) * 100
      else if (t === 'thousand') {
        total += (part || 1) * 1000
        part = 0
      } else part += WORDS.get(t) ?? Number(t)
    }
    const values = [total + part]
    // Said digit by digit or in pairs: "two ten", "one oh five", "seventy eight" (which the sum has right).
    if (run.length > 1 && !run.some((t) => t === 'hundred' || t === 'thousand')) values.push(Number(run.map((t) => WORDS.get(t) ?? t).join('')))
    out.push({ values, money: dollar || /^dollars?$/.test(tokens[j] ?? '') })
    i = j - 1
  }
  return out
}

/** `text` is the read-back as we wrote it, `said` everything the voice said since, `allowed` the amounts we gave it. */
export function wasRead(said: string, text: string, allowed: ReadonlySet<number>): boolean {
  const day = text.match(DAY)?.[0].toLowerCase()
  const hour = Number(text.match(/\bbetween (\d{1,2})/)?.[1])
  if (!day || !hour) return false
  const street = text.match(/\bat (\d+)\b/)?.[1]
  const needed = [hour, ...(street ? [Number(street)] : []), ...amountsIn(text)]
  // From each time the day was named: one reading that was right is enough, and one with a wrong price is not.
  for (const m of said.matchAll(DAY)) {
    if (m[0].toLowerCase() !== day) continue
    // A size is neither the hour nor a price: the 10 of "8 by 10" must not pass for ten o'clock.
    const heard = numbersSaid(said.slice(m.index).replace(SIZE, ' , '))
    if (heard.some((h) => h.money && !h.values.some((v) => allowed.has(v)))) continue
    // Each needs a number of its own: a fee that equals the hour is still said.
    const left = [...heard]
    if (needed.every((n) => {
      const at = left.findIndex((h) => h.values.includes(n))
      return at >= 0 && (left.splice(at, 1), true)
    })) return true
  }
  return false
}

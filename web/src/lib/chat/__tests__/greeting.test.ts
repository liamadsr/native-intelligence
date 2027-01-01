import { describe, it, expect } from 'vitest'
import { firstNameOf, greetingFor, greetingLine } from '../greeting'

describe('greeting', () => {
  it('follows the local hour: morning 5–12, afternoon 12–17, evening 17–24, "Hello" 0–5', () => {
    const hours: [number, string][] = [
      [0, 'Hello'], [4, 'Hello'], [5, 'Good morning'], [11, 'Good morning'], [12, 'Good afternoon'],
      [16, 'Good afternoon'], [17, 'Good evening'], [23, 'Good evening'],
    ]
    for (const [hour, words] of hours) expect(greetingFor(hour), String(hour)).toBe(words)
  })

  it('greets by first name when there is one, and plainly when not', () => {
    expect(greetingLine(19, 'Sam Rivera')).toBe('Good evening, Sam')
    expect(greetingLine(19, '  Zoë  ')).toBe('Good evening, Zoë')
    expect(greetingLine(9, null)).toBe('Good morning')
    expect(greetingLine(9, '')).toBe('Good morning')
  })

  it('never greets an email address, a number or a runaway string', () => {
    expect(firstNameOf('sam@example.com')).toBeNull()
    expect(firstNameOf('12345')).toBeNull()
    expect(firstNameOf('x'.repeat(40))).toBeNull()
  })
})

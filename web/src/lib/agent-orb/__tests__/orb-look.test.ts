import { describe, expect, it } from 'vitest'
import { COLORS, HATS } from '@/components/agent-orb/ni-orb'
import { DEFAULT_ORB_LOOK, parseOrbLook, sameOrbLook } from '../orb-look'

describe('parseOrbLook', () => {
  it('keeps every look a person can pick', () => {
    for (const color of Object.keys(COLORS)) for (const hat of HATS) expect(parseOrbLook({ color, hat, wear: 'gold' })).toEqual({ color, hat, wear: 'gold' })
  })

  it('offers white first, all colors next, and a beret or a beanie', () => {
    expect(Object.keys(COLORS).slice(0, 2)).toEqual(['white', 'all'])
    expect(Object.keys(COLORS)).toHaveLength(15)
    expect(HATS).toEqual(['none', 'beret', 'beanie'])
  })

  it('drops a hat there no longer is and everything it does not know, and keeps the rest', () => {
    expect(parseOrbLook({ color: 'coral', hat: 'crown', wear: 'teal', glasses: 'shades', mouth: true, headphones: true })).toEqual({ color: 'coral', hat: 'none', wear: 'teal' })
    expect(parseOrbLook({ color: 'toString', hat: 'beret', wear: 'constructor' })).toEqual({ color: 'white', hat: 'beret', wear: 'black' })
    expect(parseOrbLook({})).toEqual(DEFAULT_ORB_LOOK)
  })

  it('is null for what is no look', () => {
    for (const bad of [null, undefined, 'violet', 3, ['violet']]) expect(parseOrbLook(bad)).toBeNull()
  })

  it('tells two looks apart', () => {
    expect(sameOrbLook({ ...DEFAULT_ORB_LOOK }, DEFAULT_ORB_LOOK)).toBe(true)
    expect(sameOrbLook({ ...DEFAULT_ORB_LOOK, wear: 'gold' }, DEFAULT_ORB_LOOK)).toBe(false)
  })
})

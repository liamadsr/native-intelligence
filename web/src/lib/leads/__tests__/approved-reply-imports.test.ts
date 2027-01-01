import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(join(process.cwd(), 'src/lib', path), 'utf8')

describe('a yes to a lead reply stays out of the approvals loop (it crashed next build)', () => {
  it('approvals.ts reaches leads only through approved-reply.ts', () => {
    const leads = [...read('safety/approvals.ts').matchAll(/['"]@\/lib\/leads\/([^'"]+)['"]/g)].map((m) => m[1])
    expect(new Set(leads)).toEqual(new Set(['approved-reply']))
  })

  it('approved-reply.ts imports neither approvals.ts nor text-owner.ts', () => {
    expect(read('leads/approved-reply.ts')).not.toMatch(/(?:from |import\()\s*['"][^'"]*(?:safety\/approvals|text-owner)['"]/)
  })
})

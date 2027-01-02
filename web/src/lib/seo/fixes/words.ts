/**
 * The words a fix puts on a page (a title, a description, a main heading) and
 * which page a link goes to, written before anything is changed: what the
 * person is shown is what goes in, and they can change it.
 *
 * ONLY WHAT THE PAGE SAYS. The prompt says it, and {@link fromThePage} holds
 * it: every number, price and address in the words has to be on the page, and
 * most of the other words too. Words that fail are written once more, then
 * left out with a reason. Nothing is ever made up to fill a gap.
 *
 * One small call per batch of pages on the utility agent
 * (`seo_fix_words`). Page text is fenced as data.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { z } from 'zod'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import type { CrawledPageResult } from '../audit/types'
import { pageName, pathOf } from './page-name'

export type WordsTask = 'title' | 'description' | 'heading' | 'link' | 'link_from' | 'link_to'

export interface WordsAsk {
  task: WordsTask
  page: Pick<CrawledPageResult, 'url' | 'title' | 'metaDescription' | 'h1Text' | 'bodyText'>
  /** A dead link: its words on the page, and where it went. */
  link?: { words: string | null; target: string }
}

export interface Choice {
  url: string
  title: string | null
  h1: string | null
}

export type WordsAnswer = { words: string } | { choice: Choice } | { none: true }

export interface WordsDeps {
  run?: typeof runUtilityTask
}

const PAGE_TEXT = 2_500
const PER_CALL = 6
const CHOICES_MAX = 60

const AnswerSchema = z.object({
  pages: z.array(z.object({ number: z.number().int(), words: z.string().nullable(), choice: z.number().int().nullable() })),
})

const LIMITS: Partial<Record<WordsTask, [number, number]>> = { title: [10, 60], description: [70, 160], heading: [3, 70] }

const wordsIn = (s: string) => s.toLowerCase().match(/[\p{L}][\p{L}'’-]{3,}/gu) ?? []
const stem = (w: string) => w.replace(/['’]s$/, '').slice(0, 5)

/**
 * Whether words say only what the source says: every number, price, email and
 * web address of theirs is in it, and at least three in four of their longer
 * words (by their first letters, so "delivery" matches "deliver"). Pure.
 */
export function fromThePage(words: string, source: string): boolean {
  const flat = source.toLowerCase().replace(/\s+/g, ' ')
  const exact = words.toLowerCase().match(/[$€£]?\d[\d.,:/%-]*\d|[$€£]?\d|[\w.+-]+@[\w.-]+|\b[\w-]+\.(?:com|net|org|co|io|example)\b/g) ?? []
  if (exact.some((e) => !new RegExp(`(^|[^\\d])${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\d]|$)`).test(flat))) return false
  const have = new Set(wordsIn(source).map(stem))
  const used = wordsIn(words)
  return !used.length || used.filter((w) => have.has(stem(w))).length / used.length >= 0.75
}

function sourceOf(ask: WordsAsk, siteName: string): string {
  const p = ask.page
  return [p.title, p.h1Text, p.metaDescription, p.bodyText, siteName, pathOf(p.url).replace(/[-_/]/g, ' ')].join('\n')
}

/** The words as they may be used, or null: right length, one line, and only what the page says. Pure. */
export function usable(task: WordsTask, words: string | null, ask: WordsAsk, siteName: string, taken: ReadonlySet<string>): string | null {
  const text = words?.replace(/\s+/g, ' ').trim().replace(/^["“](.*)["”]$/, '$1') ?? ''
  const limit = LIMITS[task]
  if (!text || !limit || text.length < limit[0] || text.length > limit[1]) return null
  if (/[<>{}]|https?:\/\//.test(text)) return null
  if (task === 'title' && taken.has(text.toLowerCase())) return null
  return fromThePage(text, sourceOf(ask, siteName)) ? text : null
}

async function askOnce(svc: SupabaseClient, who: { userId: string; workspaceId: string }, asks: readonly WordsAsk[], choices: readonly Choice[], siteName: string, titles: readonly string[], deps: WordsDeps) {
  const needsChoices = asks.some((a) => a.task.startsWith('link'))
  const lines = [
    `The business: ${siteName}`,
    ...(titles.length ? [`Titles other pages have: ${titles.slice(0, 20).join(' · ')}`] : []),
    ...(needsChoices ? ['', 'The choices:', ...choices.map((c, i) => `${i + 1}. ${pageName(c)} (${pathOf(c.url)})${c.title ? `: ${c.title.slice(0, 90)}` : ''}`)] : []),
    ...asks.flatMap((a, i) => [
      '',
      `Page ${i + 1}. Task: ${a.task}`,
      `Address: ${pathOf(a.page.url)}`,
      ...(a.link ? [`The link's words: ${a.link.words?.slice(0, 120) || '(none)'}`, `It went to: ${pathOf(a.link.target)}`] : []),
      `Title now: ${a.page.title.slice(0, 200) || '(none)'}`,
      `Main heading: ${a.page.h1Text || '(none)'}`,
      `Description now: ${a.page.metaDescription.slice(0, 300) || '(none)'}`,
      `What it says: ${a.page.bodyText.slice(0, a.link ? 600 : PAGE_TEXT)}`,
    ]),
  ]
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'seo_fix_words',
      supabase: svc,
      workspaceId: who.workspaceId,
      userId: who.userId,
      outputSchema: AnswerSchema,
      message: wrapUntrusted(lines.join('\n'))!,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(who.userId, 'seo_fix_words', report, result, started, { workspace_id: who.workspaceId })
  }
  return AnswerSchema.parse((result as unknown as { object: unknown }).object).pages
}

/** An answer for every ask, in order. Throws only when the model can't be reached at all. */
export async function writeWords(
  svc: SupabaseClient,
  who: { userId: string; workspaceId: string },
  asks: readonly WordsAsk[],
  site: { name: string; choices: readonly Choice[]; titles: readonly string[] },
  deps: WordsDeps = {},
): Promise<WordsAnswer[]> {
  const out: WordsAnswer[] = asks.map(() => ({ none: true }))
  const taken = new Set(site.titles.map((t) => t.toLowerCase()))
  const choices = site.choices.slice(0, CHOICES_MAX)
  const settle = (index: number, answer: { words: string | null; choice: number | null }) => {
    const ask = asks[index]
    if (ask.task.startsWith('link')) {
      const choice = answer.choice === null ? undefined : choices[answer.choice - 1]
      if (choice && choice.url !== ask.page.url) out[index] = { choice }
      return
    }
    const words = usable(ask.task, answer.words, ask, site.name, taken)
    if (!words) return
    if (ask.task === 'title') taken.add(words.toLowerCase())
    out[index] = { words }
  }
  for (let from = 0; from < asks.length; from += PER_CALL) {
    let left = asks.slice(from, from + PER_CALL).map((_, i) => from + i)
    // Words that broke a rule are written once more; a choice of none is an answer.
    for (let round = 0; round < 2 && left.length; round++) {
      const answers = await askOnce(svc, who, left.map((i) => asks[i]), choices, site.name, [...taken].slice(0, 20), deps)
      for (const a of answers) {
        const index = left[a.number - 1]
        if (index !== undefined && 'none' in out[index]) settle(index, a)
      }
      left = left.filter((i) => 'none' in out[i] && !asks[i].task.startsWith('link'))
    }
  }
  return out
}

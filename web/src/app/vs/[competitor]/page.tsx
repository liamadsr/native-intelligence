import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Check, Minus } from 'lucide-react'
import { Footer } from '@/components/footer'
import { Link } from '@/components/link'
import { PageLayout } from '@/components/page-layout'
import { CompareLinks } from '@/components/compare-links'
import { StructuredData } from '@/components/structured-data'
import {
  NI_STRENGTHS,
  getCompetitor,
  withOurPrice,
  type Cell,
  type Competitor,
} from '@/data/vs-competitors'
import { hasDownload } from '@/lib/app-download'
import { appUrl } from '@/lib/app-url'
import { lowestMonthly, money, type PlansData } from '@/lib/billing/plans'
import { getPlans } from '@/lib/billing/plans.server'
import { FREE_ACCOUNT_LINE } from '@/lib/billing/free-account'

const BASE_URL = appUrl()

// Rendered when asked for: our price is a row an admin changes with no release.
// Only the listed competitors exist: getCompetitor answers undefined for any
// other slug, inherited names ('constructor') included, and the page is a 404.
export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ competitor: string }>
}): Promise<Metadata> {
  const { competitor: slug } = await params
  const competitor = getCompetitor(slug)
  if (!competitor) return {}

  const canonical = `/vs/${competitor.slug}`
  return {
    // metaTitle already names Native Intelligence ("... | Native Intelligence"), so bypass the root
    // "%s - Native Intelligence" template to avoid a doubled brand name in the rendered <title>.
    title: { absolute: competitor.metaTitle },
    description: competitor.metaDescription,
    alternates: { canonical },
    openGraph: {
      title: competitor.metaTitle,
      description: competitor.metaDescription,
      url: `${BASE_URL}${canonical}`,
      type: 'website',
    },
  }
}

/* ── Cell renderers ── */

function CellContent({ value }: { value: Cell }) {
  if (value === true) {
    return (
      <span className="inline-flex items-center gap-1.5 text-foreground">
        <Check className="h-4 w-4 text-foreground" aria-hidden />
        <span className="sr-only">Yes</span>
      </span>
    )
  }
  if (value === false) {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground/50">
        <Minus className="h-4 w-4" aria-hidden />
        <span className="sr-only">No</span>
      </span>
    )
  }
  return <span className="text-sm text-muted-foreground">{value}</span>
}

/* ── Sections ── */

function Hero({ competitor }: { competitor: Competitor }) {
  return (
    <section className="relative flex items-center pt-16 pb-16 lg:pt-24 px-6 lg:px-8">
      <div className="mx-auto max-w-4xl w-full">
        <p className="font-mono text-xs/5 font-semibold uppercase tracking-widest text-muted-foreground">
          Native Intelligence vs {competitor.name}
        </p>
        <h1 className="mt-2 text-pretty text-4xl font-medium tracking-tight text-foreground sm:text-5xl lg:text-6xl">
          The {competitor.name} alternative for {competitor.audience}
        </h1>
        <p className="mt-6 text-lg text-muted-foreground max-w-2xl leading-relaxed">
          {competitor.name} is {competitor.tagline}. Native Intelligence is built for the
          rep on the call: it records without a bot, helps you live while you talk, and
          fills in your CRM when you hang up. Here is an honest, side-by-side look.
        </p>
        <div className="mt-8 flex flex-col sm:flex-row items-start sm:items-center gap-3">
          {hasDownload() && (
            <a
              href="/api/download"
              className="inline-flex items-center justify-center gap-2 py-3 px-6 text-base rounded-full border border-transparent bg-primary shadow-md whitespace-nowrap font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
              </svg>
              Download for macOS
            </a>
          )}
          <Link
            href="/pricing"
            className="inline-flex items-center justify-center gap-2 py-3 px-6 text-base rounded-full border border-foreground/15 whitespace-nowrap font-medium text-foreground hover:bg-accent transition-colors"
          >
            See pricing
          </Link>
        </div>
      </div>
    </section>
  )
}

function SectionDivider() {
  return (
    <div className="absolute top-0 left-6 right-6 lg:left-8 lg:right-8">
      <div className="h-px bg-linear-to-r from-transparent via-border to-transparent" />
    </div>
  )
}

function Verdict({ competitor }: { competitor: Competitor }) {
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <div className="rounded-2xl border-[1.5px] border-border p-6 sm:p-8 relative">
          <div className="absolute -top-3 left-6 sm:left-8 px-3 bg-background">
            <span className="text-sm font-medium tracking-wide text-foreground">THE SHORT VERSION</span>
          </div>
          <p className="text-lg leading-relaxed text-foreground/80">{competitor.verdict}</p>
        </div>
      </div>
    </section>
  )
}

function Matrix({ competitor }: { competitor: Competitor }) {
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
          Feature-by-feature
        </h2>
        <p className="mt-3 text-muted-foreground">
          Both record and summarize calls. The differences are in help during the
          call, how your CRM gets updated, and what you pay.
        </p>

        <div className="mt-8 overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <caption className="sr-only">
              Feature comparison between Native Intelligence and {competitor.name}
            </caption>
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th
                  scope="col"
                  className="px-4 py-4 text-sm font-medium text-muted-foreground"
                >
                  Capability
                </th>
                <th
                  scope="col"
                  className="px-4 py-4 text-sm font-semibold text-foreground w-[26%]"
                >
                  Native Intelligence
                </th>
                <th
                  scope="col"
                  className="px-4 py-4 text-sm font-semibold text-foreground w-[26%]"
                >
                  {competitor.name}
                </th>
              </tr>
            </thead>
            <tbody>
              {competitor.matrix.map((r) => (
                <tr key={r.feature} className="border-b border-border last:border-0 align-top">
                  <th scope="row" className="px-4 py-4 text-left font-normal">
                    <span className="text-sm font-medium text-foreground">{r.feature}</span>
                    {r.detail && (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {r.detail}
                      </span>
                    )}
                  </th>
                  <td className="px-4 py-4">
                    <CellContent value={r.ni} />
                  </td>
                  <td className="px-4 py-4">
                    <CellContent value={r.competitor} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {competitor.name} details reflect their published material as of{' '}
          {competitor.verifiedAt} and may change.
        </p>
      </div>
    </section>
  )
}

function TheirStrengths({ competitor }: { competitor: Competitor }) {
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
          Where {competitor.name} wins
        </h2>
        <p className="mt-3 text-muted-foreground">
          A comparison is only useful if it is honest. Here is what {competitor.name}{' '}
          genuinely does well.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {competitor.theirStrengths.map((s) => (
            <div key={s.title} className="rounded-2xl border border-border p-6">
              <h3 className="text-sm font-medium text-foreground">{s.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function DialWins({ competitor }: { competitor: Competitor }) {
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
          Where Native Intelligence wins
        </h2>
        <p className="mt-3 text-muted-foreground">
          Native Intelligence is built around the rep on the call: help while you
          talk, and a CRM that keeps itself current afterward.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {NI_STRENGTHS.map((s) => (
            <div key={s.title} className="rounded-2xl border border-border p-6">
              <h3 className="text-sm font-medium text-foreground">{s.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function Faqs({ competitor }: { competitor: Competitor }) {
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
          Frequently asked
        </h2>
        <dl className="mt-8 divide-y divide-border rounded-2xl border border-border">
          {competitor.faqs.map((f) => (
            <div key={f.q} className="px-6 py-5">
              <dt className="text-base font-medium text-foreground">{f.q}</dt>
              <dd className="mt-2 text-sm text-muted-foreground leading-relaxed">{f.a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

function Cta({ plans }: { plans: PlansData | null }) {
  const ours = lowestMonthly(plans)
  return (
    <section className="px-6 lg:px-8 py-20 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl text-center">
        <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
          Try it on your next call
        </h2>
        <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
          Bot-free capture, live help on the call, and a CRM that fills itself in.
          {` ${FREE_ACCOUNT_LINE}`}{ours !== null && ` Our agent starts at ${money(ours)} per seat a month.`}
        </p>
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
          {hasDownload() && (
            <a
              href="/api/download"
              className="inline-flex items-center justify-center gap-2 py-3 px-6 text-base rounded-full border border-transparent bg-primary shadow-md whitespace-nowrap font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
              </svg>
              Download for macOS
            </a>
          )}
          <Link
            href="/pricing"
            className="inline-flex items-center justify-center gap-2 py-3 px-6 text-base rounded-full border border-foreground/15 whitespace-nowrap font-medium text-foreground hover:bg-accent transition-colors"
          >
            See pricing
          </Link>
        </div>
      </div>
    </section>
  )
}

function CompareNav({ current }: { current: string }) {
  return (
    <section className="px-6 lg:px-8 py-16 relative">
      <SectionDivider />
      <div className="mx-auto max-w-4xl">
        <CompareLinks current={current} />
      </div>
    </section>
  )
}

/* ── FAQPage JSON-LD ── */

function faqSchema(competitor: Competitor) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: competitor.faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: f.a,
      },
    })),
  }
}

export default async function VsCompetitorPage({
  params,
}: {
  params: Promise<{ competitor: string }>
}) {
  const { competitor: slug } = await params
  const found = getCompetitor(slug)
  if (!found) notFound()
  const plans = await getPlans()
  const competitor = withOurPrice(found, plans)

  return (
    <PageLayout>
      <StructuredData
        id={`faq-vs-${competitor.slug}`}
        data={faqSchema(competitor)}
      />
      <main>
        <Hero competitor={competitor} />
        <Verdict competitor={competitor} />
        <Matrix competitor={competitor} />
        <TheirStrengths competitor={competitor} />
        <DialWins competitor={competitor} />
        <Faqs competitor={competitor} />
        <Cta plans={plans} />
        <CompareNav current={competitor.slug} />
      </main>
      <Footer />
    </PageLayout>
  )
}

import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Footer } from '@/components/footer'
import { PageLayout } from '@/components/page-layout'
import { publicPrices } from '@/lib/sites/buy/prices'
import { AGREEMENT, BACK_DAYS, money, RIGHTS_URL, SELLER } from '@/lib/sites/buy/types'

export const dynamic = 'force-dynamic'
const description = 'What a web address costs for the website your agent made: the first year, every year after, and getting it back after it ran out. You pay what the registrar charges.'
export const metadata: Metadata = { title: 'Web address prices', description, alternates: { canonical: '/pricing/addresses' } }

const RULES: Array<[string, string]> = [
  ['Whose is it?', 'Yours. It’s registered in your name, and you can move it to another company 60 days after you buy it. Stopping your plan doesn’t change that.'],
  ['When does it renew?', 'A week before it runs out, at the price you said yes to. You hear from us 30 days and 5 days before. A higher price needs a new yes. You can turn renewal off any time.'],
  ['What if it runs out?', `You can usually still renew it for about ${BACK_DAYS} days, at the late renewal price. After that, some can be restored for a while for the restore fee, usually with a year’s price on top. ${SELLER} and the registry decide if either is possible, and somebody else may get the name.`],
  ['Who tells me before it runs out?', `${SELLER} emails the owner’s email address about 30 days and about 5 days before, and again within 5 days after if it wasn’t renewed. Keep that email address up to date.`],
  ['Can I get a refund?', 'No. Once an address is registered or renewed we don’t refund it, except where the law requires a refund.'],
]

const Out = ({ href, children }: { href: string; children: string }) => <a className="underline underline-offset-2" href={href} rel="noopener noreferrer" target="_blank">{children}</a>

export default async function AddressPricesPage() {
  const got = await publicPrices().catch(() => undefined)
  if (got === null) notFound()
  return (
    <PageLayout>
      <main className="mx-auto max-w-3xl px-4 pb-24 pt-9 sm:px-8 lg:pt-[72px]">
        <h1 className="text-balance font-heading text-[34px] font-light leading-10 tracking-[-0.02em] lg:text-5xl lg:leading-[54px]">Web address prices</h1>
        <p className="mt-3 text-base leading-6 text-muted-foreground">You pay what {SELLER} charges, and we add nothing. These are today’s prices in US dollars for one year. Some short names cost more, and we don’t sell those.</p>
        {got?.prices.length ? (
          <table className="mt-8 w-full text-left text-[13px] tabular-nums sm:text-[15px]">
            <thead className="align-bottom text-[13px] leading-5 text-muted-foreground sm:text-sm"><tr>{['Ending', 'First year', 'Each year after', 'Late renewal', 'Restore fee'].map((h) => <th key={h} scope="col" className="py-2 pr-2 font-normal last:pr-0">{h}</th>)}</tr></thead>
            {/* Late, in the first weeks after it ran out, costs what a year does: name.com's guide to renewals, and what "Get it back" asks. */}
            <tbody>{got.prices.map((p) => <tr key={p.name} className="border-t border-foreground/10"><th scope="row" className="py-3 pr-2 font-medium">{p.name}</th>{[p.first, p.renew, p.renew, p.restore].map((c, i) => <td key={i} className="py-3 pr-2 last:pr-0">{c === null ? 'Ask us' : money(c)}</td>)}</tr>)}</tbody>
          </table>
        ) : <p className="mt-8">We can’t show the prices right now. You see both prices before you buy.</p>}
        <section className="mt-11" aria-label="Good to know">
          {RULES.map(([q, a]) => <div key={q} className="border-t border-foreground/10 py-[18px]"><h2 className="font-semibold">{q}</h2><p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">{a}</p></div>)}
          <p className="border-t border-foreground/10 pt-[18px] text-[15px] leading-6 text-muted-foreground">Addresses are registered by {SELLER} under its <Out href={AGREEMENT.registration}>Registration Agreement</Out>, with the <Out href={AGREEMENT.privacy}>Whois Privacy Service Agreement</Out> for keeping your details private. ICANN, which coordinates web addresses, explains your rights and duties in <Out href={RIGHTS_URL}>Registrants’ Benefits and Responsibilities</Out>.</p>
        </section>
      </main>
      <Footer />
    </PageLayout>
  )
}

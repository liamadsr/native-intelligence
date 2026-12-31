import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Footer } from '@/components/footer'
import { PageLayout } from '@/components/page-layout'
import { publicPrices } from '@/lib/sites/buy/prices'
import { AGREEMENT, money, SELLER } from '@/lib/sites/buy/types'

export const dynamic = 'force-dynamic'
const description = 'What a web address costs for the website your agent made: the first year, and every year after. You pay what the registrar charges.'
export const metadata: Metadata = { title: 'Web address prices', description, alternates: { canonical: '/pricing/addresses' } }

const RULES: Array<[string, string]> = [
  ['Whose is it?', 'Yours. It’s registered in your name, and you can move it to another company 60 days after you buy it. Stopping your plan doesn’t change that.'],
  ['When does it renew?', 'A week before it runs out, at the price you said yes to. You hear from us 30 days and 5 days before. A higher price needs a new yes. You can turn renewal off any time.'],
  ['What if it runs out?', 'You can get it back for the price of one year for about 25 days. After that the registry charges much more, and then anyone can buy it.'],
  ['Can I return it?', 'No. A registered address can’t be returned, by us or by the registrar.'],
]

export default async function AddressPricesPage() {
  const got = await publicPrices().catch(() => undefined)
  if (got === null) notFound()
  return (
    <PageLayout>
      <main className="mx-auto max-w-3xl px-4 pb-24 pt-9 sm:px-8 lg:pt-[72px]">
        <h1 className="text-balance font-heading text-[34px] font-light leading-10 tracking-[-0.02em] lg:text-5xl lg:leading-[54px]">Web address prices</h1>
        <p className="mt-3 text-base leading-6 text-muted-foreground">You pay what {SELLER} charges, and we add nothing. These are today’s prices in US dollars for one year. Some short names cost more, and we don’t sell those.</p>
        {got?.prices.length ? (
          <table className="mt-8 w-full text-left text-[15px]">
            <thead className="text-sm text-muted-foreground"><tr><th scope="col" className="py-2 font-normal">Ending</th><th scope="col" className="py-2 font-normal">First year</th><th scope="col" className="py-2 font-normal">Each year after</th></tr></thead>
            <tbody>{got.prices.map((p) => <tr key={p.name} className="border-t border-foreground/10"><th scope="row" className="py-3 font-medium">{p.name}</th><td className="py-3">{money(p.first)}</td><td className="py-3">{money(p.renew)}</td></tr>)}</tbody>
          </table>
        ) : <p className="mt-8">We can’t show the prices right now. You see both prices before you buy.</p>}
        <section className="mt-11" aria-label="Good to know">
          {RULES.map(([q, a]) => <div key={q} className="border-t border-foreground/10 py-[18px]"><h2 className="font-semibold">{q}</h2><p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">{a}</p></div>)}
          <p className="border-t border-foreground/10 pt-[18px] text-[15px] leading-6 text-muted-foreground">Addresses are registered by {SELLER} under its <a className="underline underline-offset-2" href={AGREEMENT.url} rel="noopener noreferrer" target="_blank">registration agreement</a>.</p>
        </section>
      </main>
      <Footer />
    </PageLayout>
  )
}

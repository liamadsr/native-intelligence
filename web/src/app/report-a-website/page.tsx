import type { Metadata } from 'next'
import { ReportForm } from './report-form'

export const metadata: Metadata = { title: { absolute: 'Report a website' }, robots: { index: false, follow: false } }

/** Where "Report this page", in the footer of every website we host, goes. */
export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { site } = await searchParams
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center bg-background px-4 py-10 text-foreground">
      <ReportForm site={typeof site === 'string' && /^[0-9a-f-]{36}$/i.test(site) ? site : null} />
    </main>
  )
}

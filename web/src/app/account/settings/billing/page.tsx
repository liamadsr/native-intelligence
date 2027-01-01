import { Suspense } from 'react'
import { BillingLoading, BillingView } from './billing-view'

export const metadata = {
  title: 'Billing – Settings',
}

export default function BillingPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 py-6 md:p-8">
        <h1 className="text-lg font-semibold">Billing</h1>
        <p className="mb-7 mt-0.5 text-sm text-muted-foreground">Your plan, your AI and your credits.</p>
        <Suspense fallback={<BillingLoading />}>
          <BillingView />
        </Suspense>
      </div>
    </div>
  )
}

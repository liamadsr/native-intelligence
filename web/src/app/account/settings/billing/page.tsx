import { Suspense } from 'react'
import { BillingLoading, BillingView } from './billing-view'

export const metadata = {
  title: 'Billing – Settings',
}

export default function BillingPage() {
  return (
    <Suspense fallback={<BillingLoading />}>
      <BillingView />
    </Suspense>
  )
}

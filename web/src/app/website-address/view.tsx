'use client'

/** The Address screen on a page of its own, for a phone: the same parts as the Website page's tab. */
import * as React from 'react'
import { useRouter } from 'next/navigation'
import { placeTitle, SiteAddress, type AddressPlace } from '@/components/my-website/address'
import { useMyWebsite } from '@/components/my-website/use-my-website'
import { Pill } from '@/components/my-website/parts'
import { AppToaster } from '@/components/toast/app-toaster'
import { setClientWorkspaceId } from '@/lib/workspace-fetch'

function Says({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="m-auto px-4 text-center">
      <h1 className="text-lg font-medium">{title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      <Pill asChild className="mt-4"><a href="/account">Open the app</a></Pill>
    </div>
  )
}

export function WebsiteAddressView({ workspaceId, name, allowed }: { workspaceId: string; name: string | null; allowed: boolean }) {
  // The link names the business it is for, whichever one this browser had open last.
  React.useState(() => setClientWorkspaceId(workspaceId, { persist: false }))
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[640px] flex-col bg-background pt-6 text-foreground">
      {allowed ? <Address first={name} /> : <Says title="This page isn’t for you">Only the owner or an admin can buy an address for this website.</Says>}
      <AppToaster />
    </main>
  )
}

function Address({ first }: { first: string | null }) {
  const router = useRouter()
  const { view, putBuy, failed, busy, act, reload } = useMyWebsite(true)
  const [place, setPlace] = React.useState<AddressPlace>(first ? { on: 'buy', name: first } : { on: 'names', text: '' })
  const site = view?.site
  if (!view) return failed ? <div className="m-auto text-center text-sm text-muted-foreground">This didn’t load. <Pill size="sm" variant="secondary" onClick={() => void reload()}>Try again</Pill></div> : null
  if (!site || site.status !== 'online') return <Says title="Put your website online first">Then it can get its own address.</Says>
  const done = !!view.buy.held || view.buy.order?.state === 'holding' || view.buy.order?.state === 'registering'
  const at = done && place?.on !== 'held' ? null : place
  return (
    <>
      <h1 className="px-[22px] pb-2 text-lg font-medium max-md:px-4">{at ? placeTitle(at) : 'Your web address'}</h1>
      <SiteAddress view={view} site={site} busy={busy === 'domain'} act={(domain) => act({ action: 'domain', domain })} onFree={() => router.push('/account')} at={at} onPlace={setPlace} onBuyView={putBuy} onPlans={() => router.push('/account/settings/billing')} inFront />
    </>
  )
}

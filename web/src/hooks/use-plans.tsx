'use client'

import { createContext, useContext, type ReactNode } from 'react'
import useSWR from 'swr'
import type { PlansData } from '@/lib/billing/plans'

/** `undefined`: no page gave the plans, so they are fetched. `null`: they couldn't be read. */
const PlansContext = createContext<PlansData | null | undefined>(undefined)

/** A server page's plans (getPlans()) for the client components on it, so the prices are in the page's HTML. */
export function PlansProvider({ plans, children }: { plans: PlansData | null; children: ReactNode }) {
  return <PlansContext.Provider value={plans}>{children}</PlansContext.Provider>
}

const read = async (url: string): Promise<PlansData> => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`plans: ${res.status}`)
  return res.json()
}

/** The plans and their prices, or null while they load or when they can't be read: show no price then. */
export function usePlans(): PlansData | null {
  const given = useContext(PlansContext)
  const { data } = useSWR(given === undefined ? '/api/plans' : null, read, { revalidateOnFocus: false, dedupingInterval: 60_000 })
  return given === undefined ? (data ?? null) : given
}

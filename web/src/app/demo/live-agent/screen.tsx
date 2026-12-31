'use client'

import { useEffect, useState, type ComponentType } from 'react'
import { installDemoStorage } from '@/lib/demo/demo-storage'

/** The page made safe first (./../app does the same: components/demo/demo-app.tsx says why), the window's code after. */
export default function DemoLiveAgentScreen() {
  const [LiveAgent, setLiveAgent] = useState<ComponentType | null>(null)
  useEffect(() => {
    let live = true
    document.documentElement.inert = true
    if (!installDemoStorage()) return
    void import('@/components/demo/demo-live-agent').then((m) => {
      if (live) setLiveAgent(() => m.DemoLiveAgent)
    })
    return () => {
      live = false
    }
  }, [])
  return LiveAgent ? <LiveAgent /> : null
}

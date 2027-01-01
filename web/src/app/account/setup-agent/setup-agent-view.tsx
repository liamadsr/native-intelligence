'use client'

import { AgentConnect } from '@/components/agent-setup/connect'

export function SetupAgentView() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {/* The desktop window is dragged by its top edge. */}
      <div data-tauri-drag-region className="fixed inset-x-0 top-0 h-11" />
      <AgentConnect onLeave={() => window.location.assign('/account')} />
    </div>
  )
}

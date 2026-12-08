'use client'

/**
 * Settings → Preferences → Assistant: the person's own agent, on every
 * platform. Its name (./assistant-name-section.tsx) and the model it runs on,
 * one card. The model is changed in Settings › Model providers with every other job;
 * this row shows it and links there (./models/main-agent-model-row.tsx).
 */
import { AssistantNameSection } from './assistant-name-section'
import { MainAgentModelRow } from './models/main-agent-model-row'

export function AssistantSection() {
  return (
    <div>
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">Assistant</h3>
      <div className="rounded-xl border border-border bg-card">
        <AssistantNameSection />
        <div className="mx-5 border-t border-dashed border-border" />
        <MainAgentModelRow />
      </div>
    </div>
  )
}

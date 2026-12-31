'use client'

/**
 * Settings › Preferences › Assistant › Model: the model the main agent runs
 * on for the person's own messages, and a link to Settings › Model providers, where it
 * is changed with every other job. Read from GET /api/account/ai-jobs (the
 * `main_messages` row). The link opens Models inside the settings overlay, or
 * as a page in full-page settings (useSettingsNavigate).
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { BrainCircuit } from 'lucide-react'
import type { AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { useSettingsNavigate } from '../settings-shell'
import { AI_JOBS_URL, MAIN_AGENT_JOB, MODELS_SETTINGS_HREF } from './format'
import { isOwnAgentValue } from './place-options'

/** What the main agent runs on, in words, from the GET answer; null when the row is missing. Pure. */
export function mainAgentModelText(data: AiJobsResponse): string | null {
  if (data.plan === 'chatgpt' && data.chatgptPlanModel) return data.chatgptPlanModel.label
  const job = data.groups.flatMap((g) => g.jobs).find((j) => j.key === MAIN_AGENT_JOB)
  if (!job) return null
  // On a computer: the model there, or the own agent (Claude Code, Codex, GitHub Copilot), and the computer.
  if (job.resolved.engine === 'local' && job.localComputer?.name) return `${job.localComputer.modelLabel} on ${job.localComputer.name}`
  if (isOwnAgentValue(job.resolved.engine) && job.ownAgent?.name) return `${job.ownAgent.agentLabel} on ${job.ownAgent.name}`
  return job.resolved.source === 'setting' ? job.resolved.modelLabel : `Auto · ${job.resolved.modelLabel}`
}

export function MainAgentModelRow() {
  const navigate = useSettingsNavigate()
  const [value, setValue] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetch(AI_JOBS_URL, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return
        const body = (await res.json()) as AiJobsResponse
        if (live && Array.isArray(body?.groups)) setValue(mainAgentModelText(body))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  return (
    <div data-testid="agent-model-row" className="flex items-center justify-between gap-6 px-5 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <BrainCircuit className="h-4.5 w-4.5 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium">Model</p>
          <p className="text-[13px] text-muted-foreground">
            {value ? (
              <>
                Your assistant runs on <span data-agent-model-value="" className="text-foreground">{value}</span> for your messages.
              </>
            ) : (
              'What your assistant runs on, wherever you talk to it.'
            )}
          </p>
        </div>
      </div>
      <Link
        href={MODELS_SETTINGS_HREF}
        onClick={(e) => {
          e.preventDefault()
          navigate(MODELS_SETTINGS_HREF)
        }}
        className="shrink-0 rounded-lg border border-border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted/50"
      >
        Change in Models
      </Link>
    </div>
  )
}

'use client'

/**
 * The compose form for handing an action to GitHub Copilot's coding agent
 * (src/lib/tasks/copilot-push.ts), drawn wherever the "Push to…" menu's
 * surface draws a tracker's form (push-to-tracker-menu.tsx `renderCompose`).
 *
 * Same contract as PushComposePanel, in both layouts: `onCreate(overrides)`
 * runs the push and answers whether it landed, `onCancel` leaves compose mode,
 * and the strip is one line of chips. Its own file because nothing in it is a
 * tracker field: Copilot is asked for a repository (the workspace's own, from
 * GET /api/account/copilot/repos), the branch to start from, and optional
 * guidance, sent as the assignment's custom instructions. The override body
 * is parseCopilotOverrides' shape.
 */

import { useEffect, useState } from 'react'
import { GitBranch, Github, Loader2, MessageSquareText, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { Field, OptionSelect, chipTriggerClass, type ComposeLayout } from './compose-fields'

export interface CopilotComposePanelProps {
  /** Display name from the destination row ("GitHub Copilot"). */
  providerName: string
  /** The action's own title; the issue's title unless the agent or API names another. */
  defaultTitle: string
  onCreate: (overrides: Record<string, unknown>) => Promise<boolean>
  onCancel: () => void
  layout?: ComposeLayout
  /** Tests only. */
  fetchImpl?: typeof fetch
}

interface ReposAnswer {
  repos: string[]
  connected: boolean
}

/** The override body the form produces: only what was chosen. Pure. */
export function copilotOverridesFrom(input: { repo: string | null; branch: string; instructions: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (input.repo) out.repo_full_name = input.repo
  if (input.branch.trim()) out.base_branch = input.branch.trim()
  if (input.instructions.trim()) out.instructions = input.instructions.trim()
  return out
}

export function CopilotComposePanel({
  providerName,
  onCreate,
  onCancel,
  layout = 'strip',
  fetchImpl,
}: CopilotComposePanelProps) {
  const [answer, setAnswer] = useState<ReposAnswer | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [repo, setRepo] = useState<string | null>(null)
  const [branch, setBranch] = useState('')
  const [instructions, setInstructions] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(fetchImpl ?? fetch)('/api/account/copilot/repos')
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const data = (await res.json()) as ReposAnswer
        if (cancelled) return
        setAnswer({ repos: Array.isArray(data.repos) ? data.repos : [], connected: !!data.connected })
        if (Array.isArray(data.repos) && data.repos.length === 1) setRepo(data.repos[0])
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [fetchImpl])

  // Escape leaves compose mode, as the trackers' form does.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating) onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [creating, onCancel])

  const loading = !answer && !loadFailed
  const blockedReason = loadFailed
    ? 'Could not load the repositories'
    : !answer
      ? ''
      : !answer.connected
        ? 'Connect GitHub in Settings › Connectors first'
        : answer.repos.length === 0
          ? "Add a repository in a team's settings, under GitHub › Repositories"
          : !repo
            ? 'Pick a repository'
            : ''

  async function handleCreate() {
    if (blockedReason || creating) return
    setCreating(true)
    try {
      await onCreate(copilotOverridesFrom({ repo, branch, instructions }))
    } finally {
      setCreating(false)
    }
  }

  const strip = layout === 'strip'
  const actionHeight = strip ? 'h-7' : 'h-8'
  const options = (answer?.repos ?? []).map((r) => ({ id: r, name: r }))

  const fields = (
    <>
      <Field label="Repository" required layout={layout} hint="Where Copilot opens its pull request">
        <OptionSelect
          value={repo}
          onChange={setRepo}
          options={options}
          placeholder="Repository"
          loading={loading}
          disabled={loading || options.length === 0}
          ariaLabel="Repository"
          layout={layout}
          icon={<Github className="h-3 w-3 shrink-0 opacity-70" />}
          error={!!answer && answer.repos.length > 0 && !repo}
        />
      </Field>
      <Field label="Base branch" layout={layout} hint="Copilot starts from this branch. Empty: the repository's default branch.">
        {strip ? (
          <div className="relative">
            <GitBranch className="pointer-events-none absolute left-2.5 top-2 h-3 w-3 text-muted-foreground" />
            <input
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              aria-label="Base branch"
              placeholder="Default branch"
              className={cn(chipTriggerClass, 'w-[130px] pl-7 outline-hidden focus:ring-1 focus:ring-ring')}
            />
          </div>
        ) : (
          <Input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className="h-8 text-xs"
            placeholder="Default branch"
            aria-label="Base branch"
          />
        )}
      </Field>
      <Field label="Instructions for Copilot" layout={layout} hint="Optional. Anything beyond the action's own description.">
        {strip ? (
          <div className="relative">
            <MessageSquareText className="pointer-events-none absolute left-2.5 top-2 h-3 w-3 text-muted-foreground" />
            <input
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              aria-label="Instructions for Copilot"
              placeholder="Instructions"
              className={cn(chipTriggerClass, 'w-[200px] pl-7 outline-hidden focus:ring-1 focus:ring-ring')}
            />
          </div>
        ) : (
          <Textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="min-h-[72px] text-xs"
            placeholder="Follow the existing tests' style; keep the change small"
            aria-label="Instructions for Copilot"
          />
        )}
      </Field>
    </>
  )

  const createButton = (
    <Button
      size="sm"
      className={cn('shrink-0 rounded-full text-xs', actionHeight)}
      disabled={!!blockedReason || loading || creating}
      onClick={() => void handleCreate()}
    >
      {creating && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
      Assign to Copilot
    </Button>
  )

  const cancelButton = (
    <Button
      variant="ghost"
      size="sm"
      className={cn('shrink-0 text-xs', strip ? 'h-7 w-7 rounded-full p-0' : 'h-8')}
      onClick={onCancel}
      disabled={creating}
      aria-label={`Cancel push to ${providerName}`}
    >
      {strip ? <X className="h-3.5 w-3.5" /> : 'Cancel'}
    </Button>
  )

  if (!strip) {
    return (
      <div className="space-y-3" data-compose-surface="stack" data-compose-provider="copilot">
        <div className="space-y-4">{fields}</div>
        <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
          <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-muted-foreground">{blockedReason}</p>
          <div className="flex shrink-0 items-center gap-2">
            {cancelButton}
            {createButton}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-2"
      data-compose-surface="strip"
      data-compose-provider="copilot"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden scrollbar-hide px-0.5 py-1">
        {fields}
      </div>
      {blockedReason && (
        <p className="max-w-[180px] shrink-0 truncate text-[10px] text-muted-foreground" title={blockedReason}>
          {blockedReason}
        </p>
      )}
      <div className="flex shrink-0 items-center gap-1.5">
        {createButton}
        {cancelButton}
      </div>
    </div>
  )
}

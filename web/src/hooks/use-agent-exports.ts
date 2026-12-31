'use client'

/**
 * The agent's exports waiting for this computer (components/studio/ui/agent-exports.ts), offered in the desktop
 * app's main window only (one offer per Mac, however many windows are open): asked every ASK_EVERY_MS while a person
 * is signed in, each new one shown once as a toast that stays until it is answered or withdrawn. With exports on our
 * server on, the server never queues one, and the answer is always empty.
 */
import { useEffect } from 'react'
import { toast } from '@/lib/toast'
import { isDesktopApp } from '@/lib/platform'
import { getThisWebviewLabel, studioLocalExport } from '@/lib/tauri-bridge'
import { declineAgentExport, newOffers, runAgentExport, waitingOf, type AgentExportDeps } from '@/components/studio/ui/agent-exports'

export const ASK_EVERY_MS = 20_000
const toastId = (jobId: string) => `studio-agent-export:${jobId}`

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = (await response.json().catch(() => ({}))) as { error?: string; code?: string }
  if (!response.ok) throw Object.assign(new Error(json.error ?? `The request failed (${response.status}).`), { code: json.code })
  return json as T
}

export function useAgentExports(userId: string | null): void {
  useEffect(() => {
    if (!userId || !isDesktopApp()) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const offered = new Set<string>()
    const deps: AgentExportDeps = { request, bridge: studioLocalExport, pick: (name) => studioLocalExport.pickDestination(name) }
    const look = async () => {
      try {
        const { offer, withdraw } = newOffers(waitingOf(await request('/api/account/studio/local-exports/waiting')), offered)
        for (const jobId of withdraw) toast.dismiss(toastId(jobId))
        for (const item of offer) {
          toast(`The agent is exporting “${item.title}”`, {
            id: toastId(item.jobId),
            description: 'It is made on this computer. Choose where to save it; it is also uploaded to the Studio to share.',
            duration: Infinity,
            action: {
              label: 'Save on this computer',
              onClick: () => {
                void runAgentExport(item, deps).then((outcome) => {
                  if (outcome.kind === 'started') toast.success(`Exporting “${item.title}” to ${outcome.name}`, { id: toastId(item.jobId), duration: 6000 })
                  else if (outcome.kind === 'failed') toast.error(`“${item.title}” could not be exported here`, { id: toastId(item.jobId), description: outcome.message, duration: 12_000 })
                  // Closed the save panel: offered again at the next look, while it waits.
                  else offered.delete(item.jobId)
                })
              },
            },
            cancel: { label: 'Not now', onClick: () => void declineAgentExport(item.jobId, request) },
          })
        }
      } catch {
        // Signed out, no Studio in this workspace, offline: nothing is offered; asked again later.
      } finally {
        if (!stopped) timer = setTimeout(() => void look(), ASK_EVERY_MS)
      }
    }
    void getThisWebviewLabel().catch(() => null).then((label) => {
      if (!stopped && label === 'main') void look()
    })
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [userId])
}

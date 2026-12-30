'use client'

/** The workspace's projects by id, for mail grouped by project. Asked for only when it is. */
import { useEffect, useState } from 'react'

export function useProjectNames(on: boolean): ReadonlyMap<string, string> | undefined {
  const [names, setNames] = useState<ReadonlyMap<string, string>>()
  useEffect(() => {
    if (!on || names) return
    let live = true
    void fetch('/api/account/projects')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { projects?: Array<{ id: string; name: string }> } | null) => {
        if (live && d?.projects) setNames(new Map(d.projects.map((p) => [p.id, p.name])))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [on, names])
  return names
}

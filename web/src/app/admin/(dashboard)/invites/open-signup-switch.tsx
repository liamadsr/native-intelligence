'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

export function OpenSignupSwitch({ enabled }: { enabled: boolean }) {
  const router = useRouter()
  const [on, setOn] = useState(enabled)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function change(next: boolean) {
    setOn(next)
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/admin/open-signup', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      if (!res.ok) throw new Error('not saved')
      router.refresh()
    } catch {
      setOn(!next)
      setError('That didn’t save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Switch id="open-signup" checked={on} onCheckedChange={change} disabled={saving} />
      <Label htmlFor="open-signup">Let anyone join free, with no card</Label>
      {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
    </div>
  )
}

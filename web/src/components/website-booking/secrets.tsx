'use client'

/**
 * A website's key and signing secret, the once they are shown. They live in
 * the open dialog's state and nowhere else: never an address, never storage,
 * never a log, and session replay skips them.
 */
import * as React from 'react'
import { Copy, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TOUCH, copyWords } from '@/components/calls/parts'

export interface Secrets {
  key: string
  secret: string
  /** For whoever looks after the site. Neither of the two is in it. */
  steps: string
}

function CopyWord({ words, label }: { words: string; label: string }) {
  return (
    <Button type="button" size="sm" variant="secondary" aria-label={label} className={TOUCH} onClick={() => void copyWords(words)}>
      <Copy />
      Copy
    </Button>
  )
}

function SecretRow({ name, value }: { name: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{name}</p>
      <div className="flex items-center gap-2">
        <code className="ph-no-capture min-w-0 flex-1 select-all break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-[13px] leading-5">{value}</code>
        <CopyWord words={value} label={`Copy the ${name.toLowerCase()}`} />
      </div>
    </div>
  )
}

export function SecretRows({ secrets }: { secrets: Secrets }) {
  return (
    <div className="space-y-4">
      <SecretRow name="Key" value={secrets.key} />
      <SecretRow name="Signing secret" value={secrets.secret} />
      <p className="text-sm text-muted-foreground">You’ll see these two only this once. If one gets lost, make new ones.</p>
      <div className="flex items-center gap-3 rounded-[14px] bg-muted/60 px-3.5 py-3">
        <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Setup steps</p>
          <p className="text-[13px] leading-[18px] text-muted-foreground">For the person who looks after the site. The key and the secret aren’t in them.</p>
        </div>
        <CopyWord words={secrets.steps} label="Copy the setup steps" />
      </div>
    </div>
  )
}

'use client'

import { useState } from 'react'
import { PhoneEntry, type PhoneStage } from '@/components/phone-entry/phone-entry'
import { OrbScreen } from '@/components/orb-screen'
import { Button } from '@/components/ui/button'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'

export function NewNumber({ old }: { old: string | null }) {
  const [stage, setStage] = useState<PhoneStage>('number')
  if (stage === 'in') {
    return (
      <OrbScreen orb="done" title={`${DEFAULT_ASSISTANT_NAME} has your new number`}>
        <p className="mt-3 text-muted-foreground">There’s a text from us on it.</p>
        <Button asChild className="mt-8 h-14 w-full max-w-sm rounded-full text-lg">
          <a href="/account">Carry on here</a>
        </Button>
      </OrbScreen>
    )
  }
  return (
    <OrbScreen orb={stage === 'number' ? 'resting' : 'needs'} title="Your new number">
      {stage === 'number' && (
        <p className="mt-3 max-w-sm text-muted-foreground">
          We’ll text a code to it.{old && <> <span className="whitespace-nowrap">(•••) •••-{old}</span> stops working for this account.</>}
        </p>
      )}
      <div className="mt-8 w-full max-w-sm text-left">
        <PhoneEntry intent="move" onStage={setStage} />
      </div>
    </OrbScreen>
  )
}

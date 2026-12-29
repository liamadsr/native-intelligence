'use client'

/** Where a voice conversation is: the agent's orb and the phase's words, in a chat's composer and a bubble's pill. */
import { useCallback, useLayoutEffect, useRef } from 'react'
import { VOICE_PHASE_LABEL, type VoiceModeHandle } from '@/hooks/use-voice-mode'
import { cn } from '@/lib/utils'
import { AgentOrb } from './agent-orb'
import { voiceOrbState } from './orb-state'

export function VoicePhaseMark({ voice, className }: { voice: Pick<VoiceModeHandle, 'phase' | 'live'>; className?: string }) {
  const { phase, live } = voice
  const phaseRef = useRef(phase)
  useLayoutEffect(() => {
    phaseRef.current = phase
  })
  // Read by the orb each frame: nothing renders at audio rate.
  const level = useCallback(() => (phaseRef.current === 'speaking' ? live.get().agent : live.get().mic), [live])
  return (
    <span data-voice-mark={phase} className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {/* The person talks hands free, so it is watched whatever the page's input says. While
          it thinks, the reply's own orb in the thread is the one that moves: this is a still. */}
      <AgentOrb state={voiceOrbState(phase)} level={level} watched={phase !== 'thinking'} className="-my-0.5" />
      <span>{VOICE_PHASE_LABEL[phase]}</span>
    </span>
  )
}

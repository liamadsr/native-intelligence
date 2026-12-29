import { toast } from '@/lib/toast'

/**
 * The reminder to tell people a conversation is being captured, shown when a capture, a call's
 * notes or a call's recording starts. A reminder only, and nothing waits for an answer: getting
 * everyone's consent is the person's own responsibility (the Terms, "Recording Consent &
 * Compliance"; Liam's decision, 2026-12). The meeting-detected card (app/hud/meeting-detected)
 * and the iPhone app say the same in their own words.
 */
const REMINDERS = {
  capture: 'Let everyone know you’re capturing this',
  notes: 'Let everyone know notes are on',
  recording: 'Let everyone know this call is being recorded',
} as const

export function remindToTellEveryone(what: keyof typeof REMINDERS): void {
  // One id: a second start replaces the reminder instead of stacking another.
  toast(REMINDERS[what], { id: 'capture-reminder', description: 'Make sure they’re okay with it.', duration: 8000 })
}

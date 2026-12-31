import { NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { NO_AI_FOR_RUN } from './spend'

/** The person's plan stopped it before it searched: no seat, or no AI left. */
export const planRefused = (error: string | null | undefined): boolean => error === NO_AI_FOR_RUN || error === NEEDS_SEAT_MESSAGE

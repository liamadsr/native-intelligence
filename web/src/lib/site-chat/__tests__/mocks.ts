/** What every test of the chat must never really do: push, queue, send, or ask whether the plan has room. Import first. */
import { vi } from 'vitest'

vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn(async () => undefined) } }))
vi.mock('@/lib/push/send', () => ({ livePushDeps: () => ({}), pushToPerson: vi.fn(async () => undefined) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async () => ({})) }))
vi.mock('@/lib/email/arrival-drafts', () => ({ draftingBlocked: vi.fn(async () => null) }))
vi.mock('@/lib/writing/review', () => ({ logRunUsage: vi.fn(async () => undefined) }))
vi.mock('@/lib/customers/store', async (real) => ({ ...(await real<object>()), getBusinessProfile: vi.fn(async () => ({ businessName: 'Fernhill Studio', customerFacts: 'Parking is behind the shop.', bookingDays: [], timeZone: 'America/New_York' })), businessName: vi.fn(async () => 'Fernhill') }))

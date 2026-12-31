/** A website on the other end of the contract (docs/WEBSITE_BOOKING.md): it checks the signature, applies a change once, and keeps the emails it sent. */
import { signedBy } from '../keys'
import { SECRET } from './world'

export interface SiteRow { reference: string; seq: number; state: 'booked' | 'cancelled'; start: string; pending: boolean; body: Record<string, unknown>; taken_at: string }

export class FakeSite {
  rows = new Map<string, SiteRow>()
  emails: Array<{ reference: string; what: 'booked' | 'moved' | 'cancelled'; at: string }> = []
  calls: Array<{ path: string; body: Record<string, unknown> }> = []
  done = new Set<string>()
  down = false
  mailDown = false
  mode: 'on' | 'watch' = 'on'
  /** NI's doors, for the practice booking. */
  door: ((door: string, body: unknown) => Promise<Record<string, unknown>>) | null = null
  private practice = { start: '', next: '', seq: 0 }
  now = () => Date.now()
  reset() { this.rows.clear(); this.emails = []; this.calls = []; this.done.clear(); this.down = false; this.mailDown = false; this.mode = 'on'; this.door = null }

  /** A booking the site took without us. */
  alone(body: { reference: string; start: string } & Record<string, unknown>, more: Partial<SiteRow> = {}) {
    this.rows.set(body.reference, { reference: body.reference, seq: 0, state: 'booked', start: body.start, pending: true, body, taken_at: new Date(this.now() - 60_000).toISOString(), ...more })
  }

  private async practise(reference: string, step: 'book' | 'finish') {
    const ok = (a: Record<string, unknown>) => a.status === 'ok'
    if (step === 'finish') {
      const moved = await this.door!('move', { reference, start: this.practice.next, seq: this.practice.seq })
      return { move: ok(moved), cancel: ok(await this.door!('cancel', { reference })) }
    }
    const times = (await this.door!('times', {})) as { status: string; days: Array<{ starts: string[] }> }
    const open = times.days.flatMap((d) => d.starts)
    this.practice.start = open.at(-1)!
    this.practice.next = open.at(-2)!
    const hold = await this.door!('hold', { reference, start: this.practice.start })
    const book = await this.door!('book', { reference, start: this.practice.start, came_by: 'web', customer: { name: 'Practice', email: 'practice@example.com', phone: '+12125550100', phone_checked: true }, lines: [], subtotal_cents: null, tax_cents: null, total_cents: null })
    this.practice.seq = Number(book.seq)
    return { times: ok(times), hold: ok(hold), book: ok(book) }
  }

  fetch = (async (url: string, init: RequestInit) => {
    if (this.down) throw new TypeError('fetch failed')
    const text = String(init.body)
    const h = init.headers as Record<string, string>
    if (!signedBy(SECRET, h['X-NI-Time'], text, h['X-NI-Signature'], this.now())) return new Response('{}', { status: 401 })
    const body = JSON.parse(text) as Record<string, never> & { reference: string; id: string; seq: number; state: 'booked' | 'cancelled'; start: string; tell: boolean; since: string; coming?: boolean; practice?: { reference: string; step: 'book' | 'finish' } | true }
    const path = new URL(url).pathname.split('/').at(-1)!
    this.calls.push({ path, body })
    if (body.practice === true) {
      this.practice.seq = body.seq
      return Response.json({ ok: true, applied: true, emailed: false })
    }
    if (path === 'check') {
      return Response.json({
        ok: true, mode: this.mode,
        rules: { time_zone: 'America/New_York', first: '09:00', last: '16:00', days: [0, 1, 2, 3, 4, 5, 6], minutes: 60, per_day: 4, notice_minutes: 1080, window_days: 56 },
        waiting: [...this.rows.values()].filter((r) => r.pending).map((r) => ({ ...r.body, start: r.start, state: r.state, seq: r.seq, taken_at: r.taken_at })),
        emailed: this.emails.filter((e) => e.at > body.since),
        ...(body.coming ? { coming: [...this.rows.values()].filter((r) => !r.pending).map((r) => ({ ...r.body, start: r.start, state: r.state })) } : {}),
        ...(typeof body.practice === 'object' ? { practice: await this.practise(body.practice.reference, body.practice.step) } : {}),
      })
    }
    const row = this.rows.get(body.reference)
    if (!row) return Response.json({ ok: true, applied: false, emailed: false, unknown: true })
    const again = this.done.has(body.id)
    if (body.seq <= row.seq && !again) return Response.json({ ok: true, applied: false, emailed: false })
    const what = body.state === 'cancelled' ? 'cancelled' : row.pending && row.start === body.start ? 'booked' : 'moved'
    const mailed = this.emails.find((e) => e.reference === row.reference && (e as { id?: string }).id === body.id)
    // Nothing new in it for the customer.
    if (!again && !row.pending && row.state === body.state && (body.state === 'cancelled' || row.start === body.start)) return Response.json({ ok: true, applied: false, emailed: false })
    if (body.tell && this.mailDown) {
      this.done.add(body.id)
      Object.assign(row, { seq: body.seq, state: body.state, start: body.start })
      return Response.json({ ok: true, applied: true, emailed: false })
    }
    Object.assign(row, { seq: body.seq, state: body.state, start: body.start, pending: false })
    this.done.add(body.id)
    if (!body.tell) return Response.json({ ok: true, applied: true, emailed: false })
    const at = mailed?.at ?? new Date(this.now()).toISOString()
    if (!mailed) this.emails.push({ reference: row.reference, what, at, id: body.id } as never)
    return Response.json({ ok: true, applied: true, emailed: true, emailed_at: at })
  }) as unknown as typeof fetch
}

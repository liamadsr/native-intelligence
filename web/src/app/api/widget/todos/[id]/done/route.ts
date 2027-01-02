import { NextResponse } from 'next/server'
import { badRequest, conflict, notFound } from '@/lib/api-errors'
import { isUuid } from '@/lib/team-chat/types'
import { requireWidgetKey, widgetFailure } from '@/lib/widget/request'
import { setTodoDone } from '@/lib/widget/todo-done'

/**
 * POST /api/widget/todos/[id]/done with the widget's key: checks off one of
 * the person's own to-dos, as the app does. `{ "done": false }` takes it back.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWidgetKey(request)
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!isUuid(id)) return notFound('To-do not found')

  const text = await request.text()
  let done: unknown = true
  if (text.trim()) {
    try {
      done = (JSON.parse(text) as { done?: unknown } | null)?.done ?? true
    } catch {
      return badRequest('The body is not JSON')
    }
  }
  if (typeof done !== 'boolean') return badRequest('done must be true or false')

  try {
    const result = await setTodoDone(auth.svc, auth.caller, id, done)
    if (result === 'not_found') return notFound('To-do not found')
    if (result === 'no_state') return conflict('This team has no state to move it to')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return widgetFailure('to-do', err)
  }
}

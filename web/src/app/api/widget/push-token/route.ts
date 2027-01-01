import { NextResponse } from 'next/server'
import { badRequest } from '@/lib/api-errors'
import { saveWidgetPushToken, widgetPushToken } from '@/lib/widget/key'
import { requireWidgetKey, widgetFailure } from '@/lib/widget/request'

/** PUT /api/widget/push-token with the widget's key: `{ "token": "<hex>" }` saves the token WidgetKit gave the widget, `{ "token": null }` takes it off. */
export async function PUT(request: Request) {
  const auth = await requireWidgetKey(request)
  if (auth instanceof Response) return auth
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null
  const token = widgetPushToken(body?.token)
  if (!body || (token === null && body.token !== null)) return badRequest('token must be hex, or null')
  try {
    await saveWidgetPushToken(auth.svc, auth.caller.keyId, token)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return widgetFailure('push token', err)
  }
}

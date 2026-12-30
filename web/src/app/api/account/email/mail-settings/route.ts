import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { badRequest, serverError } from '@/lib/api-errors'
import { isPre751Error, readLaneRows, readMailSettings, writeMailSettings } from '@/lib/email/lane-store'
import { lanesOf, parseMailSettingsPatch } from '@/lib/email/lanes'
import { companyDomainFromEmail } from '@/lib/crm/domains'

/** GET → { settings, lanes, team_domain }: the person's own Mail settings, the same in every workspace. */
export async function GET() {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const db = getServiceClient()
  try {
    const [settings, rows] = await Promise.all([readMailSettings(db, auth.user.id), readLaneRows(db, auth.user.id)])
    const words = new Map(rows.map((r) => [r.kind === 'own' ? r.id : r.kind, { rule: r.rule, always: r.people.length + r.domains.length }]))
    return NextResponse.json({
      settings,
      lanes: lanesOf(rows).map((l) => ({ ...l, rule: words.get(l.id)?.rule ?? null, always: words.get(l.id)?.always ?? 0 })),
      team_domain: companyDomainFromEmail(auth.user.email),
    })
  } catch (err) {
    console.error('[mail-lanes] settings not read:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const patch = parseMailSettingsPatch(await request.json().catch(() => null))
  if (!patch) return badRequest('No such setting')
  try {
    return NextResponse.json({ settings: await writeMailSettings(getServiceClient(), auth.user.id, patch) })
  } catch (err) {
    if (isPre751Error(err as { code?: string; message?: string })) return serverError('Mail settings can’t be saved yet')
    console.error('[mail-lanes] settings not saved:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

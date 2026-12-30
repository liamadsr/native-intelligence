/** A photo of the site a /w/<code> link opens. */
import { getServiceClient } from '@/lib/admin'
import { notFound, serverError } from '@/lib/api-errors'
import { siteOfCode } from '@/lib/sites/links'
import { photoResponse } from '@/lib/sites/photos'

export async function GET(_: Request, { params }: { params: Promise<{ code: string; id: string }> }): Promise<Response> {
  const { code, id } = await params
  try {
    const db = getServiceClient()
    const site = await siteOfCode(db, code)
    return (site && (await photoResponse(db, site.id, id))) || notFound()
  } catch {
    return serverError()
  }
}

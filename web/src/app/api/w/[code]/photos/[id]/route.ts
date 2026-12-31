/** A photo of the site a /w/<code> link opens, or of the old website it chooses from. */
import { getServiceClient } from '@/lib/admin'
import { notFound, serverError } from '@/lib/api-errors'
import { siteOfCode } from '@/lib/sites/links'
import { oldPhotoResponse } from '@/lib/sites/old/view'
import { photoResponse } from '@/lib/sites/photos'

export async function GET(_: Request, { params }: { params: Promise<{ code: string; id: string }> }): Promise<Response> {
  const { code, id } = await params
  try {
    const db = getServiceClient()
    const site = await siteOfCode(db, code)
    return (site && ((await photoResponse(db, site.id, id)) ?? (await oldPhotoResponse(db, site, id)))) || notFound()
  } catch {
    return serverError()
  }
}

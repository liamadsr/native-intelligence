/** The two typefaces a customer's website is set in, for its preview in the app. A live site carries its own copies. */
import { fontFile } from '@/lib/sites/fonts'

export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }): Promise<Response> {
  const { name } = await params
  if (name !== 'serif' && name !== 'sans') return new Response(null, { status: 404 })
  return new Response(new Uint8Array(await fontFile(name)), { headers: { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=86400' } })
}

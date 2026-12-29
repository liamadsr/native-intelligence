import { NextResponse } from 'next/server'
import { countNeedsYou } from '@/lib/github/needs-you'
import { readOpenReviews } from '@/lib/github/reviews-server'
import { githubErrorResponse, requireReviews } from '@/lib/github/reviews-auth'

/**
 * GET /api/account/github/reviews/needs-you: how many pull requests wait on
 * the person, for the dot on Reviews in the left column. The page's own rule
 * (lib/github/needs-you.ts) over the same read. Without GitHub connected
 * nothing waits: the column asks this for everyone, so that is an answer,
 * not an error.
 */
export async function GET() {
  const auth = await requireReviews()
  if (auth instanceof Response) return auth.status === 409 || auth.status === 403 ? NextResponse.json({ count: 0 }) : auth
  try {
    return NextResponse.json({ count: countNeedsYou(await readOpenReviews(auth.token), Date.now()) })
  } catch (err) {
    return githubErrorResponse(err)
  }
}

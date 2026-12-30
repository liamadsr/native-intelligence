/**
 * The comments on a deal or a table's row (migration 754): a company's
 * comments' shape, with the row's own visibility (its table's, read as the
 * caller). Who may write one is the insert policy's to say.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, forbidden, notFound, serverError } from '@/lib/api-errors'
import { getComments, createComment } from '@/lib/comments'
import { sendCommentNotifications } from '@/lib/comment-notifications'
import { applyCommentMentions, fenceCommentMentions } from '@/lib/comment-mentions'
import { isUuid } from '@/lib/tables/ops'

type Params = { params: Promise<{ id: string }> }

/** The signed-in member and the row as their RLS shows it, or the answer that says why not. */
async function rowFor(params: Params['params']) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!isUuid(id)) return notFound('Row not found')
  const { data, error } = await auth.supabase.from('data_row').select('id').eq('id', id).eq('workspace_id', auth.workspaceId).maybeSingle()
  if (error) return serverError(error.message)
  if (!data) return notFound('Row not found')
  return { ...auth, rowId: id }
}

export async function GET(_request: NextRequest, { params }: Params) {
  const found = await rowFor(params)
  if (found instanceof Response) return found
  const result = await getComments(found.supabase, 'data_row', found.rowId)
  if (result.error) return serverError(result.error)
  return NextResponse.json({ comments: result.comments })
}

export async function POST(request: NextRequest, { params }: Params) {
  const found = await rowFor(params)
  if (found instanceof Response) return found
  const { supabase, user, workspaceId, rowId } = found
  const memberId = found.member.id
  const body = (await request.json().catch(() => null)) as { body?: unknown; parent_id?: unknown; mentions?: unknown; records?: unknown } | null
  const text = typeof body?.body === 'string' ? body.body.trim() : ''
  if (!text) return badRequest('Body is required')
  const parentId = isUuid(body?.parent_id) ? (body.parent_id as string) : undefined

  // What it @-mentions (teammates, records), fenced for the author before it is stored.
  const mentions = await fenceCommentMentions(supabase, { workspaceId, userId: user.id }, { mentions: body?.mentions, records: body?.records }, text)
  const result = await createComment(supabase, 'data_row', rowId, memberId, text, parentId, undefined, mentions)
  if (result.error || !result.comment) {
    if (/row-level security/i.test(result.error ?? '')) return forbidden('You can read this, not comment on it')
    return badRequest(result.error ?? 'The comment was not saved')
  }

  // The record mentions each record named, a mention shares, and the people concerned are told (none of it blocks).
  void applyCommentMentions(supabase, { workspaceId, userId: user.id, memberId, commentable: { type: 'data_row', id: rowId }, mentions })
  void sendCommentNotifications({
    supabase,
    workspaceId,
    commentableType: 'data_row',
    commentableId: rowId,
    authorMemberId: memberId,
    commentBody: text,
    commentId: result.comment.id,
    parentId,
    mentionedMemberIds: mentions.memberIds,
  })
  return NextResponse.json({ comment: result.comment }, { status: 201 })
}

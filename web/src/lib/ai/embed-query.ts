import { embed } from '@/lib/ai/embeddings'
import { isFreeAccountError } from '@/lib/billing/free-account.server'

/** A search's words as a vector, or null for a free account: hybrid_search then matches words only. */
export async function embedQueryText(text: string, userId: string): Promise<number[] | null> {
  try {
    return await embed(text, userId)
  } catch (err) {
    if (isFreeAccountError(err)) return null
    throw err
  }
}

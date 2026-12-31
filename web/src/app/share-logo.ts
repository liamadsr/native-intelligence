import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The logo for the share pictures (opengraph-image.tsx and twitter-image.tsx, here
 * and in the folders that have their own): the still picture for a dark ground,
 * inlined so the build never fetches it. Its glow leaves a clear edge around the
 * letter, so `shareLogoStyle` pulls it left to line the N up with the words.
 */
export async function shareLogo(): Promise<string> {
  const png = await readFile(join(process.cwd(), 'public/brand/ni-logo-on-dark.png'), 'base64')
  return `data:image/png;base64,${png}`
}

const SIZE = 136
export const shareLogoStyle = { width: SIZE, height: SIZE, marginLeft: -14, marginBottom: 28 }

/** The two typefaces of customers' websites, from the repository (their licenses are beside them). Server only. */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const fontFile = (name: 'serif' | 'sans') => readFile(path.join(process.cwd(), 'packages/ui/fonts', name === 'serif' ? 'NotoSerif-var.woff2' : 'Inter-var.woff2'))

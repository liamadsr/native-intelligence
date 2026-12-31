/**
 * A form's own link: `https://<app>/in/<code>`. The code is 18 random bytes.
 * It is looked up by its SHA-256; the link itself is kept encrypted, so its
 * page can show it again. Whoever has it can send an entry and nothing else.
 * Server only.
 */
import { createHash, randomBytes } from 'node:crypto'
import { decryptCredential, encryptCredential } from '@/lib/crypto/credentials'

const CODE = /^[A-Za-z0-9_-]{24}$/
/** A form's link on our own address, in a page or its scripts. */
export const FORM_LINK_RE = /https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/in\/([A-Za-z0-9_-]{24})(?![A-Za-z0-9_-])/g

export const newCode = (): string => randomBytes(18).toString('base64url')
export const isCode = (v: unknown): v is string => typeof v === 'string' && CODE.test(v)
export const hashCode = (code: string): string => createHash('sha256').update(code, 'utf8').digest('hex')
export const sealCode = (code: string): string => encryptCredential(code)
export const openCode = (sealed: string): string => decryptCredential(sealed)
export const formLink = (origin: string, code: string): string => `${origin.replace(/\/$/, '')}/in/${code}`

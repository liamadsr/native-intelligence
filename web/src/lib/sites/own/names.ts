/** Which name somebody means when they give an address of their own. Pure. */
import { domainToASCII } from 'node:url'
import { parse } from 'tldts'
import { DEFAULT_APP_URL } from '@/lib/app-url'
import { sitesDomain } from '../hosting'
import { isSharedHost } from '../old/proof'

export interface OwnName {
  /** Where visitors end up. */
  host: string
  /** The same without www, or null for another name under a domain. */
  bare: string | null
  /** What they bought. */
  domain: string
}

/** "fernhill.example", "https://www.fernhill.example/shop" and "www.fernhill.example" are one address; "shop.fernhill.example" is another. */
export function ownName(typed: string): OwnName | { error: string } {
  const text = typed.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '')
  const no = (error: string) => ({ error })
  const ascii = /^[^\s:@]+$/.test(text) ? domainToASCII(text) : ''
  const it = ascii ? parse(ascii, { allowPrivateDomains: true }) : null
  if (!it?.domain || it.isIp || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,}$/.test(ascii) || ascii.length > 249) return no('That doesn’t look like an address. It’s something like yourshop.com.')
  const ours = [sitesDomain().replace(/:.*$/, ''), new URL(DEFAULT_APP_URL).hostname, new URL(process.env.NEXT_PUBLIC_APP_URL || DEFAULT_APP_URL).hostname.replace(/^www\./, ''), 'dial8.ai']
  if (ours.some((o) => ascii === o || ascii.endsWith(`.${o}`))) return no('That one is ours. Use an address you bought.')
  // A builder's free name (yourshop.wixsite.com) has no lines its owner can change.
  if (it.isPrivate || isSharedHost(ascii)) return no('That’s a free address from another service, and it can’t be pointed here. Use one you bought.')
  const bare = ascii.replace(/^www\./, '')
  return bare === it.domain ? { host: `www.${bare}`, bare, domain: it.domain } : { host: ascii, bare: null, domain: it.domain }
}

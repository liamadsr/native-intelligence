'use client'

/** Google Analytics, for the months before counting began: sign in to Google, choose the website. Reading it is all we do. */
import * as React from 'react'
import { fetchGoogleStatus } from '@/app/account/(dashboard)/seo/search/api'
import { isMine } from '@/app/account/(dashboard)/seo/search/helpers'
import { ChoosePicker, ConnectBlock, ReconnectBlock, type ConnectFn } from '@/app/account/(dashboard)/seo/search/setup'
import { useConnectProvider } from '@/lib/integrations/use-connect-provider'
import { Unread } from './parts'
import type { GoogleSeoStatus } from '@/lib/seo/google/view'

export function GooglePage({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = React.useState<GoogleSeoStatus | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [changing, setChanging] = React.useState(false)
  const load = React.useCallback(() => {
    setFailed(false)
    void fetchGoogleStatus().then(setStatus, () => setFailed(true))
  }, [])
  React.useEffect(load, [load])
  const { connect, connectingId } = useConnectProvider({ origin: 'panel', onReturn: load })
  const onConnect: ConnectFn = (product, hint) => void connect('google', product, hint ? { loginHint: hint } : undefined)
  const connecting = connectingId !== null
  if (!status) return <Unread failed={failed} onRetry={load} />
  const ga = status.analytics
  if (ga.state === 'not_connected') return <ConnectBlock product="analytics" busy={connecting} onConnect={onConnect} />
  if (ga.state === 'needs_reconnect' && ga.source && !changing)
    return <ReconnectBlock product="analytics" name={ga.source.chosen_by_name} isYou={isMine(ga.source.account_id, ga.my_accounts)} email={ga.source.account_email} connecting={connecting} onConnect={onConnect} onChoose={() => setChanging(true)} />
  return <ChoosePicker data={{ product: 'analytics', status: ga }} connecting={connecting} onConnect={onConnect} onChosen={onDone} onCancel={onDone} />
}

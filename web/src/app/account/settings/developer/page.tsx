import { redirect } from 'next/navigation'
import { DevSettingsView } from './dev-settings-view'

export const metadata = {
  title: 'Developer – Settings',
}

export default async function DevSettingsPage() {
  // Hard block: never render in production
  if (process.env.NODE_ENV === 'production') {
    redirect('/account/settings')
  }

  return <DevSettingsView />
}

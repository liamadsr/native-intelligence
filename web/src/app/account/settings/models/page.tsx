import { isModelsTab } from './format'
import { ModelsView } from './models-view'

export const metadata = {
  title: 'Model providers – Settings',
}

export default async function ModelsSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = (await searchParams).tab
  return <ModelsView initialTab={isModelsTab(tab) ? tab : undefined} />
}

'use client'

/** Settings › the agent's group › Name and model: what the person calls their agent, and the model that answers them. */
import { AssistantNameSection } from '../assistant-name-section'
import { MainAgentModelRow } from '../models/main-agent-model-row'
import { SettingsGroup, SettingsPage } from '../settings-parts'

export function NameAndModelView() {
  return (
    <SettingsPage title="Name and model" line="What you call your agent, and the model that answers you.">
      <SettingsGroup>
        <AssistantNameSection />
        <MainAgentModelRow />
      </SettingsGroup>
    </SettingsPage>
  )
}

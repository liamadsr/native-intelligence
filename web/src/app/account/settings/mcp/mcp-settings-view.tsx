'use client'

import { SettingsPage } from '../settings-parts'
import { InboundMcpSection } from './inbound-mcp-section'

/**
 * Settings › Other AI apps: Native Intelligence as an MCP server, for Claude, ChatGPT, Cursor
 * and the other AI apps to reach into the workspace.
 *
 * The other direction (MCP servers the agent connects to) is a connector
 * like any other, on Settings › Connectors, the way Claude lists them.
 */
export function McpSettingsView() {
  return (
    <SettingsPage title="Other AI apps" line="Use Native Intelligence from Claude, ChatGPT, Cursor and others.">
      <InboundMcpSection />
    </SettingsPage>
  )
}

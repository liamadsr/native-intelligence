'use client'

/**
 * The live agent's window as it is on a call: the product's own view
 * (components/live-hud/agent-hud-view.tsx) with its own chat, on a made-up
 * call: the restaurant of the home page (scripts/build-shop-screens.ts) and a
 * customer planning a party. The chat's messages and the items it
 * captured are read through the demo's answers, like every other demo screen.
 */
import { useMemo, useState } from 'react'
import { AgentHudView } from '@/components/live-hud/agent-hud-view'
import type { AgentHudActions, AgentHudFeed } from '@/components/live-hud/hud-feed'
import { DemoWorkspace } from './demo-workspace'

const CAPTURE = 'demo-call'
const CONVERSATION = 'demo-call-chat'
const AGENT = 'demo-call-agent'

const ITEMS = [
  { id: 'item-1', title: 'Send Kim the two menus', status: 'proposed' },
  { id: 'item-2', title: '28 guests, up from 24', status: 'applied' },
  { id: 'item-3', title: 'Hold the back room until Friday', status: 'applied' },
]

const SNAPSHOT = {
  [`/api/account/agents/${AGENT}`]: { agent: { id: AGENT, name: 'Interactive Assistant' } },
  [`/api/account/captures/${CAPTURE}/proposed-changes`]: { changes: ITEMS.map((item) => ({ ...item, display_text: item.title })) },
  [`/api/account/chat-history/${CONVERSATION}`]: {
    messages: [
      { id: 'items', role: 'assistant', parts: [{ type: 'data-proposals', data: { capture_id: CAPTURE, proposal_ids: ITEMS.map((item) => item.id) } }] },
      { id: 'ask', role: 'user', parts: [{ type: 'text', text: 'What should we settle before we hang up?' }] },
      {
        id: 'reply',
        role: 'assistant',
        parts: [{ type: 'text', text: 'The deposit. “Soon” is vague, so ask Kim for a day. The head count and the back room are both agreed and in the notes.' }],
      },
    ],
  },
}

const known = (contactName: string) => ({ contactId: '', contactName, confidence: 0.96, isAutoMatched: true, isSuggestion: false })
const ACTIONS: AgentHudActions = { sendVoiceIdAction: () => {}, sendRecordingAction: () => {}, saveGoal: async () => true }

export function DemoLiveAgent() {
  const [at] = useState(() => Date.now())
  const feed = useMemo<AgentHudFeed>(
    () => ({
      voiceId: {
        captureId: CAPTURE,
        workspaceId: null,
        detectedSpeakers: ['local_1', 'remote_1', 'remote_2'],
        activeSpeaker: null,
        speakerNames: { local_1: 'Sam', remote_1: 'Kim Reyes', remote_2: 'Ana Silva' },
        demotedSelfLabels: [],
        speakerContacts: { local_1: known('Sam Park'), remote_1: known('Kim Reyes'), remote_2: known('Ana Silva') },
        postSessionReview: null,
        selfSuggestion: null,
      },
      lastSpeaker: 'remote_1',
      nudges: [],
      conversation: { captureId: CAPTURE, conversationId: CONVERSATION, agentId: AGENT, workspaceId: null },
      recording: { captureId: CAPTURE, paused: false, finalizing: false, transcription: 'connected', elapsedSec: 1120, at },
      schedule: null,
      brief: { captureId: CAPTURE, goal: 'Agree the menu and the head count', prepTitle: null, prepTop: null },
    }),
    [at],
  )
  return (
    <DemoWorkspace snapshot={SNAPSHOT} className="fixed inset-0 p-1">
      <AgentHudView feed={feed} actions={ACTIONS} host="page" />
    </DemoWorkspace>
  )
}

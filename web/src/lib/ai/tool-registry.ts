/**
 * Canonical registry of all AI tool categories and their tools.
 * Single source of truth used by: skill/agent creation UI, system prompt builder, agent_config validation.
 */
import { RUN_BROWSER_TASK_DESCRIPTION } from '@/lib/browser-agent/task-instructions'
import { ENRICH_CONTACT_DESCRIPTION } from '@/lib/ai/tools/enrich-contact-text'
import { customFieldKindList } from '@/lib/crm/custom-fields'

/**
 * What a tool DOES to the world, judged from its implementation (the tool's
 * execute body and everything it calls), never from its name or description.
 * Every registry entry carries exactly one; the field is REQUIRED, so a new
 * entry without it does not typecheck. src/lib/ai/__tests__/tool-side-effects.test.ts
 * re-checks the values at runtime (an `as` cast or hand-edited data cannot
 * slip an unknown string through).
 *
 *   - 'read'             — reads workspace data, or performs an external READ
 *                          with no effect outside this workspace's rows. Exa /
 *                          web research counts as a read even though it spends
 *                          money.
 *   - 'internal-write'   — creates or updates rows in this workspace's own
 *                          tables only. Sends nothing outside the app, changes
 *                          no automation or config that other runs execute,
 *                          deletes nothing. Unsent email DRAFTS, dismiss /
 *                          confirm / archive soft states, and an update that
 *                          replaces the entity's OWN join rows (labels,
 *                          assignees) belong here. A write that fans out
 *                          through a mirror the workspace already configured (a
 *                          status-change flow, the opt-in HubSpot contact push)
 *                          stays here too; that trade-off is the OPEN
 *                          "configured mirrors" call above
 *                          WORK_RUN_EXCLUDED_TOOLS in src/lib/agent-run/types.ts.
 *   - 'external-write'   — leaves the workspace database: sends or publishes,
 *                          pushes to a connected tracker, writes a calendar
 *                          PROVIDER event (the provider emails the attendees),
 *                          publishes a prospect list, fires outbound HTTP,
 *                          calls an external MCP server.
 *   - 'automation-write' — changes what OTHER automations or agents execute or
 *                          can reach, or executes staged work: flows, sequence
 *                          edits, skill prompts / tool config, accepting staged
 *                          proposals, starting an eval run (it replays cases
 *                          through another agent at scale), running a sync job.
 *   - 'delete'           — hard-deletes rows: every delete_* tool, a tool
 *                          whose effect is removing a link or pin row, and
 *                          publish_draft (it hard-deletes the author's pending
 *                          draft row; its "publish" never leaves the DB).
 *
 * The work-run ceiling admits only WORK_RUN_ADMITTED_SIDE_EFFECTS, so a tool is
 * outside it unless its classification says read or internal write.
 */
export type ToolSideEffect = 'read' | 'internal-write' | 'external-write' | 'automation-write' | 'delete'

/** Every ToolSideEffect value, for runtime validation of registry data. */
export const TOOL_SIDE_EFFECTS: readonly ToolSideEffect[] = [
  'read',
  'internal-write',
  'external-write',
  'automation-write',
  'delete',
]

/**
 * The side-effect classes an unattended work run may hold (computeWorkRunCeiling
 * in src/lib/agent-run/run-work-spec-rebuild.ts). The ONE definition: the
 * ceiling, WORK_RUN_EXCLUDED_TOOLS and the tests all read this set.
 */
export const WORK_RUN_ADMITTED_SIDE_EFFECTS: ReadonlySet<ToolSideEffect> = new Set<ToolSideEffect>([
  'read',
  'internal-write',
])

/**
 * What an INTERNAL write lands on (Sequence step 2, plan Appendix A.3):
 *   artifact — a document, draft, claim, package, capture record, eval case:
 *              the run's own output, reviewed on its own surface;
 *   board    — actions, projects, initiatives, cycles, decisions, labels,
 *              comments, sequences, campaigns: the shared plan of record;
 *   crm      — contacts and companies.
 * The drafting ceiling (computeDraftingCeiling) admits read + artifact writes
 * only: an attempted run may produce, never re-plan the board or edit the CRM.
 */
export type WriteTarget = 'artifact' | 'board' | 'crm'
export const WRITE_TARGETS: readonly WriteTarget[] = ['artifact', 'board', 'crm']

interface ToolDefinitionBase {
  name: string
  label: string
  description: string
}

/**
 * A registry entry. `sideEffect` is required (an entry without a classification
 * must not compile); an internal write must also say what it writes
 * (`writeTarget`), and no other class may carry one.
 */
export type ToolDefinition =
  | (ToolDefinitionBase & { sideEffect: 'internal-write'; writeTarget: WriteTarget })
  | (ToolDefinitionBase & { sideEffect: Exclude<ToolSideEffect, 'internal-write'>; writeTarget?: undefined })

export interface ToolCategory {
  id: string
  label: string
  description: string
  icon: string
  tools: ToolDefinition[]
}

export const TOOL_CATEGORIES: ToolCategory[] = [
  {
    id: 'captures',
    label: 'Captures',
    description: 'Meeting notes, transcripts, and session recordings',
    icon: '🎙️',
    tools: [
      { name: 'list_captures', sideEffect: 'read', label: 'List Captures', description: 'List captures in a project (requires project_id)' },
      { name: 'list_recent_captures', sideEffect: 'read', label: 'Recent Captures', description: 'List the workspace\'s most recent captures across all projects' },
      { name: 'list_contact_captures', sideEffect: 'read', label: 'Contact Captures', description: 'List captures a specific contact participated in' },
      { name: 'get_capture_content', sideEffect: 'read', label: 'Read Capture', description: 'Get full capture content by ID — use search to find by name first' },
      { name: 'get_capture_transcript', sideEffect: 'read', label: 'Get Transcript', description: 'Get a capture\'s raw transcript, a page at a time (next_offset continues)' },
      { name: 'create_capture', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Capture', description: 'Create a new capture session' },
      { name: 'update_capture', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Capture', description: 'Update capture title or metadata' },
      { name: 'get_capture_extractions', sideEffect: 'read', label: 'Get Extractions', description: 'Get AI-extracted items from a capture' },
      { name: 'edit_capture_content', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Content', description: 'Make a surgical text edit to a capture field' },
      { name: 'archive_capture', sideEffect: 'internal-write', writeTarget: 'board', label: 'Archive Capture', description: 'Archive a capture (soft delete)' },
      { name: 'tell_note_taker', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Tell the Note-taker', description: "During a live meeting, pass on something the user asked to have recorded in the meeting's notes" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): deletes the entities one extraction pass created.
      { name: 'undo_extraction_pass', sideEffect: 'delete', label: 'Undo Extraction', description: 'Undo what one extraction pass filed from a capture (only that pass\'s entries), putting its proposals back for review, when the person asks you to' },
      { name: 'list_recipes', sideEffect: 'read', label: 'List Skills & Agents', description: 'List available library Skills and Agents (recipes)' },
      // Custom vocabulary (migration 430): words transcription should get right, fixed by sound in transcripts and dictation.
      { name: 'list_vocabulary', sideEffect: 'read', label: 'List Vocabulary', description: 'List the custom vocabulary (words transcription should spell right), the words harvested from what the team writes, and the names added automatically' },
      { name: 'add_vocabulary_word', sideEffect: 'internal-write', writeTarget: 'board', label: 'Add Vocabulary Word', description: 'Add a word to the custom vocabulary (a product, person or acronym transcription gets wrong), with how it is misheard' },
      { name: 'update_vocabulary_word', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Vocabulary Word', description: 'Fix a vocabulary word, turn it off or on, or move it between workspace and personal' },
      { name: 'delete_vocabulary_word', sideEffect: 'delete', label: 'Delete Vocabulary Word', description: 'Remove a word from the custom vocabulary' },
      // Snippets (migration 699): saved text typed in with `;`. A shared one's save, and any delete, raise the person's card first.
      { name: 'list_snippets', sideEffect: 'read', label: 'List Snippets', description: "List the person's snippets (saved text typed in with ;), their own and the shared ones, to use their words when drafting" },
      { name: 'get_snippet', sideEffect: 'read', label: 'Read Snippet', description: "Read one snippet's whole text by id or shortcut, with its fill-ins" },
      { name: 'save_snippet', sideEffect: 'internal-write', writeTarget: 'board', label: 'Save Snippet', description: 'Create or change a snippet; a shared one asks the person first' },
      { name: 'delete_snippet', sideEffect: 'delete', label: 'Delete Snippet', description: 'Delete a snippet, after the person accepts its card' },
    ],
  },
  {
    id: 'actions',
    label: 'Actions',
    description: 'Tasks, to-dos, and work items',
    icon: '✅',
    tools: [
      // Main chat only (CHAT_NATIVE_TOOL_NAMES): background helpers (always-on-agent §4), run by the chat tool route itself.
      // Starting one starts paid background work that drafts; stopping one cancels a run.
      { name: 'start_helper', sideEffect: 'automation-write', label: 'Start Helper', description: "In main chat, hand a self-contained job to a background helper (or one of the person's custom agents) that reads and drafts while you keep talking, and reports back in this conversation. Once per job: a queued result starts on its own; a refusal or error is final unless the user asks again" },
      { name: 'stop_helper', sideEffect: 'automation-write', label: 'Stop Helper', description: "In main chat, stop one of the person's running helpers when they ask; what it drafted stays" },
      // Main chat only (CHAT_NATIVE_TOOL_NAMES): local agents on the person's Mac (docs/plans/local-agents.md), run by the chat tool route itself.
      // Starting one starts work on their Mac; a message starts or steers its turn; stopping one cancels it. The fence is the Mac's.
      { name: 'local_agents', sideEffect: 'read', label: 'Local Agents', description: "In main chat, the person's Macs (online or not), their environment (every folder they granted, available in every chat), and this chat's local agents with their status and last signal" },
      { name: 'start_local_agent', sideEffect: 'automation-write', label: 'Start a Local Agent', description: "In main chat, start a local agent on the person's Mac in one granted folder, with a request in words, when they ask for work there; it reports back here. Typed turns only; once per task" },
      { name: 'message_local_agent', sideEffect: 'automation-write', label: 'Message a Local Agent', description: "In main chat, send one of the person's local agents a message: an answer to its question, a steer while it works, or the next thing to do" },
      { name: 'read_local_agent', sideEffect: 'read', label: 'Read a Local Agent', description: "In main chat, read one local agent's transcript, compact: messages, replies, tool calls, reports, its question or finish summary" },
      { name: 'stop_local_agent', sideEffect: 'automation-write', label: 'Stop a Local Agent', description: "In main chat, stop one of the person's local agents when they ask; what it did stays" },
      // Main chat only (CHAT_NATIVE_TOOL_NAMES): the cloud counterpart (docs/plans/environments.md E2), run by the chat tool route itself.
      // It files an action and starts a coding run, which opens a pull request.
      // Main chat only (CHAT_NATIVE_TOOL_NAMES): guest access (migration 429). Texts the guest who asked, so outward.
      { name: 'answer_guest', sideEffect: 'external-write', label: 'Answer a Guest', description: "In main chat, answer a question one of the person's guests asked through the agent the person set up for them; it is texted to that guest" },
      { name: 'ask_agent', sideEffect: 'external-write', label: 'Ask Their Agent', description: "In main chat, ask or message another person's agent (a teammate's, or another Native Intelligence user's) for the person; the answer comes back to the chat on its own, and an unlinked name lists who is linked" },
      { name: 'start_cloud_coding_run', sideEffect: 'automation-write', label: 'Start a Cloud Coding Run', description: "In main chat, file an action in a project and start a coding run on its GitHub repository in this chat's cloud environment (or a shared one the person picks); it opens a pull request. Typed turns only; once per task" },
      { name: 'list_actions', sideEffect: 'read', label: 'List Actions', description: 'List and filter actions in the workspace' },
      { name: 'get_action', sideEffect: 'read', label: 'Get Action', description: 'Get full details for a single action by ID or identifier (e.g. ENG-42)' },
      { name: 'create_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Action', description: 'Create a new task or action item' },
      { name: 'update_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Action', description: 'Edit action details, priority, or assignee' },
      { name: 'complete_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Complete Action', description: 'Mark an action as done' },
      { name: 'list_workflow_states', sideEffect: 'read', label: 'List Workflow States', description: 'List a team\'s board columns / workflow states (Todo, In Progress, Done, etc.)' },
      { name: 'confirm_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Confirm Suggestion', description: 'Confirm an AI-suggested action' },
      { name: 'dismiss_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Dismiss Suggestion', description: 'Dismiss an AI-suggested action' },
      // automation-write: applyChange runs staged mcp_call:external and delete:action handlers
      { name: 'accept_proposal', sideEffect: 'automation-write', label: 'Accept Proposal', description: 'Promote a suggested capture proposal into a real entity in one call' },
      { name: 'dismiss_proposal', sideEffect: 'internal-write', writeTarget: 'board', label: 'Dismiss Proposal', description: 'Dismiss a pending capture proposal' },
      // An artifact write: it stages suggestions the person settles on their own surface; nothing on the board changes until they accept (docs/plans/suggestions-everywhere.md).
      { name: 'suggest_changes', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Suggest Changes', description: 'Stage changes to actions, projects, milestones (or an email to a contact) as one-click suggestions the person accepts, dismisses or modifies, instead of describing them in prose: close, move, reassign, reschedule, reprioritize, create. Name items by identifier (GEN-42). Each result has a marker to place after the text it belongs to' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): accepting hands the card's proposal to the apply engine, like accept_proposal.
      { name: 'settle_card', sideEffect: 'automation-write', label: 'Settle Card', description: "Accept, dismiss or start one of the person's own pending cards (from list_bot_work, get_bot_item or a run), exactly as their click would, when they ask you to. Name the card by card_id" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): the main agent reads the bots' work (bots-v4 Phase A1), the caller's own rows and cards only.
      { name: 'list_bot_work', sideEffect: 'read', label: 'List Agent Work', description: "Every one of the person's agents, busy or not, across their workspaces: each one's state (working, asleep or awake, and why it's asleep: switched off, attempts paused, stopped by the AI limit) and what it does; the busy ones with their waiting, new, seen and running counts and their items (cards, drafts, documents, questions) with ids, then the idle ones (capped, with a count). Answers which agents they have, why one is asleep, what one does, and what's pending. The Assistant (marked self) is the person's own agent: its work in every area, and work no other agent holds, is listed under it; sequence sends, which have no agent, by lane. One agent's detail by bot_id, or find agents by name (past the caps too)" },
      { name: 'get_bot_item', sideEffect: 'read', label: 'Get Agent Item', description: "Read one of the person's agents' waiting items in full: a draft's text, a document, a question with its options, a card's proposal" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): the main agent acts on the bots' work (bots-v4 Phase A2), at the person's word, the caller's own items only.
      // Settling a review writes the person's own ledger row (and reads its notices), as their Reviewed / Dismiss click does.
      { name: 'settle_work_item', sideEffect: 'internal-write', writeTarget: 'board', label: 'Settle Agent Work', description: "Mark one of the person's agents' waiting reviews reviewed, or dismiss it, exactly as their click would, when they ask you to; dismiss also stops waiting on a question whose run is gone" },
      // Answering resumes the parked run, which then acts with its own tools: it executes staged work, like accepting a proposal.
      { name: 'send_work_answer', sideEffect: 'automation-write', label: 'Send an Agent an Answer', description: "Send the person's answer to a question one of their agents' runs is waiting on, so the run picks up from there, when they tell you the answer" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): the main agent manages the person's agents (GEN-1168), under the
      // agent editor's own rules (src/lib/bots/manage-bots.ts). A rename changes how an agent shows to everyone.
      { name: 'rename_bot', sideEffect: 'automation-write', label: 'Rename an Agent', description: "Rename one of the person's agents (a bot_id from list_bot_work) when they ask; it applies at once" },
      // delete: removes the agent row (its chats and memories cascade), only from the person's verified card; refused while a loop points at it.
      { name: 'delete_bot', sideEffect: 'delete', label: 'Delete an Agent', description: "Delete one of the person's agents once they accept the card it raises, which says what goes with it; refused while a loop points at it" },
      // delete: folds duplicates into one (loops, work, cards, actions and memories move) and deletes the spares, only from the person's one card.
      { name: 'merge_bots', sideEffect: 'delete', label: 'Merge Agents', description: "Clean up the person's duplicate agents: one card lists what is kept and what is removed; on their accept the spares' loops and work move to the one kept and the spares are deleted. Finds the duplicates itself, or takes the groups" },
      // Main chat only (CHAT_NATIVE_TOOL_NAMES): the main agent talks to the bots (bots-v4 Phases A3/A4), run by the chat tool route itself.
      // Sending starts the bot's own turn, which acts with its own tools: a turn that may write, like an answer resuming a run.
      { name: 'send_bot_message', sideEffect: 'automation-write', label: 'Message an Agent', description: "Pass the person's message to one of their agents, in the chat of the run behind an item it has waiting or in the agent's own chat with them; the agent acts on it with its own tools and replies, when the person asks you to" },
      { name: 'wait_for_bot_reply', sideEffect: 'read', label: 'Wait for an Agent', description: "Wait for an agent's reply that send_bot_message handed off as still working" },
      { name: 'get_action_suggestions', sideEffect: 'read', label: 'Action Suggestions', description: 'Get AI-suggested actions for a capture' },
      { name: 'create_actions_batch', sideEffect: 'internal-write', writeTarget: 'board', label: 'Batch Create', description: 'Create multiple actions at once' },
      { name: 'list_labels', sideEffect: 'read', label: 'List Labels', description: 'List available labels for tagging actions' },
      { name: 'create_label', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Label', description: 'Create a new workspace label with name, color, scopes, and group' },
      { name: 'update_label', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Label', description: 'Rename, recolor, or rescope an existing label' },
      { name: 'delete_label', sideEffect: 'delete', label: 'Delete Label', description: 'Delete a label from the workspace permanently' },
      { name: 'delete_action', sideEffect: 'delete', label: 'Delete Action', description: 'Delete an action permanently' },
      { name: 'reorder_actions', sideEffect: 'internal-write', writeTarget: 'board', label: 'Reorder Actions', description: 'Reorder actions — pass all action IDs in desired new order' },
      { name: 'push_action_to_asana', sideEffect: 'external-write', label: 'Push to Asana', description: 'Push an action to the workspace\'s connected Asana project as a task and link the two' },
      { name: 'push_action_to_jira', sideEffect: 'external-write', label: 'Push to Jira', description: 'Push an action to the workspace\'s connected Jira project as an issue and link the two' },
      { name: 'push_action_to_linear', sideEffect: 'external-write', label: 'Push to Linear', description: 'Push an action to the workspace\'s connected Linear team as an issue and link the two' },
      { name: 'push_action_to_copilot', sideEffect: 'external-write', label: 'Assign to Copilot', description: 'Hand an action to GitHub Copilot\'s coding agent as an issue in one of the workspace\'s repositories; its pull request is linked back' },
    ],
  },
  {
    id: 'projects',
    label: 'Projects',
    description: 'Projects, milestones, and initiative tracking',
    icon: '📊',
    tools: [
      { name: 'list_projects', sideEffect: 'read', label: 'List Projects', description: 'List workspace projects' },
      { name: 'get_project_context', sideEffect: 'read', label: 'Project Context', description: 'Get full context for a project including actions and milestones' },
      { name: 'create_project', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Project', description: 'Create a new project' },
      { name: 'update_project', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Project', description: 'Edit project details or status' },
      { name: 'list_milestones', sideEffect: 'read', label: 'List Milestones', description: 'List milestones for a project' },
      { name: 'create_milestone', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Milestone', description: 'Create a project milestone' },
      { name: 'update_milestone', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Milestone', description: 'Edit a milestone' },
    ],
  },
  {
    id: 'documents',
    label: 'Documents',
    description: 'Docs, wiki pages, and reference material',
    icon: '📄',
    tools: [
      { name: 'list_documents', sideEffect: 'read', label: 'List Documents', description: 'List documents in the workspace' },
      { name: 'get_document', sideEffect: 'read', label: 'Read Document', description: 'Read a document with backlinks and outbound graph edges' },
      // Canon documents (D1): the workspace's ground truth, read by key (never searched for).
      { name: 'read_canon', sideEffect: 'read', label: 'Read Canon', description: 'Read a canon document (product, team playbook, a content brief, voice notes) by key, or one section of it' },
      // D2: a canon document from its template (fixed sections, empty). An ordinary document create.
      { name: 'create_canon_document', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Canon', description: 'Create a canon document (product, team playbook, a content brief, voice notes) from its template' },
      // D2, decision 16: one section edit, applied at once with its sources
      // (a revision, one digest line), labelled when it rests on outside text;
      // never a card. The same kind of write as replace_section.
      { name: 'propose_section_edit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Canon Section', description: 'Edit one section of a canon document by key (replace, append or remove), with its reason and sources' },
      // Undo one edit at section level: a text write, for a person in the chat
      // only (ATTENDED_ONLY_TOOL_NAMES), like restore_document_revision.
      { name: 'revert_section_edit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Revert Edit', description: 'Undo just one edit to a document, at section level, keeping later edits to other sections' },
      { name: 'create_document', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Document', description: 'Create a new document' },
      // Canvases (whiteboards, docs/plans/canvas.md): in this category, so a persona that has documents has them.
      { name: 'read_canvas', sideEffect: 'read', label: 'Read Canvas', description: 'Read a canvas (a whiteboard): its shapes, text, connectors and cards, with their ids, boxes and words' },
      { name: 'edit_canvas', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Canvas', description: 'Add shapes, text and arrows to a canvas, or move, resize, restyle, group, restack and delete what is there' },
      { name: 'create_canvas', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Canvas', description: 'Make a new, empty canvas (a whiteboard)' },
      { name: 'comment_on_canvas', sideEffect: 'internal-write', writeTarget: 'board', label: 'Comment on Canvas', description: 'Write a comment on a canvas for the person (a thread on the canvas or one item, or a reply), marked as written by their assistant; can @-mention teammates' },
      { name: 'resolve_canvas_comment', sideEffect: 'internal-write', writeTarget: 'board', label: 'Resolve Canvas Comment', description: 'Resolve or reopen a comment thread on a canvas, as the person' },
      { name: 'update_document', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Document', description: 'Edit document content directly (published, no draft)' },
      { name: 'edit_document_content', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Content', description: 'Make a surgical text edit to a document' },
      // Part edits (documents phase 1): the same kind of write as
      // edit_document_content, addressed by line range or by heading; every one
      // is compare-and-swap and leaves a revision.
      { name: 'edit_document_lines', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Lines', description: 'Replace, insert or delete lines of a document by line number' },
      { name: 'replace_section', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Replace Section', description: 'Replace one section of a document (by heading), leaving the rest as it is' },
      { name: 'append_to_section', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Add to Section', description: 'Add text at the end of one section of a document (by heading)' },
      { name: 'remove_section', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Remove Section', description: 'Remove one section of a document (by heading), subsections included' },
      { name: 'insert_section_after', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Insert Section', description: 'Add a new section to a document after an existing one (by heading)' },
      { name: 'propose_document_edit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Propose Edit', description: 'Stage an edit to a document as a draft for the user to review' },
      // Version history (migration 364): every change to a document's text is a
      // revision. Reading it is a read; restoring one is an ordinary text write
      // (compare-and-swap, a new revision), for a person in the chat only
      // (ATTENDED_ONLY_TOOL_NAMES): an unattended run never rolls a document back.
      { name: 'list_document_revisions', sideEffect: 'read', label: 'Document History', description: "List a document's version history: who changed it (a person or Native Intelligence), what and when" },
      { name: 'get_document_revision', sideEffect: 'read', label: 'Read Version', description: 'Read one version of a document and what that change did (a line diff)' },
      { name: 'restore_document_revision', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Restore Version', description: 'Put an earlier version of a document back, as a new revision (undo an edit)' },
      // Archive (GEN-1169): the soft delete, status 'archived', restorable with
      // its history. writeTarget board, like archive_capture: it changes what the
      // shared lists show, not a run's own output, so a drafting run never does it.
      { name: 'archive_document', sideEffect: 'internal-write', writeTarget: 'board', label: 'Archive Document', description: 'Archive documents (out of the lists and search, kept with their history, restorable)' },
      { name: 'restore_document', sideEffect: 'internal-write', writeTarget: 'board', label: 'Restore Document', description: 'Bring archived documents back, as they were' },
      { name: 'archive_reports', sideEffect: 'internal-write', writeTarget: 'board', label: 'Archive Reports', description: 'Archive many skill or loop reports (or meeting preps) at once: older than N days, in a window, or one skill\'s' },
      // The hard delete: attended only (ATTENDED_ONLY_TOOL_NAMES), and only on
      // the person's card (src/lib/documents/delete-card.ts); never a canon document.
      { name: 'delete_document', sideEffect: 'delete', label: 'Delete Document', description: 'Delete a document for good, once the person accepts the card it raises' },
      // delete, not external-write: "publish" is in-app wiki state only (nothing leaves
      // the DB). It HARD-DELETEs the author's document_draft row and re-syncs (delete +
      // reinsert) entity_link rows, consuming a human's pending draft past the review gate.
      { name: 'publish_draft', sideEffect: 'external-write', label: 'Publish Draft', description: 'Publish the current draft — snapshots history and re-syncs wikilinks' },
      { name: 'link_document_to_action', sideEffect: 'internal-write', writeTarget: 'board', label: 'Link Document to Action', description: 'Attach an existing document to an action item' },
      // delete: hard DELETE of the action_document row
      { name: 'unlink_document_from_action', sideEffect: 'delete', label: 'Unlink Document from Action', description: 'Remove the link between a document and an action item' },
      { name: 'list_action_documents', sideEffect: 'read', label: 'List Action Documents', description: 'List documents linked to an action item' },
    ],
  },
  // Tables (phase 5, src/lib/ai/tools/tables.ts): the workspace's own databases. Every write is one
  // logged batch with its before and after, so the agent applies it and the person undoes it (no queue).
  // Gated with Docs (the Documents feature), where the Tables page is.
  {
    id: 'tables',
    label: 'Tables',
    description: "The workspace's own tables: rows under typed columns",
    icon: '🗂️',
    tools: [
      { name: 'find_tables', sideEffect: 'read', label: 'Find Tables', description: "Find the workspace's tables, each with its columns" },
      { name: 'get_table', sideEffect: 'read', label: 'Get Table', description: 'One table: its columns and types, row count, saved views and latest changes' },
      { name: 'create_table', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Table', description: 'Make a table to track something: typed columns, and rows from what the person said' },
      { name: 'update_table_columns', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Table Columns', description: "Add, rename, retype, set options on, require or delete a table's columns; undoable" },
      { name: 'write_rows', sideEffect: 'internal-write', writeTarget: 'board', label: 'Write Rows', description: "Add rows to a table or change rows already there, values by column name; undoable" },
      { name: 'query_rows', sideEffect: 'read', label: 'Query Rows', description: "Read a table's rows, filtered and sorted, a page at a time" },
      { name: 'archive_rows', sideEffect: 'internal-write', writeTarget: 'board', label: 'Archive Rows', description: "Archive a table's rows; undoable" },
      { name: 'undo_table_change', sideEffect: 'internal-write', writeTarget: 'board', label: 'Undo Table Change', description: 'Take back a change to a table; parts changed again since keep their newer value' },
      { name: 'list_forms', sideEffect: 'read', label: 'List Forms', description: "The workspace's forms: public links that each add a row to a table per submission" },
      { name: 'create_form', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Form', description: 'Make a form on a table: a public link whose submissions each become one new row; the link is shown once' },
      { name: 'update_form', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Form', description: "Change a form's fields or who can submit, switch it off or on, or make a new link (the old one stops)" },
      { name: 'create_form_invites', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Form Invites', description: 'Make personal links to an invited form, each storing one submission; the links are shown once and sent separately' },
    ],
  },
  // Spreadsheets (phase 3, src/lib/ai/tools/spreadsheets.ts): the workspace's own workbooks of cells and
  // formulas, read and edited through the same IronCalc engine the editor runs. Every edit is one batch
  // saved against the revision it was read at. Gated with Docs (the Documents feature), where the page lives.
  {
    id: 'spreadsheets',
    label: 'Spreadsheets',
    description: 'Workbooks of cells and formulas',
    icon: '📈',
    tools: [
      { name: 'find_spreadsheets', sideEffect: 'read', label: 'Find Spreadsheets', description: "Find the workspace's spreadsheets: id, title, sheet names, when it changed and who can see it" },
      { name: 'read_spreadsheet', sideEffect: 'read', label: 'Read Spreadsheet', description: "Read a spreadsheet: a whole-workbook summary, or given A1 ranges cell by cell (input, shown text, kind, optional styles); returns the revision an edit needs" },
      { name: 'calculate_spreadsheet', sideEffect: 'read', label: 'Calculate', description: 'Evaluate up to 20 formulas against a spreadsheet on a throwaway copy (a what-if), with optional cell overrides; writes nothing' },
      { name: 'create_spreadsheet', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Spreadsheet', description: 'Make a workbook of cells and formulas, optionally filled with sheets of values on creation' },
      { name: 'edit_spreadsheet', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Spreadsheet', description: 'Edit a spreadsheet in one all-or-nothing batch against the revision read: set, clear, format, border, fill cells, append rows, resize columns, insert/delete rows and columns, and add/rename/duplicate/delete sheets' },
      { name: 'comment_on_spreadsheet', sideEffect: 'internal-write', writeTarget: 'board', label: 'Comment on Spreadsheet', description: "Write a comment on a spreadsheet for the person (a thread on a cell or range, or a reply), marked as written by their assistant; can @-mention teammates" },
      { name: 'resolve_spreadsheet_comment', sideEffect: 'internal-write', writeTarget: 'board', label: 'Resolve Spreadsheet Comment', description: 'Resolve or reopen a comment thread on a spreadsheet, as the person' },
    ],
  },
  {
    id: 'decisions',
    label: 'Decisions',
    description: 'Decisions extracted from captures',
    icon: '⚖️',
    tools: [
      { name: 'list_decisions', sideEffect: 'read', label: 'List Decisions', description: 'List decisions from a capture' },
      { name: 'create_decision', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Decision', description: 'Log a new decision' },
      { name: 'confirm_decision', sideEffect: 'internal-write', writeTarget: 'board', label: 'Confirm Decision', description: 'Confirm an AI-suggested decision' },
      { name: 'dismiss_decision', sideEffect: 'internal-write', writeTarget: 'board', label: 'Dismiss Decision', description: 'Dismiss an AI-suggested decision' },
      { name: 'confirm_all_decisions', sideEffect: 'internal-write', writeTarget: 'board', label: 'Confirm All', description: 'Confirm all pending decisions for a capture' },
    ],
  },
  {
    id: 'emails',
    label: 'Emails',
    description: 'Gmail and Outlook inbox management',
    icon: '✉️',
    tools: [
      { name: 'list_emails', sideEffect: 'read', label: 'List Emails', description: 'List recent emails from the inbox' },
      { name: 'read_email', sideEffect: 'read', label: 'Read Email', description: 'Read a specific email or thread' },
      // internal-write: unsent DRAFT. previous_draft_id deletes a provider draft, but only one this
      // user has indexed as is_draft, id-shape checked and URL-encoded (deleteProviderDraft)
      { name: 'create_email_draft', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Draft', description: 'Create a new email draft for review and sending' },
      { name: 'get_email_summary', sideEffect: 'read', label: 'Email Summary', description: 'Get inbox status: unread, needs-reply, pending drafts' },
      { name: 'get_email_drafts', sideEffect: 'read', label: 'Get Drafts', description: 'List pending AI drafts for review' },
      { name: 'generate_email_drafts', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Generate Drafts', description: 'AI-generate batch draft replies for the inbox' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): rewrites an unsent draft in place (the row and the mailbox's draft), never sends.
      { name: 'revise_email_draft', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Revise Draft', description: 'Rewrite one of the person\'s own unsent email drafts in place, in Native Intelligence and in their mailbox, when they ask for a change; never sends' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES). internal-write: like a draft, it changes only the
      // person's OWN mailbox (a label, a folder, a read flag) and reaches nobody; every change is
      // reversible (the result's undo), and Trash / Spam are never touched (src/lib/email/thread-triage.ts).
      { name: 'update_email_thread', sideEffect: 'internal-write', writeTarget: 'board', label: 'Triage Threads', description: 'Archive (or move back to the inbox), mark read or unread, star, label or mute threads in the person\'s own mailbox; every change can be undone' },
      // Attended chat only, and ALWAYS the person's approval card (src/lib/safety/outward-gate.ts): it
      // calls the sender's one-click link or sends an unsubscribe email from their mailbox.
      { name: 'unsubscribe_thread', sideEffect: 'external-write', label: 'Unsubscribe', description: 'Unsubscribe the person from the mailing list a thread came from (its one-click link, or an unsubscribe email), once they approve the card' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): hard-deletes Native Intelligence's own draft rows and their mailbox drafts, never sends (GEN-1165).
      { name: 'discard_email_draft', sideEffect: 'delete', label: 'Discard Drafts', description: 'Discard email drafts Native Intelligence wrote (one or many) from the person\'s mailbox and from Native Intelligence, with why, when they ask; never touches a draft they wrote, never sends' },
    ],
  },
  {
    id: 'contacts',
    label: 'Contacts & Companies',
    description: 'Contacts, companies, and CRM relationship management',
    icon: '👥',
    tools: [
      { name: 'list_contacts', sideEffect: 'read', label: 'List Contacts', description: 'List contacts in the workspace' },
      { name: 'get_contact', sideEffect: 'read', label: 'Get Contact', description: 'Get contact details' },
      { name: 'get_contact_details', sideEffect: 'read', label: 'CRM Details', description: 'Get full CRM profile: interactions, meetings, open actions, pending commitments, emails, decisions' },
      { name: 'get_company_overview', sideEffect: 'read', label: 'Company Overview', description: 'Get account-level company overview: visible people, open actions, pending commitments, meetings, emails, decisions' },
      { name: 'list_companies', sideEffect: 'read', label: 'List Companies', description: 'List the companies in the CRM with contact/meeting counts and last interaction — the way to find a company_id' },
      { name: 'create_company', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Create Company', description: 'Add a company to the CRM' },
      { name: 'update_company', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update Company', description: 'Edit a company: name, domain, industry, size, address, tags, stage, owner, revenue' },
      // Deals (roadmap #8, src/lib/ai/tools/deals.ts): every write is logged with its before and after,
      // so the agent applies a change an email, meeting or text makes and the person undoes it (no queue).
      { name: 'find_deals', sideEffect: 'read', label: 'Find Deals', description: 'Find deals by name, stage, open/won/lost, company or contact, with every pipeline\'s stages' },
      { name: 'get_deal', sideEffect: 'read', label: 'Get Deal', description: 'One deal with its recent changes and where each came from' },
      { name: 'create_deal', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Create Deal', description: 'Add a deal: value, stage, close date, owner, company, contacts' },
      { name: 'update_deal', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update Deal', description: 'Change a deal\'s value, stage, close date, owner, company, contacts or custom fields; undoable' },
      { name: 'move_deal', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Move Deal', description: 'Move a deal to another pipeline stage (won, lost, proposal…); undoable' },
      { name: 'undo_deal_change', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Undo Deal Change', description: 'Take back a change to a deal; fields changed again since keep their newer value' },
      { name: 'define_custom_field', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Define Custom Field', description: `Add a custom field (text, number, date, select, multi-select, checkbox, URL, email, phone, person, currency or relation) to every one of a kind: ${customFieldKindList('many', 'or')}` },
      { name: 'set_custom_fields', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Set Custom Fields', description: `Set custom field values on a ${customFieldKindList('one', 'or')}` },
      { name: 'create_contact', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Create Contact', description: 'Add a new contact' },
      // Bringing existing customers in (roadmap track G, src/lib/ai/tools/contact-import.ts). Not attended only:
      // they run on the person's own text turn too; the writes refuse an unattended turn themselves.
      { name: 'read_contact_file', sideEffect: 'read', label: 'Read Contact File', description: 'Read a spreadsheet (CSV, Excel) or phone contacts file the person sent and map its columns to CRM fields' },
      { name: 'import_contact_file', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Import Contacts', description: 'Import a spreadsheet or phone contacts file into the CRM: deduped, never over their edits, undoable as a whole; nothing goes out' },
      { name: 'import_stripe_customers', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Import Stripe Customers', description: 'Import the customers of their connected Stripe account, with their payments: deduped, undoable as a whole; nothing goes out, nothing in Stripe changes' },
      { name: 'list_contact_imports', sideEffect: 'read', label: 'List Contact Imports', description: 'Their recent imports of existing customers (files and app exports, Google Contacts, HubSpot, Brevo, Stripe) with counts and the contacts to check' },
      { name: 'undo_contact_import', sideEffect: 'delete', label: 'Undo Contact Import', description: 'Take one import back as a whole: the contacts it added are removed, what it changed goes back; edits since stay' },
      // Work from other tools (docs/plans/imports.md, src/lib/ai/tools/imports.ts). Staging writes only the
      // import's own journal (a preview); the person runs and undoes it on the preview page, never the agent.
      { name: 'stage_import_from_file', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Prepare Import', description: 'Read a task CSV or a Notion export the person gave you and prepare an import: a preview they run from the Import page; nothing is made' },
      { name: 'stage_linear_import', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Prepare Linear Import', description: 'Prepare an import of issues from the connected Linear: a preview they run from the Import page; nothing is made' },
      { name: 'list_imports', sideEffect: 'read', label: 'List Imports', description: 'Their recent imports of tasks, Linear issues and Notion pages, with status, summary and the page to open each' },
      { name: 'update_contact', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update Contact', description: 'Edit contact details' },
      { name: 'update_crm_contact', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update CRM', description: 'Update CRM relationship fields' },
      // internal-write: one paid web search (counted as a read, like web research) whose
      // result fills the contact's own empty columns. Asks first: confirmed_with_user.
      { name: 'enrich_contact', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Enrich Contact', description: ENRICH_CONTACT_DESCRIPTION },
      // automation-write: the link goes to every customer after a job, from the owner's mailbox; from a text it waits for the owner's card.
      { name: 'set_review_link', sideEffect: 'automation-write', label: 'Set Review Link', description: "Save the business's Google review link, sent once to each customer after their job is done" },
      // external-write: it emails the customer (the review request), so from a text it waits for the owner's card (a sender's number can be faked).
      { name: 'complete_job', sideEffect: 'external-write', label: 'Complete Job', description: "Mark a customer's job done; with a review link set, that customer gets one review request for the job" },
      // The business's front door (roadmap B, src/lib/ai/tools/business.ts): customers' quotes, what
      // its customers' assistant may tell them, open slots and bookings. In the CRM: customers are contacts.
      // Customer text (their notes) is fenced inside the result (outside-text-tools.ts).
      { name: 'list_quotes', sideEffect: 'read', label: 'List Quotes', description: "List the quotes customers sent the business (its website's quote form, texts), newest first" },
      { name: 'get_quote', sideEffect: 'read', label: 'Get Quote', description: "Read one customer's quote in full: items, sizes, price, dates, address and what they wrote" },
      { name: 'update_quote', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update Quote', description: "Change a quote's status, price or notes; never texts the customer" },
      { name: 'get_business_profile', sideEffect: 'read', label: 'Business Profile', description: "What the business's customers are told, its booking hours, booking link, customer number and quote form" },
      // Attended only (ATTENDED_ONLY_TOOL_NAMES): what customers hear is rewritten only at the person's word.
      { name: 'update_business_profile', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Update Business Profile', description: "Change what the business's customers are told (services, prices, FAQ) and when jobs can be booked" },
      // Attended only: a new secret URL for the website's quote form (the old one stops).
      { name: 'create_quote_form_link', sideEffect: 'internal-write', writeTarget: 'crm', label: 'Quote Form Link', description: "Make the secret URL the business's website quote form posts to; any old one stops working" },
      { name: 'find_booking_slots', sideEffect: 'read', label: 'Find Booking Slots', description: "The business's open times for a job, from its booking hours and the owner's calendar" },
      { name: 'list_bookings', sideEffect: 'read', label: 'List Bookings', description: "The business's customer bookings, confirmed or waiting for the owner's yes" },
      // external-write: the owner's own change to a confirmed booking (src/lib/customers/booking-changes.ts): its
      // calendar event follows and the customer is texted from the business number, so from a text it is the
      // owner's card first (a sender's number can be faked). Never an unattended run's.
      { name: 'move_booking', sideEffect: 'external-write', label: 'Move Booking', description: "Move a customer's confirmed booking to another time; its calendar event follows and the customer is texted" },
      { name: 'cancel_booking', sideEffect: 'external-write', label: 'Cancel Booking', description: "Cancel a customer's confirmed booking; its calendar event is deleted and the customer is texted" },
      // external-write: the owner's answer to a quote (roadmap F3, src/lib/customers/quote-reply.ts), texted from
      // the business number or emailed from their mailbox to a number or address a web form typed. The outward gate
      // holds every call as the owner's card showing exactly who gets what text; the tool runs only as that card's
      // replay. Neither moves money (send_payment_link stays the one money tool).
      { name: 'send_quote', sideEffect: 'external-write', label: 'Send Quote', description: "Send a customer their quote's price and the booking link to pick a time; always the owner's approval card first" },
      // external-write: books the time the customer chose (a customer's booking, the owner's calendar, the customer's confirmation text).
      { name: 'book_quote', sideEffect: 'external-write', label: 'Book Quote', description: "Book the time a customer chose for their quote: the owner's calendar and a confirmation text; always the owner's approval card first" },
      // external-write: a payment link to a customer (roadmap C2): a Stripe Payment Link on the owner's own
      // connected account, texted from the business number / emailed from their mailbox. The agent's ONE money
      // tool: nothing refunds, pays out or edits Stripe (src/lib/ai/__tests__/payments-tool.test.ts). The outward
      // gate holds every call as the owner's card once Stripe is ready; before that it only texts them the setup link.
      { name: 'send_payment_link', sideEffect: 'external-write', label: 'Send Payment Link', description: "Send a customer a payment link for a quote or job, paid by card into the owner's own Stripe; always the owner's approval card first" },
      // The business's own website in a GitHub repo, worked on by text (roadmap track E, src/lib/ai/tools/website.ts).
      // connect_website reads the repo and saves it (and the project its runs use). The other three open a pull
      // request on that repo only (automation-write: a coding run, or GitHub's revert): nothing goes live until the
      // owner's merge card gets their yes (src/lib/website/approval.ts), so a text turn doesn't hold them a second time.
      { name: 'list_website_repos', sideEffect: 'read', label: 'List Website Repos', description: "The owner's GitHub repositories, the likeliest to be their business's website first, numbered" },
      { name: 'connect_website', sideEffect: 'internal-write', writeTarget: 'board', label: 'Connect Website', description: "Connect the business's website repo: read how it's built, where it's hosted and its quote or contact form" },
      { name: 'wire_website_form', sideEffect: 'automation-write', label: 'Wire Website Form', description: "Open a pull request that makes the website's form also send requests to the business; live only on the owner's yes" },
      { name: 'change_website', sideEffect: 'automation-write', label: 'Change Website', description: "Make a change the owner asked for on their website, as a pull request; live only on the owner's yes" },
      { name: 'undo_website_change', sideEffect: 'automation-write', label: 'Undo Website Change', description: "Undo the last website change, as a pull request; live only on the owner's yes" },
      // The website we make and host for them (src/lib/sites, src/lib/ai/tools/my-website.ts). None puts anything
      // online: the server raises the owner's own card for each version (src/lib/sites/approval.ts).
      { name: 'get_my_website', sideEffect: 'read', label: 'Get My Website', description: "Where the website you made for the business stands: online or not, what waits for a yes, its earlier versions" },
      { name: 'make_my_website', sideEffect: 'automation-write', label: 'Make My Website', description: "Make a website for a business that has none, from its profile and what the owner said; online only on the owner's yes" },
      { name: 'bring_in_old_website', sideEffect: 'automation-write', label: 'Read Old Website', description: "Bring in the website a business already has: read its public pages, to make a new one from it" },
      { name: 'choose_from_old_website', sideEffect: 'automation-write', label: 'Choose From Old Website', description: 'What comes over from their old website, and which of two answers is right' },
      { name: 'use_own_website_address', sideEffect: 'automation-write', label: 'Use Own Website Address', description: "Put the business's website at an address it owns, or look whether it works yet" },
      // Buying is a button on a signed-in page, never a tool (src/lib/sites/buy/order.ts press).
      { name: 'find_website_address', sideEffect: 'read', label: 'Find Website Address', description: 'Web addresses the business can buy for its website, with both prices and the page where the owner presses Buy' },
      { name: 'stop_renewing_website_address', sideEffect: 'automation-write', label: 'Stop Renewing Website Address', description: 'Let the web address the business bought here run out instead of renewing it' },
      { name: 'make_website_from_old', sideEffect: 'automation-write', label: 'Make Website From Old', description: "Make the new website from what they kept of the old one; online only on the owner's yes" },
      { name: 'change_website_booking', sideEffect: 'automation-write', label: 'Change Website Booking', description: "Let people book a time on the website you made for the business, stop that, or change what they can book; online only on the owner's yes" },
      { name: 'change_my_website', sideEffect: 'automation-write', label: 'Change My Website', description: "Change the website you made for the business (hours, prices, a holiday line); online only on the owner's yes" },
      { name: 'restore_my_website', sideEffect: 'automation-write', label: 'Restore My Website', description: "Bring back an earlier version of the website you made, or its front page; online only on the owner's yes" },
      { name: 'create_website_photo_link', sideEffect: 'automation-write', label: 'Website Photo Link', description: 'A private link where the owner looks at the website and adds photos, without signing in' },
      { name: 'list_workspace_members', sideEffect: 'read', label: 'List Members', description: 'List all workspace members with IDs and names — use to assign actions, and to resolve a person\'s name to their subject_member_id for person-scoped claim queries' },
    ],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    description: 'Calendar events and scheduling',
    icon: '📅',
    tools: [
      { name: 'get_calendar_events', sideEffect: 'read', label: 'Get Events', description: 'List calendar events for a date range' },
      // Availability (src/lib/availability): working hours minus busy time on every calendar that counts.
      // With `people`, a time that works for teammates in the workspace too: busy time only crosses between them (src/lib/availability/team.ts).
      { name: 'find_times', sideEffect: 'read', label: 'Find Times', description: 'When the person, or the person and teammates, are free to meet: up to three times to offer and every free stretch in a range' },
      { name: 'get_working_hours', sideEffect: 'read', label: 'Get Working Hours', description: "The person's working hours, dated changes and whether teammates see when they're busy" },
      { name: 'set_working_hours', sideEffect: 'internal-write', writeTarget: 'board', label: 'Set Working Hours', description: "Change the person's working hours, a date's hours, a day off, or whether teammates see when they're busy" },
      // Time offers (src/lib/time-offers): times offered to an outside person, held until they pick one.
      // external-write: by email or text it reaches them (the outward gate's card); by link it sends nothing (action-review.ts preApprovedCall).
      { name: 'offer_times', sideEffect: 'external-write', label: 'Offer Times', description: "Offer someone outside two or three times to meet, held until they pick one on a private link or by replying; by email or text only on the person's card" },
      { name: 'list_time_offers', sideEffect: 'read', label: 'List Time Offers', description: "The person's time offers and the meetings booked from them" },
      { name: 'withdraw_time_offer', sideEffect: 'internal-write', writeTarget: 'board', label: 'Withdraw Time Offer', description: 'Take back an open time offer: its held times are free again' },
      // external-write: deletes the provider event, and the calendar tells the guest.
      { name: 'cancel_offered_meeting', sideEffect: 'external-write', label: 'Cancel Offered Meeting', description: 'Cancel a meeting a guest booked from a time offer; the calendar tells them' },
      // external-write: the provider event and its invitation; pre-approved when the person saw who the offer went to, else their card (src/lib/time-offers/agent-booking.ts).
      { name: 'accept_time_offer', sideEffect: 'external-write', label: 'Accept Time Offer', description: "Book one of an offer's own times for its own recipient, who answered in words" },
      // Polls (availability phase 5): an offer to several guests, booked when all have answered.
      // external-write: the last answer books (the provider event and its invitations); gated as accept_time_offer.
      { name: 'record_time_offer_answer', sideEffect: 'external-write', label: 'Record Poll Answer', description: "Record which of a poll's own times work for one of its own guests, who answered in words; the last answer books" },
      // external-write: the provider event and its invitations, at the person's word; gated as accept_time_offer.
      { name: 'book_poll_time', sideEffect: 'external-write', label: 'Book Poll Time', description: "Book one of a poll's times now with whoever can make it" },
      // external-write: by email or text it reaches the guests (the outward gate's card); by link it sends nothing.
      { name: 'nudge_time_offer', sideEffect: 'external-write', label: 'Nudge Poll Guests', description: "Remind a poll's guests who haven't answered; by email or text only on the person's card" },
      // Booking links (src/lib/booking-links): standing public pages to book time with the person or their team.
      // internal-write: a link is the workspace's own and undoable (turned off, changed back); no card. Attended only (ATTENDED_ONLY_TOOL_NAMES).
      { name: 'list_booking_links', sideEffect: 'read', label: 'List Booking Links', description: "The workspace's booking links, each with its address to share" },
      { name: 'create_booking_link', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Booking Link', description: 'Make a standing page anyone can book time with the person (or their team) from' },
      { name: 'update_booking_link', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Booking Link', description: 'Change a booking link, or turn it off or on' },
      // Booking insights (src/lib/booking-links/bookings.ts): the bookings the person hosts, never a teammate's alone.
      // Guests' answers are fenced (outside-text-tools.ts).
      { name: 'list_link_bookings', sideEffect: 'read', label: 'List Link Bookings', description: "The bookings the person's booking links made: upcoming, past (with attendance) or cancelled" },
      { name: 'get_booking_insights', sideEffect: 'read', label: 'Booking Insights', description: "Bookings, meeting hours, no-shows and top links over a range, for the person's booking links" },
      // internal-write: a mark on the person's own booking, cleared as easily; it tells nobody. Attended only.
      { name: 'mark_booking_attendance', sideEffect: 'internal-write', writeTarget: 'board', label: 'Mark Attendance', description: 'Mark a past booking-link meeting attended or a no-show' },
      // delete (every delete_ tool is): its page stops taking bookings; the row stays, and update_booking_link turns it back on.
      { name: 'delete_booking_link', sideEffect: 'delete', label: 'Turn Off Booking Link', description: 'Turn a booking link off: its page stops taking bookings' },
      // external-write: provider write: the provider emails every attendee
      { name: 'create_calendar_event', sideEffect: 'external-write', label: 'Create Event', description: 'Create a new calendar event' },
      // external-write: provider write: attendees get update emails
      { name: 'update_calendar_event', sideEffect: 'external-write', label: 'Update Event', description: 'Edit a calendar event' },
      // delete: deletes the provider event
      { name: 'delete_calendar_event', sideEffect: 'delete', label: 'Delete Event', description: 'Remove a calendar event' },
    ],
  },
  {
    id: 'attachments',
    label: 'Attachments',
    description: 'File attachments on captures and actions',
    icon: '📎',
    tools: [
      { name: 'list_attachments', sideEffect: 'read', label: 'List Attachments', description: "List file attachments on a capture, an action, a project or a table's row" },
      { name: 'get_attachment_content', sideEffect: 'read', label: 'Get Content', description: 'Get file content or download URL' },
      // Comments on a file (migration 711): a thread on a place on a PDF's page, the whole file, or a reply, for the person.
      { name: 'comment_on_file', sideEffect: 'internal-write', writeTarget: 'board', label: 'Comment on File', description: "Write a comment on an uploaded file or a team chat file for the person (a thread on a place on a PDF's page or the whole file, or a reply), marked as written by their assistant; can @-mention teammates" },
      { name: 'read_chat_file', sideEffect: 'read', label: 'Read Chat File', description: 'Read a file the user just uploaded in chat, or look at a photo they uploaded, by storage_path, without attaching it' },
      { name: 'attach_chat_file', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Attach File', description: 'Attach a chat-uploaded file to an action or capture' },
    ],
  },
  {
    id: 'initiatives',
    label: 'Initiatives',
    description: 'Strategic objectives and OKRs',
    icon: '🎯',
    tools: [
      { name: 'list_initiatives', sideEffect: 'read', label: 'List Initiatives', description: 'List initiatives with progress, project rollup, and health' },
      { name: 'get_initiative', sideEffect: 'read', label: 'Get Initiative', description: 'Get full initiative details including child projects and action rollup' },
      { name: 'create_initiative', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Initiative', description: 'Create a new strategic objective or OKR' },
      { name: 'update_initiative', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Initiative', description: 'Edit initiative details or status' },
    ],
  },
  {
    id: 'cycles',
    label: 'Cycles',
    description: 'Sprints and time-boxed iterations',
    icon: '🔄',
    tools: [
      { name: 'list_cycles', sideEffect: 'read', label: 'List Cycles', description: 'List cycles (sprints) for a team with status and action stats' },
      { name: 'get_cycle', sideEffect: 'read', label: 'Get Cycle', description: 'Get cycle details with list of actions in the cycle' },
      { name: 'create_cycle', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Cycle', description: 'Create a new sprint cycle for a team' },
      { name: 'start_cycle', sideEffect: 'internal-write', writeTarget: 'board', label: 'Start Cycle', description: 'Start a cycle — only one per team can be active' },
      { name: 'complete_cycle', sideEffect: 'internal-write', writeTarget: 'board', label: 'Complete Cycle', description: 'Complete a cycle and optionally roll unfinished actions forward' },
    ],
  },
  {
    id: 'comments',
    label: 'Comments',
    description: 'Threaded comments on actions, captures, and documents',
    icon: '💬',
    tools: [
      { name: 'list_comments', sideEffect: 'read', label: 'List Comments', description: 'List top-level comments on an entity' },
      { name: 'add_comment', sideEffect: 'internal-write', writeTarget: 'board', label: 'Add Comment', description: 'Add a comment or reply to an existing comment' },
      { name: 'get_comment_replies', sideEffect: 'read', label: 'Get Replies', description: 'Get threaded replies for a comment' },
    ],
  },
  {
    id: 'calendar_capture',
    label: 'Calendar & Captures',
    description: 'Meeting-capture sync, preparation, and follow-up',
    icon: '🔗',
    tools: [
      // automation-write: bulk sync job (contacts + pending captures); makes no provider write
      { name: 'sync_calendar', sideEffect: 'automation-write', label: 'Sync Calendar', description: 'Sync upcoming calendar events to captures for meeting tracking' },
      { name: 'get_upcoming_meetings', sideEffect: 'read', label: 'Upcoming Meetings', description: 'Get next meetings with their capture status' },
      { name: 'create_capture_from_event', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Capture from Event', description: 'Create a capture from a specific calendar event' },
      { name: 'draft_followup_email', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Draft Follow-up', description: 'Generate a follow-up email draft from a processed capture' },
      { name: 'get_meeting_prep', sideEffect: 'read', label: 'Meeting Prep', description: 'Search past captures, actions, and decisions to prepare for a meeting, with the goal the user set for it' },
      { name: 'set_meeting_goal', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Meeting Goal', description: "Set or clear the user's goal for one of their upcoming meetings (what they want out of the call), by its calendar event id and start" },
      // The meeting agent (roadmap #12, migration 723): dials in to the person's meeting as their AI assistant; always the person's card first.
      { name: 'send_agent_to_meeting', sideEffect: 'external-write', label: 'Send Assistant to Meeting', description: "Send the person's AI assistant to one of their meetings in their place: it dials in, says it is their AI assistant taking notes, speaks only from the brief they approve, and texts them if it needs them; always the person's approval card first" },
    ],
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Workspace dashboard and status overview',
    icon: '📋',
    tools: [
      { name: 'get_dashboard_summary', sideEffect: 'read', label: 'Dashboard Summary', description: "Get the user's dashboard — assigned actions, overdue items, reviews, cycle progress" },
      // Pages in the chat (docs/plans/one-agent-and-chat-pages.md, Part 1).
      // Here because every edition has the dashboard, so every chat can show.
      { name: 'show', sideEffect: 'read', label: 'Show', description: 'Put a page in the chat: a live list or board of records filtered your way, one record, the calendar for a day, week or month, a mail folder or thread, or a whole page (a team board, sequences, prospecting, flows, evals, campaigns, knowledge, the Library of knowledge packages, agents & skills, teams, the browser). The answer to "what\'s due", "my open deals", "my week", "unread from Acme" and the like, instead of rows in prose' },
      // Attended only (ATTENDED_ONLY_TOOL_NAMES): reads a card on the person's screen.
      { name: 'read_card', sideEffect: 'read', label: 'Read Card', description: "Read the rows a card in this chat shows the person now, their own filter, sort and search changes included, with the fields asked for" },
    ],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: "What happened for the person lately: their agent's events",
    icon: '🔔',
    tools: [
      // The person's agent events, not a list of notices (docs/plans/retire-notifications-page.md).
      { name: 'get_notifications', sideEffect: 'read', label: 'Get Notifications', description: "What happened for the person over the last 7 days, told or not: their agent's events (waiting on them, drafts, mail, meetings, mentions, teammates' updates, reminders, failures, finished work), one line each, counted by kind. Titles are data, clipped. An agent's pending work is list_bot_work's" },
      // One team chat message, its thread so far and its channel's name, read as the caller (their channels only;
      // never on a guest's or a linked agent's turn). The read a chat_message loop's step makes.
      { name: 'read_team_chat_message', sideEffect: 'read', label: 'Read a Team Chat Message', description: "Read one team chat message by id (a chat loop's {{trigger.chat_message_id}}): who wrote it, its words, the thread so far and the channel's name; only in channels the person can read" },
      // Channel polls (docs/plans/channels-inbox.md, migration 703): read as the caller, their channels only; an anonymous poll names nobody.
      { name: 'read_team_chat_poll', sideEffect: 'read', label: 'Read a Team Chat Poll', description: "Read one team chat poll's question, options and vote counts, whether it is open, and who chose what unless it is anonymous; only in channels the person can read" },
      // external-write: it posts to teammates, so the outward gate holds every call for the person's card (outward-gate.ts);
      // attended only (ATTENDED_ONLY_TOOL_NAMES), never on a guest's or linked agent's turn.
      { name: 'post_team_chat_poll', sideEffect: 'external-write', label: 'Post a Team Chat Poll', description: "Post a poll (a question and 2 to 10 options) in a team chat channel as the person's agent, only once they accept its card" },
    ],
  },
  {
    id: 'search',
    label: 'Search',
    description: 'Cross-entity workspace search',
    icon: '🔍',
    tools: [
      { name: 'find', sideEffect: 'read', label: 'Find', description: 'Unified ranked search across claims, captures, documents (+ optional attachments/contacts/emails) — fuses keyword, semantic, and recency in one list with inline provenance; supports since/until temporal recall' },
      { name: 'search', sideEffect: 'read', label: 'Search', description: 'Deprecated: prefer find. Universal keyword search across actions, captures, documents, projects, decisions, claims, contacts, and emails' },
      { name: 'deep_search', sideEffect: 'read', label: 'Deep Search', description: 'Deprecated: prefer find. AI-powered semantic search across captures and file attachments using vector similarity' },
    ],
  },
  {
    id: 'flows',
    label: 'Flows',
    description: 'Workspace automations (loops), each with an agent — status, schedule, capture, calendar, mail, chat and document triggers running HTTP calls or skills',
    icon: '⚡',
    tools: [
      { name: 'list_flows', sideEffect: 'read', label: 'List Flows', description: 'List automations (loops) in the workspace, each with its trigger, actions, on/off state and agent: the teammate that tells the person about its runs' },
      // automation-write: an automation that later runs HTTP calls at a caller-chosen URL, skills or capture archiving.
      // A loop the person asks for is saved on (enabled: true); one the agent proposes is saved off until their yes; a webhook loop
      // switches on only from the person's verified card (flow-approvals.ts needsSwitchOnCard). Attended only (ATTENDED_ONLY_TOOL_NAMES): no unattended run builds or switches on a loop.
      { name: 'create_flow', sideEffect: 'automation-write', label: 'Create Flow', description: 'Create a loop: a status, schedule, capture, calendar, PR, quote, mail, chat, document or watched-page trigger that runs HTTP calls, skills or capture archiving. A loop the person asked for is on at once; one you propose waits for their yes, and one with a webhook (http_post) step for their approval card. Every loop has an agent: pick one, or it gets a default' },
      // automation-write: re-aims or switches on an existing automation (switching one on needs confirmed_with_user;
      // a webhook loop switches on only from the person's verified card, and someone else's outward or acting loop
      // only from its owner's: F1 flow-approvals.ts). Attended only.
      { name: 'update_flow', sideEffect: 'automation-write', label: 'Update Flow', description: 'Edit a loop: its trigger, actions, on/off state, agent, a skill step\'s report title or trust. Switching a loop on needs the person\'s yes; one with a webhook (http_post) step needs their approval card, and someone else\'s loop that acts outside Native Intelligence or on its own needs its owner\'s' },
      // Attended only (ATTENDED_ONLY_TOOL_NAMES). Deletes only from the person's verified card (F1).
      { name: 'delete_flow', sideEffect: 'delete', label: 'Delete Flow', description: 'Delete a loop and its run history, once the person accepts the card it raises' },
      // automation-write: changes who an automation runs as (whose data and connections). Attended only;
      // the NEW owner accepts a verified card (F1).
      { name: 'transfer_flow_owner', sideEffect: 'automation-write', label: 'Transfer Flow Owner', description: 'Hand a loop to another member so it runs as them, once they accept the card it raises' },
      // The reverse: a member asks the CURRENT owner for a loop; their card. Attended only (F1).
      { name: 'request_flow_takeover', sideEffect: 'automation-write', label: 'Request Flow Takeover', description: "Ask a loop's owner to hand it to you so you can change it, once they accept the card it raises" },
      { name: 'list_flow_runs', sideEffect: 'read', label: 'List Flow Runs', description: 'Inspect flow delivery history — fired/failed, HTTP response, error, latency' },
      { name: 'get_flow_run', sideEffect: 'read', label: 'Get Flow Run', description: 'Read one loop run in full: each step\'s result, response and output preview' },
      // The person's own page watches only (page-watch.ts); the page's lines come back fenced as a stranger's text.
      { name: 'get_page_change', sideEffect: 'read', label: 'Get Page Change', description: 'Read what changed on a web page you watch with a page-watch loop: its address, what you asked to hear about, and the new lines on the page' },
      // automation-write: runs the loop's skill steps (paid, as the caller, report mode, nothing delivered);
      // HTTP calls are rendered, never sent (F1, src/lib/flows/test-fire.ts). Attended only.
      { name: 'test_flow', sideEffect: 'automation-write', label: 'Test Flow', description: 'Dry-run a loop against a sample: skill steps run for real but deliver nothing, HTTP calls are shown, not sent' },
    ],
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    description: 'Claims-based knowledge graph — durable facts, decisions, and links across the workspace',
    icon: '🧠',
    tools: [
      { name: 'list_claims', sideEffect: 'read', label: 'List Claims', description: 'List claims by linked entity, type, or status; group_by_change buckets new/newly-confirmed/superseded for "what\'s new on project X"' },
      { name: 'get_claim', sideEffect: 'read', label: 'Get Claim', description: 'Read a claim with its sources and graph neighbors' },
      { name: 'search_claims', sideEffect: 'read', label: 'Search Claims', description: 'Deprecated: prefer find. Semantic search over claims — "what does the workspace know about X?"' },
      { name: 'create_claim', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Claim', description: 'Propose a new claim with sources and entity links (defaults to suggested)' },
      { name: 'confirm_claim', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Confirm Claim', description: 'Mark a suggested claim as confirmed' },
      { name: 'dismiss_claim', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Dismiss Claim', description: 'Dismiss a suggested or active claim' },
      { name: 'supersede_claim', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Supersede Claim', description: 'Replace a stale claim with an updated version (creates a new claim, marks the old superseded)' },
      { name: 'link_entities', sideEffect: 'internal-write', writeTarget: 'board', label: 'Link Entities', description: 'Create a graph edge between any two entities (claim, document, contact, etc.)' },
      { name: 'list_entity_links', sideEffect: 'read', label: 'List Entity Links', description: 'List the graph edges connected to an entity' },
      // delete: hard DELETE of entity_link rows
      { name: 'unlink_entities', sideEffect: 'delete', label: 'Unlink Entities', description: 'Remove a graph edge between two entities' },
      { name: 'traverse', sideEffect: 'read', label: 'Traverse Graph', description: 'Walk one hop in the entity graph — find what links to or from an entity (returns labels inline)' },
      { name: 'get_context_bundle', sideEffect: 'read', label: 'Context Bundle', description: 'Assemble the connected knowledge subgraph around an entity in one call — claims, linked entities, and edges with labels' },
      { name: 'ingest_source', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Ingest Source', description: 'Kick off background ingestion of a file, capture, document, conversation, or URL into the knowledge graph' },
      { name: 'ingest_reference', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Ingest Reference', description: 'Turn a PDF spec (API docs, data models) into a navigable reference wiki — index + per-endpoint pages with verbatim payloads' },
      { name: 'list_packages', sideEffect: 'read', label: 'List Packages', description: 'List the workspace knowledge packages — named, shareable bundles of curated context' },
      { name: 'get_package', sideEffect: 'read', label: 'Get Package', description: 'Read a knowledge package — its pinned entities, rules, resolved claims, and compiled brief' },
      { name: 'create_package', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Package', description: 'Create a knowledge package to curate and gate context about a subject, project, or initiative' },
      { name: 'update_package', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Package', description: 'Rename a package or change its description, visibility, or standing inclusion rules' },
      { name: 'add_to_package', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Add To Package', description: 'Pin an entity (claim, document, capture, project, contact...) into a knowledge package' },
      // delete: hard DELETE of the knowledge_package_item row
      { name: 'remove_from_package', sideEffect: 'delete', label: 'Remove From Package', description: 'Remove a pinned entity from a knowledge package' },
    ],
  },
  {
    id: 'sequences',
    label: 'Sequences',
    description: 'Outreach email sequences — multi-step templated campaigns sent from the user\'s own mailbox, auto-stopping on reply. Agents draft, stage and ask to launch; a launch sends only on the person\'s yes to its card.',
    icon: '📨',
    tools: [
      { name: 'list_sequences', sideEffect: 'read', label: 'List Sequences', description: 'List outreach sequences with enrollment and reply counts' },
      { name: 'get_sequence', sideEffect: 'read', label: 'Get Sequence', description: 'Get sequence detail — steps with sent/failed counts and every enrollment\'s status/exit reason' },
      { name: 'create_sequence', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Sequence', description: 'Create an outreach sequence as a draft (never sends; the user launches from Review & Launch)' },
      // automation-write: can resume a launched sequence (live outbound email)
      { name: 'update_sequence', sideEffect: 'automation-write', label: 'Update Sequence', description: 'Edit a sequence\'s structure or pause/resume/archive it (cannot launch)' },
      // internal-write: staged inert: next_send_at NULL until the user launches
      { name: 'enroll_contacts_in_sequence', sideEffect: 'external-write', label: 'Enroll Contacts', description: 'Stage CRM contacts into a sequence with per-contact skip reasons (inert until the user launches)' },
      { name: 'remove_from_sequence', sideEffect: 'internal-write', writeTarget: 'board', label: 'Remove From Sequence', description: 'Exit a contact\'s enrollment so no further steps send (never retracts sent mail)' },
      // external-write: on the person's yes it arms sending. The call itself only raises their card (UNREVIEWED in action-review.ts).
      { name: 'launch_sequence', sideEffect: 'external-write', label: 'Launch Sequence', description: 'Ask the person to launch a sequence: one card with every email and recipient; it sends only on their yes (in the app, or by text with the card\'s code)' },
    ],
  },
  {
    id: 'campaigns',
    label: 'Campaigns',
    description:
      "Campaigns — the named pushes a marketer's work and knowledge hang off, and the outreach that sends: an audience (a CRM filter or group) through a sequence, launched on the person's yes. No delete: a campaign is an anchor other records point at, so retiring one is a status change.",
    icon: '📣',
    tools: [
      { name: 'list_campaigns', sideEffect: 'read', label: 'List Campaigns', description: 'List the workspace\'s campaigns with status, objective, channels and dates, and for one that sends its audience and sent / replied / opted-out counts — the way to find a campaign_id' },
      { name: 'create_campaign', sideEffect: 'internal-write', writeTarget: 'board', label: 'Create Campaign', description: 'Create a campaign with an objective, channels, dates, and optionally an audience and the sequence it sends; recipe win_back sets up the win-back campaign and its draft emails (nothing sends)' },
      { name: 'update_campaign', sideEffect: 'internal-write', writeTarget: 'board', label: 'Update Campaign', description: 'Edit a campaign\'s name, objective, status, channels, dates, owner, tags, audience, sequence or rolling — only the fields you pass are touched' },
      // external-write: on the person's yes it enrolls the audience and arms sending. The call itself only raises their card (UNREVIEWED in action-review.ts).
      { name: 'launch_campaign', sideEffect: 'external-write', label: 'Launch Campaign', description: 'Ask the person to launch a campaign: one card with every email and every recipient its audience reaches today (opt-outs left out); it enrolls and sends only on their yes' },
    ],
  },
  {
    id: 'library',
    label: 'Skills & Agents',
    description: 'Author and edit the workspace\'s reusable chat skills, read its agents (personas), and manage the person\'s connections (integrations and connected apps)',
    icon: '📚',
    tools: [
      // The person's connections (flows-connectors F2). Here, in the core group, so no edition or
      // persona loses them and no persona-grant migration is needed. Attended only (ATTENDED_ONLY_TOOL_NAMES):
      // the person's own accounts and apps, never a token.
      { name: 'list_connections', sideEffect: 'read', label: 'List Connections', description: "List the person's integrations and connected apps: status, what each can do, each app tool's access, and which loops use it" },
      // external-write: it saves nothing (the person's tap does, on the provider's page), but for a server from a URL
      // it calls that server, at an address the model passes, so it is never counted as a read. Attended only.
      { name: 'connect', sideEffect: 'external-write', label: 'Connect', description: "Put a Connect card in the chat for an integration, a catalog app or any MCP server by URL; the person signs in on the provider's own page" },
      // delete: removes the account or app row (and its tokens), and switches off the loops that need it,
      // only from the person's verified card. Attended only.
      { name: 'disconnect', sideEffect: 'delete', label: 'Disconnect', description: 'Disconnect an integration or app once the person accepts the card it raises, which names the loops that need it (they are switched off)' },
      // automation-write: changes which outside tools every agent can reach and which ask first. Tightening applies at once;
      // loosening only from the person's verified card. Attended only.
      { name: 'set_tool_access', sideEffect: 'automation-write', label: 'Set Tool Access', description: "Set a connected app tool's access (off, ask, read_only; one tool or all). Tightening applies at once; loosening waits for the person's card" },
      // How a call held for the person's approval ended, by its approval_id (GEN-1172): the caller's own rows only.
      { name: 'get_tool_approval_result', sideEffect: 'read', label: 'Approved Call Result', description: "Read how a call held for the person's approval ended, by its approval_id: still waiting, ran (with what it returned) or failed, declined, or expired. Use it once they approve a card, instead of asking them to approve it again" },
      // Guest access: one guest's conversation with the agent the person made for them, and the calls it held (PROD 11-02).
      // A read of the person's own guests: in the app, by text, and for a home turn answering a guest's ask alike.
      { name: 'read_guest_conversation', sideEffect: 'read', label: 'Read a Guest Conversation', description: "Read one of the person's guests' conversation with the agent the person made for them: what they asked for, what their agent said and did, and how each call it held for the person's approval ended" },
      { name: 'list_skills', sideEffect: 'read', label: 'List Skills', description: 'List the workspace\'s skills plus the built-in system skills (catalog only, no prompts)' },
      { name: 'get_skill', sideEffect: 'read', label: 'Get Skill', description: 'Read one skill in full, including its system_prompt and agent_config' },
      { name: 'list_agents', sideEffect: 'read', label: 'List Agents', description: "List the workspace's agents (personas: what its AI teammates, chat agents and live-meeting agents are built on) plus the built-in ones (catalog only, no prompts). Change one in Customize (About on its agent's page) or in the Agents & skills card" },
      { name: 'get_agent', sideEffect: 'read', label: 'Get Agent', description: 'Read one agent (persona) in full, including its system_prompt, agent_config (its tools) and model' },
      // automation-write: writes the instructions the main agent later loads and follows; visibility public (Discover) is owner/admin only.
      // Attended only (ATTENDED_ONLY_TOOL_NAMES): no unattended run saves injected text as a skill.
      { name: 'create_skill', sideEffect: 'automation-write', label: 'Create Skill', description: 'Save a new reusable skill the user can re-invoke as a slash command' },
      // automation-write: rewrites the prompt act-mode flows execute. Attended only, as create_skill.
      { name: 'update_skill', sideEffect: 'automation-write', label: 'Update Skill', description: 'Edit an existing custom skill (system skills are read-only)' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): a line of an area's memory (one-agent plan Part 3, migration 317), what the person said.
      // An artifact write: the note is reviewed on its own surface (What Native Intelligence has learned) and undone from the chat's chip. Runs nothing.
      { name: 'remember', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Remember', description: "Save a preference the person states or a correction they make: how they work to their profile (scope profile, every workspace, with a quote of their own words; unverified it waits as a suggestion), or what they work on to one area's memory in this workspace (personal by default; a workspace line from a non-admin waits for an admin)" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): the person's Now file, the main agent's sketchpad (docs/plans/now-file.md).
      // An artifact write: the person's own private document, with its history and Restore. Runs nothing.
      { name: 'update_now', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Now', description: "Update the person's Now file, your own running notes on what is going on for them right now: add, replace, remove or move lines under its six headings (Focus, In flight, Waiting on you, Waiting on others, Coming up, Keep in mind), or rewrite it for a tidy" },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): ends the person's getting started (docs/plans/getting-started-skill.md).
      // An artifact write: their own onboarding progress. Runs nothing.
      { name: 'finish_getting_started', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Finish Getting Started', description: "End the person's getting started once its steps are done or they don't want the walk-through: the getting-started section stops" },
      // Setup by text (roadmap track A, src/lib/onboarding/text-setup.ts). Not attended only: they run on the person's
      // own text turn (person_remote); each refuses an unattended turn itself (src/lib/ai/tools/text-setup.ts).
      // A one_time_link row: the link opens the provider's own sign-in, from the person's phone, once.
      { name: 'connect_link', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Connect Link', description: "Make a single-use link (15 minutes) that connects the person's Google, Microsoft or GitHub account from their phone, to put in a text" },
      // The owner's confirmed answers as workspace lines of the knowledge memory; renames the workspace; ends setup by text.
      { name: 'save_business_profile', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Save Business Profile', description: "Save what the owner confirmed about their business (name, services, area, pickup days, prices) to the business memory and end setup by text" },
      // The Dreamer (docs/plans/dreamer.md, migration 720): the main agent's background researcher and its private
      // notes. The three reads are the main agent's and the Dreamer's (PARENT_NOTES_TOOL_NAMES); the other four are the
      // Dreamer's alone (DREAMER_ONLY_TOOL_NAMES). Every other ceiling leaves all seven out.
      { name: 'list_agent_notes', sideEffect: 'read', label: 'List Agent Notes', description: "List the background researcher's notes for the person (/agent_notes/), and the read-only /user_notes/profile.md and /action_items.md, in path order, a page at a time" },
      { name: 'search_agent_notes', sideEffect: 'read', label: 'Search Agent Notes', description: "Search the background researcher's notes (and the read-only profile and action items) for a word or phrase: paths and a short excerpt" },
      { name: 'read_agent_notes', sideEffect: 'read', label: 'Read Agent Notes', description: "Read up to 10 of the background researcher's notes by path, each whole, with when it was last written" },
      // Dreamer only: the home thread as text, for the run's own research.
      { name: 'read_parent_thread', sideEffect: 'read', label: 'Read Parent Thread', description: "Read the recent messages of the person's conversation with their main assistant, as quoted text" },
      // Dreamer only: an internal write on its own notes (agent_note rows), never anything the person sees.
      { name: 'write_agent_notes', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Write Agent Notes', description: 'Write one note file under /agent_notes/, replacing the whole file' },
      // Dreamer only: hard-deletes exact note files (agent_note rows), so a delete like every delete_* tool.
      { name: 'delete_agent_notes', sideEffect: 'delete', label: 'Delete Agent Notes', description: 'Delete exact note files under /agent_notes/, never a folder' },
      // Dreamer only: stores the run's one report (dreamer_report) and starts a background update for the main agent.
      { name: 'notify_parent', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Notify Parent', description: "Report this run's findings to the person's main assistant, once per run" },
    ],
  },
  {
    id: 'evals',
    label: 'Evals',
    description: 'Suites of synthetic mock meetings that grade an agent or skill against a prompt version',
    icon: '🧪',
    tools: [
      { name: 'create_eval_suite', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Suite', description: 'Create an eval suite targeting one agent or skill' },
      { name: 'create_eval_case', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Case', description: 'Write one synthetic meeting (script + participants) and the outcomes it should produce' },
      { name: 'list_evals', sideEffect: 'read', label: 'List Evals', description: 'List eval suites with case counts, last outcome, and the estimated cost per run mode' },
      // automation-write: replays every case x trial through the live agent, billed
      { name: 'start_eval_run', sideEffect: 'automation-write', label: 'Start Run', description: 'Queue a run of a suite in batch or live mode; adopts an in-flight run rather than starting a second' },
      { name: 'get_eval_run', sideEffect: 'read', label: 'Get Run', description: 'Read a run: outcome, per-dimension scores, failing checks with rationale, and one trial\'s trace on request' },
      { name: 'update_eval_case', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Case', description: 'Refine a case\'s script or expected outcomes; re-freezes the chunk boundaries' },
    ],
  },
  {
    id: 'prospecting',
    label: 'Prospecting',
    description:
      "Build prospect lists: research the workspace's own company, find and score companies that match an ICP, find the people at them, save them to the list and publish it into the CRM. Searches, research, publish and dismiss need the person's yes first: call with confirmed_with_user: true only after they said yes to that call. Without it the tool refuses and nothing runs.",
    icon: '🔭',
    tools: [
      { name: 'research_my_company', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Research My Company', description: "Establish and research the workspace's OWN company, the source every ICP is seeded from. With no arguments it runs nothing when the company is already researched; researching it needs confirmed_with_user: true" },
      { name: 'list_prospect_lists', sideEffect: 'read', label: 'List Prospect Lists', description: 'Every prospect list in the workspace with its per-stage tally — the front door to prospecting, and where every other prospect tool gets its list_id' },
      { name: 'create_prospect_list', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Prospect List', description: 'Create a prospect list with a purpose, an ICP, and its run defaults; runs no search' },
      { name: 'update_prospect_list', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Prospect List', description: "Edit a list's name, ICP, exclusions, or run defaults; archive it; runs no search" },
      { name: 'list_prospect_entries', sideEffect: 'read', label: 'List Prospect Entries', description: 'Read a list\'s companies and people with fit score, rationale, stage, and whether the full profile landed' },
      { name: 'run_prospect_discovery', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Run Discovery', description: 'Runs a search (confirmed_with_user: true): find companies across several angles, deduped against the CRM and every other list, then profile and score each one' },
      { name: 'research_prospect_companies', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Research Accounts', description: 'Runs a search per company (confirmed_with_user: true): profile and score the companies the user picked' },
      { name: 'find_prospect_people', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Find People', description: "Runs a search per company (confirmed_with_user: true): find the people to contact, anchored on each company's own domain" },
      { name: 'find_prospects', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Find Prospects', description: 'Runs two searches per company on one yes (confirmed_with_user: true): profile and score, then find people; already-profiled companies skip the first' },
      { name: 'wait_for_prospecting_run', sideEffect: 'read', label: 'Wait For Run', description: 'Poll a run with backoff until it finishes (or ~4 minutes elapse); budget_exhausted is an outcome, not a failure' },
      { name: 'get_prospecting_run_candidates', sideEffect: 'read', label: 'Run Candidates', description: 'The run\'s candidate ledger grouped by why each one was kept or suppressed — answers "why only six?"' },
      { name: 'cancel_prospecting_run', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Cancel Run', description: 'Stop a live run, keeping every partial result' },
      { name: 'save_prospect_entries', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Save To List', description: 'Keep entries on their prospect list (curation) — writes nothing to the CRM' },
      // external-write: the publish rule; code: bulk CRM promotion in this workspace
      { name: 'publish_prospect_list', sideEffect: 'external-write', label: 'Publish List', description: 'Publish a prospect list into the CRM as a group of real companies/contacts (confirmed_with_user: true) — the only thing that writes to the CRM' },
      { name: 'dismiss_prospect_entries', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Dismiss Entries', description: 'Dismiss (or restore) entries at the user\'s request (confirmed_with_user: true); competitor / already_customer suppress workspace-wide' },
    ],
  },
  {
    id: 'browser',
    label: 'Browser',
    description:
      "Control your own browser (the agent's browser in the cloud) with run_browser_task: give Jev the complete goal, including every exact user constraint. Jev handles clicks, field values, typing and scrolling, and every result returns what it read. Keep one task outstanding per tab and await its result before further browser calls. Use returned readings before reading more page text. Site permissions and sensitive-action approvals still apply.",
    icon: '🌐',
    tools: [
      { name: 'read_browser_page', sideEffect: 'read', label: 'Read Page', description: 'Inspect the current page for context or completion checks; run_browser_task observes intermediate pages itself' },
      { name: 'get_browser_text', sideEffect: 'read', label: 'Get Page Text', description: 'Read missing final facts after the task settles; use returned task evidence first and start with max_chars:3000' },
      { name: 'screenshot_browser', sideEffect: 'read', label: 'Screenshot', description: 'JPEG screenshot of the current tab for a visual check' },
      { name: 'open_browser', sideEffect: 'external-write', label: 'Open Browser', description: 'Show the user your browser (its live view)' },
      { name: 'close_browser', sideEffect: 'external-write', label: 'Close Browser', description: 'Put the live view of your browser away' },
      { name: 'wait_for_browser_command', sideEffect: 'read', label: 'Wait For Browser', description: 'Wait for a pending browser command (returned {pending, run_id}) to finish and get its result' },
      { name: 'run_browser_task', sideEffect: 'external-write', label: 'Run Browser Task', description: RUN_BROWSER_TASK_DESCRIPTION },
    ],
  },
  {
    // Content C0 (docs/plans/content-skill-set.md): the craft checks on a post.
    // Last, after browser: migration 387 grants it to every inherit-all persona.
    // Both only read: nothing here posts (decision 2: the person posts from the
    // link, on the platform's own page). review_post spends a reviewer call,
    // a read like web research.
    id: 'content',
    label: 'Content',
    description: 'Posts for X, LinkedIn, Threads and Bluesky: the craft checks on a draft, and posting through the person\'s Typefully only on their approval card.',
    icon: '✍️',
    tools: [
      { name: 'lint_post', sideEffect: 'read', label: 'Check Post', description: 'Check a drafted post against the writing rules, the platform\'s limits and the public-safe screen, with no model call; returns the post link once it passes' },
      // Attended chat only (ATTENDED_ONLY_TOOL_NAMES): the writer's model rides the chat's envelope.
      { name: 'review_post', sideEffect: 'read', label: 'Review Post', description: 'A fresh-eyes review of a finished post by a model from another vendor: ready or revise, with quoted issues' },
      // C2a (P9): the narrow tools in front of the person's Typefully. Attended
      // chat only, and never run in a turn: the outward gate makes every call
      // the person's approval card (decision 2), and the tools run only as
      // that approved call (src/lib/ai/tools/content.ts).
      { name: 'publish_post', sideEffect: 'external-write', label: 'Post via Typefully', description: 'Post on their own account now through their Typefully, once, after they accept the approval card' },
      { name: 'schedule_post', sideEffect: 'external-write', label: 'Queue in Typefully', description: 'Put a post in their Typefully queue (next free slot), once, after they accept the approval card' },
    ],
  },
  {
    // Studio (migration 620, src/lib/ai/tools/studio.ts): making videos and
    // ads. A Studio project groups videos; each video is one edit, written
    // through the same checked path as the editor (a digest guard, one
    // undoable step, a version kept before each pass). Last, after content:
    // migration 623 grants it to every inherit-all persona.
    // Every write lands on the workspace's own Studio rows (and its private
    // storage bucket): an artifact, reviewed in the Studio itself. Rendering
    // stills and exporting queue a studio_job row that the Studio worker (the
    // app's own container) does; nothing leaves the workspace, so they are
    // internal artifact writes too, never external ones.
    id: 'studio',
    label: 'Studio',
    description: 'Videos and ads: Studio projects, their videos, scripts, storyboards and cast, editing a video\'s timeline, seeing its frames and exporting it; ads from a brand kit, narration, generated shots, sound, measured checks, cut-outs and the director pass.',
    icon: '🎬',
    tools: [
      { name: 'list_studio_projects', sideEffect: 'read', label: 'List Studio Projects', description: 'The Studio projects, each with its videos (title, status, length, size), and the videos in none' },
      { name: 'get_studio_video', sideEffect: 'read', label: 'Get Video', description: "One video's edit, summarized (its clips, layers, beats, transcript), with its digest and a link to open it" },
      { name: 'get_studio_catalog', sideEffect: 'read', label: 'Studio Catalog', description: 'Every editing command edit_studio_video takes, with its arguments, and the animations, transitions and looks' },
      { name: 'get_studio_storyboard', sideEffect: 'read', label: 'Get Storyboard', description: "A video's storyboard: its beats with their word budgets, the cast, the inputs" },
      { name: 'get_studio_script', sideEffect: 'read', label: 'Get Script', description: "A video's script: what gets said, beat by beat" },
      { name: 'write_studio_script', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Write Script', description: "Write a video's script: blocks separated by a blank line, each optionally starting [5s] Label:" },
      { name: 'list_studio_assets', sideEffect: 'read', label: 'List Media', description: "The workspace's Studio media library: recordings, uploads and generated media" },
      { name: 'create_studio_project', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Studio Project', description: 'Make a Studio project, the group for videos made with the same cast and brand' },
      { name: 'update_studio_project', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Studio Project', description: "Change a Studio project's title, client, notes or brand" },
      { name: 'create_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Create Video', description: 'Make a blank-canvas video (1920x1080, 60 fps, 15 s unless given), in a Studio project or none' },
      { name: 'update_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Update Video', description: "Change a video's title, status (draft, review, approved) or Studio project" },
      { name: 'duplicate_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Duplicate Video', description: 'Copy a video as a new one' },
      { name: 'edit_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Edit Video', description: "Apply editing commands to a video in order, as one undoable step, all or nothing" },
      { name: 'make_studio_format', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Make Format', description: 'Make a separate video reframed for a platform (Shorts, Reels, TikTok, square…)' },
      { name: 'list_studio_versions', sideEffect: 'read', label: 'List Versions', description: "A video's kept versions, newest first" },
      { name: 'restore_studio_version', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Restore Version', description: 'Put a kept version of a video back (the current one is kept first)' },
      { name: 'check_studio_video', sideEffect: 'read', label: 'Check Video', description: "A video's readiness checklist: what passes and what to fix before a hand-off" },
      // internal-write: queues a stills job (a studio_job row) the Studio worker renders into the workspace's own storage, then shows the frames.
      { name: 'render_studio_stills', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'See Frames', description: 'Render frames of a video at the times given and look at them' },
      // internal-write: queues an export job; the file lands in the workspace's own storage, behind a signed link for the person.
      { name: 'export_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Export Video', description: 'Render a video to an MP4 file; returns the job to wait for' },
      { name: 'get_studio_job', sideEffect: 'read', label: 'Get Studio Job', description: 'How a Studio job (an export, stills) is doing, and a finished export\'s download link' },
      { name: 'wait_for_studio_job', sideEffect: 'read', label: 'Wait For Studio Job', description: 'Wait for a Studio job to finish (up to about a minute and a half), then its result' },
      // delete: to the trash (archived_at), the class every removal from the person's lists takes here; the row stays restorable.
      { name: 'archive_studio_video', sideEffect: 'delete', label: 'Archive Video', description: 'Move a video to the trash' },
      // Ads from a Studio project's brand kit (src/lib/ai/tools/studio-ads.ts). The kit is a studio_record row; the ads
      // are studio_job rows the Studio worker renders into the workspace's own storage and library: artifacts, never external.
      { name: 'get_studio_brand_kit', sideEffect: 'read', label: 'Get Brand Kit', description: "A Studio project's brand kit (palette, roles, logos, fonts, rules, motion rules, sounds) and what it still needs" },
      { name: 'set_studio_brand_kit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Brand Kit', description: "Save a Studio project's brand kit, or paste a brand folder's brand.json, fonts.json, rules.json, sound.json" },
      { name: 'make_studio_static_ads', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Make Static Ads', description: 'Render a batch of static ads from playbook templates in square, portrait, story and landscape, with a brand check' },
      { name: 'make_studio_motion_ad', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Make Motion Ad', description: 'Render a 9:16 motion ad (and a 4:5 crop) from a brief, with a brand check; it also opens as an editable video' },
      { name: 'make_studio_reel', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Make Reel', description: "Render a 9:16 reel from the brand's own footage with type beats and an end card" },
      { name: 'list_studio_ads', sideEffect: 'read', label: 'List Studio Ads', description: "A Studio project's static ad batches (images by size, brand-check findings) and motion ads" },
      // Studio paid media (src/lib/ai/tools/studio-media.ts): narration (ElevenLabs) and generated shots (Higgsfield)
      // on the provider accounts the Studio worker holds (only for the workspaces STUDIO_PROVIDER_WORKSPACES lists);
      // the cost ledger is the workspace's own rows.
      { name: 'get_studio_voice', sideEffect: 'read', label: 'Get Narration Voice', description: "The workspace's narration voice, or none yet, and whether narration can be made now" },
      { name: 'list_studio_voices', sideEffect: 'read', label: 'List Voices', description: "The voices of the workspace's ElevenLabs account, to choose a narration voice from" },
      { name: 'set_studio_voice', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Narration Voice', description: "Choose the workspace's narration voice, its model, settings and word substitutions" },
      { name: 'quote_studio_narration', sideEffect: 'read', label: 'Price Narration', description: 'How many characters (ElevenLabs credits) a narration takes, and whether it is cached (free)' },
      // external-write: an uncached narration spends the person's own ElevenLabs credits; the outward gate holds it for
      // their card (src/lib/studio/agent/spend-card.ts) and the tool spends only as that card's replay.
      { name: 'generate_studio_narration', sideEffect: 'external-write', label: 'Generate Narration', description: "Make narration in the workspace's voice (a library audio asset with its words); uncached text uses ElevenLabs credits, only after the person accepts the card" },
      { name: 'quote_studio_shot', sideEffect: 'read', label: 'Price a Shot', description: "The price of a storyboard beat's generated still or clip (cheapest draft, or the final), with the balance and plan" },
      // external-write: spends the person's own Higgsfield credits; always their card (the input's model and credits are the price shown).
      { name: 'generate_studio_shot', sideEffect: 'external-write', label: 'Generate a Shot', description: "Generate a beat's still or clip on the person's Higgsfield account at the quoted price and place it, only after they accept the card" },
      { name: 'get_studio_costs', sideEffect: 'read', label: 'Video Costs', description: 'What a video has cost through the Studio, by provider and model, with its latest charges' },
      // More of the voice provider (src/lib/ai/tools/studio-audio.ts), on the same account and the same per-workspace
      // gate: a voice search (free), and three spends (external-write: the outward gate holds each for the person's
      // card unless cached, src/lib/studio/agent/spend-card.ts paidAudioCard; the tool spends only as that replay).
      { name: 'search_studio_voices', sideEffect: 'read', label: 'Search Voices', description: "Search the voice provider's shared voice library and the account's voices, with preview links" },
      { name: 'quote_studio_revoice', sideEffect: 'read', label: 'Price a Re-voice', description: 'How many seconds of audio (and about how many credits) re-voicing a stretch of speech takes, and whether it is cached' },
      { name: 'generate_studio_revoice', sideEffect: 'external-write', label: 'Re-voice Speech', description: "Re-speak a library recording's speech in another voice with its timing kept, on the person's ElevenLabs account, only after they accept the card" },
      { name: 'quote_studio_sound_effect', sideEffect: 'read', label: 'Price Sound Effects', description: 'How many seconds of audio (and about how many credits) designed sound effects take, the terms, and whether cached' },
      { name: 'generate_studio_sound_effect', sideEffect: 'external-write', label: 'Generate Sound Effects', description: "Make designed sound effects from a description as library candidates, on the person's ElevenLabs account, only after they accept the card" },
      { name: 'quote_studio_music', sideEffect: 'read', label: 'Price a Music Bed', description: 'How many seconds of audio (and about how many credits) a music bed takes, the licence terms, and whether cached' },
      { name: 'generate_studio_music', sideEffect: 'external-write', label: 'Generate a Music Bed', description: "Make a music bed from a description as library candidates, on the person's ElevenLabs account, only after they accept the card" },
      // The measured checks (src/lib/ai/tools/studio-checks.ts). internal-write: each queues a studio_job the Studio
      // worker renders and measures into the workspace's own storage (pictures, reports); none edits the video.
      { name: 'check_studio_motion', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Motion Check', description: "Measure how a video moves (moves, eases, holds, empty frames, handoffs) against reference films, with what to fix first" },
      { name: 'review_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Review Video', description: 'Review a whole video scene by scene (on-screen text, speech, motion, sound) and flag where a viewer gets lost' },
      { name: 'look_at_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Visual Check', description: "Measure a video's text on the rendered frames: contrast against what is behind it, size, running off the frame" },
      // The reference blueprint (src/lib/ai/tools/studio-blueprint.ts). internal-write: get_studio_blueprint queues a
      // review of a library video (and its transcript) on the Studio worker the first time, and keeps the blueprint in
      // the workspace's own rows. Its `get_` name is read-shaped, so report mode may call it: it measures the
      // workspace's own media and edits nothing. storyboard_from_studio_blueprint writes the video's storyboard.
      { name: 'get_studio_blueprint', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Reference Blueprint', description: "A reference video's beats, pace and cut rhythm, measured once and kept (it borrows rhythm, never words)" },
      { name: 'storyboard_from_studio_blueprint', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Storyboard From Reference', description: "Lay a video's storyboard out in a reference's rhythm at the person's length, with their own lines" },
      // Code scenes (src/lib/ai/tools/studio-scenes.ts): graphics the agent writes as React code. internal-write: a
      // scene's source and compiled module are files of the workspace's own storage with a studio_record; placing one
      // writes the video through the editing commands (one undoable step). Its code never runs on the server or in the
      // person's page, only in the layer's locked frame (no network, no origin).
      { name: 'write_studio_scene', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Write Scene', description: 'Write a code scene (an animated graphic as React code), compiled and kept; a compile error comes back with its line' },
      { name: 'get_studio_scene', sideEffect: 'read', label: 'Get Scene', description: "A code scene's source and default props" },
      { name: 'list_studio_scenes', sideEffect: 'read', label: 'List Scenes', description: "The workspace's code scenes" },
      { name: 'add_studio_scene', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Add Scene', description: 'Place a code scene on a video as a layer, or swap it into a code layer, as one undoable step' },
      // Vision (src/lib/ai/tools/studio-vision.ts): macOS Vision in the Studio worker. internal-write: a cut-out is a
      // studio_job the worker stores in the workspace's own library and attaches to the video; the director pass and a
      // format write the video (a version kept before the director pass). Nothing leaves the workspace.
      { name: 'cut_out_studio_subject', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Cut Out Subject', description: "Cut the person (or any subject) out of a video's recordings so layers can sit behind them" },
      { name: 'direct_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Director Pass', description: 'Cut a multi-camera take: false starts and dead air out, the camera the person faces, the screen for clicks; a dry run shows the plan' },
      { name: 'set_studio_delivery_format', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Format', description: "Show and export a video in a platform's shape, the camera crops centred on the face" },
      // Sound design (src/lib/ai/tools/studio-sound.ts): earshot in the Studio worker. internal-write: each queues a
      // studio_job whose sounds (or listening sheet) land in the workspace's own storage and library, and the app
      // applies them to the video as one undoable step: artifacts, never external.
      { name: 'sound_pass_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Sound Pass', description: 'Give a video a sound effect on every entrance, transition and click, levelled against the music (replaces the last pass)' },
      { name: 'add_studio_sounds', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Add Sounds', description: 'Place chosen sound effects (kit roles or bank sounds) at times on a video' },
      { name: 'import_studio_sound', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Import Sound', description: 'Put a library audio file on a video on its onset or peak, or as the music bed' },
      { name: 'list_studio_sounds', sideEffect: 'read', label: 'List Sounds', description: "The sound bank (sounds made in code) and each kit preset's role → sound" },
      { name: 'listen_to_studio_video', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Listen', description: "Hear a video's mix: a listening transcript, a scorecard against launch films, an annotated sheet" },
      // Judging sounds writes nothing but its studio_job (the measurement's answer); a made sound is a library asset in
      // the workspace's own storage, placed on no video.
      { name: 'judge_studio_sound', sideEffect: 'read', label: 'Judge Sound', description: 'Hear library or bank sounds: describe, measure, compare, rank, find, an A/B, realness, as numbers' },
      { name: 'make_studio_sound', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Make Sound', description: 'Make a new sound in code from a description, or turn a library recording into code, as library sounds' },
      // How the recording sits in the frame, the cursor, the webcam bubble (studio.ts): the video, one undoable step.
      { name: 'set_studio_presentation', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Presentation', description: "Set how a video's recording sits in its frame (background, padding, radius, shadow), the cursor and the webcam bubble" },
      // Costs and continuity (studio-media.ts): moving charges between videos is the workspace's own ledger rows; the
      // continuity measure is a studio_job the worker runs on the workspace's own media. Neither spends.
      { name: 'assign_studio_costs', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Assign Costs', description: 'Move Studio charges to the video they were for, or to none' },
      { name: 'check_studio_continuity', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Continuity Check', description: 'Measure brightness, colour and light direction of each generated beat against the recorded beat it cuts to' },
      // The library (src/lib/ai/tools/studio-library.ts). import_studio_file copies a chat upload or a workspace file
      // (never one on a private meeting) into the workspace's own library: internal. import_studio_media_from_link
      // reaches outside: a GET of a public link the person gave, through the SSRF-safe fetcher (nothing of theirs sent),
      // classed external-write like the cloud browser so the risky-call reviewer sees it and unattended runs never do it.
      { name: 'import_studio_file', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Import to Studio', description: 'Put a file attached in the chat, or a workspace file, into the Studio library' },
      { name: 'import_studio_media_from_link', sideEffect: 'external-write', label: 'Import From Link', description: 'Download one image, video or sound from a public link the person gave into the Studio library' },
      // A transcribe job on the Studio worker (the same as the editor's Transcribe), stored in the workspace's own rows.
      { name: 'transcribe_studio_asset', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Transcribe Media', description: 'Transcribe a library video or sound so its words and times can be read' },
      { name: 'get_studio_transcript', sideEffect: 'read', label: 'Get Transcript', description: "A library video's or sound's transcript: its words with times, and its text" },
      { name: 'get_studio_images', sideEffect: 'read', label: 'See Images', description: 'Look at up to six library images on one picture' },
      { name: 'list_studio_fonts', sideEffect: 'read', label: 'List Fonts', description: 'The fonts installed for the Studio, and the free families a search finds' },
      // Installs a free family from the font shelves' fixed hosts (fonts.ts FONT_HOSTS) into the workspace's own storage.
      { name: 'install_studio_font', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Install Font', description: 'Install a free font family for the workspace\'s videos and answer its weights' },
      // Product components (src/lib/ai/tools/studio-product.ts): the person's own product UI, rendered from its code on
      // their Mac. None runs anything: onboard, capture and refresh write a product job (a studio_record of the
      // workspace) and answer the words for start_local_agent, which is what runs the product's code on the Mac
      // (automation-write, typed turns only, its own checks), inside the job's read-only fence; the Mac body's calls
      // back are reviewed like its others. place writes the video (one undoable step). All the workspace's own artifacts.
      { name: 'list_studio_products', sideEffect: 'read', label: 'List Products', description: "The person's products set up for the Studio, one product's components and captures, a product job's outcome, or a video's component layers and which are out of date" },
      { name: 'onboard_studio_product', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Set Up a Product', description: "Prepare the job that sets a product up from a folder shared with the desktop app (its settings, its components); answers the words for start_local_agent" },
      { name: 'capture_studio_component', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Film a Component', description: "Prepare the job that films one of the product's real components from its code (footage or a still, props, size, cursor script), placed on a video when it arrives" },
      { name: 'refresh_studio_components', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Refresh Components', description: "Prepare the job that films a video's component layers again where the product's code changed, then swaps their footage" },
      { name: 'place_studio_component', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Place Component', description: 'Put a product capture on a video as a layer that remembers which component and code it shows' },
    ],
  },
  {
    // SEO (src/lib/ai/tools/seo*.ts). Last, after studio: migration 632
    // grants it to every inherit-all persona. Two kinds of tool:
    //   - free: the site audit (our own polite crawl of a public website, so
    //     starting one needs no confirmation and a loop may run it) and
    //     Google's own data (Search Console, Analytics);
    //   - paid search data (keywords, results pages, domains, rankings,
    //     backlinks, AI answers, Google Maps): classed `read` like Exa
    //     research, bought only on a person's own turn (each tool refuses an
    //     unattended one), held to the workspace's monthly ceiling
    //     (src/lib/seo/spend.ts), and reused from storage when fresh.
    // Writes touch only the SEO area's own rows (an artifact: a tracker, a
    // saved keyword, an audit); none acts outside the workspace.
    id: 'seo',
    label: 'SEO',
    description:
      "SEO for a website: site audits, keyword and competitor research, rank tracking, Search Console and Analytics reports, backlinks, AI visibility, and the Google Maps listing. With no site named, the workspace's own. Load the seo-guide skill first.",
    icon: '🔎',
    tools: [
      { name: 'start_site_audit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Start Site Audit', description: 'Crawl a website politely and check every page for SEO problems (broken links, titles, descriptions, headings, canonicals, redirects, thin content); runs in the background for a few minutes' },
      { name: 'list_site_audits', sideEffect: 'read', label: 'List Site Audits', description: "The workspace's SEO site audits, newest first, with their page and finding counts" },
      { name: 'get_site_audit', sideEffect: 'read', label: 'Get Site Audit', description: "One site audit: progress while it runs (wait: true waits for it), then its findings by type with what each means and how to fix it" },
      { name: 'get_site_audit_issues', sideEffect: 'read', label: 'Site Audit Findings', description: 'The findings of a site audit, one per row: the page and what the check measured; filter by type or severity' },
      { name: 'get_site_audit_pages', sideEffect: 'read', label: 'Site Audit Pages', description: 'The pages a site audit crawled: status, title, description, headings, word count, links, depth, indexable, in sitemap' },
      { name: 'cancel_site_audit', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Cancel Site Audit', description: 'Stop a running site audit, keeping what it already read' },
      { name: 'list_search_console_sites', sideEffect: 'read', label: 'List Search Console sites', description: 'The Search Console sites the person\'s own connection can see, and the one the workspace reads' },
      { name: 'set_search_console_site', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Choose Search Console site', description: 'Choose which Search Console site the workspace\'s SEO area reads, through the person\'s own connection' },
      { name: 'get_search_console_performance', sideEffect: 'read', label: 'Search Console performance', description: 'Clicks, impressions, CTR and position by query, page, country, device or date for the workspace\'s site' },
      { name: 'get_search_opportunities', sideEffect: 'read', label: 'Search opportunities', description: 'Striking-distance and low-CTR queries, and pages scored with Google Analytics' },
      { name: 'get_url_inspection', sideEffect: 'read', label: 'Inspect URLs', description: 'Whether Google indexed up to 10 pages of the workspace\'s site, and why not' },
      { name: 'list_google_analytics_properties', sideEffect: 'read', label: 'List Google Analytics properties', description: 'The GA4 properties the person\'s own connection can see, and the one the workspace reads' },
      { name: 'set_google_analytics_property', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Choose Google Analytics property', description: 'Choose which GA4 property the workspace\'s SEO area reads, through the person\'s own connection' },
      { name: 'get_google_analytics_organic_overview', sideEffect: 'read', label: 'Organic search overview', description: 'Organic sessions, users, engagement, key events and revenue against the period before, with a trend' },
      { name: 'get_google_analytics_organic_landing_pages', sideEffect: 'read', label: 'Organic landing pages', description: 'Landing pages of organic search visitors with sessions, engagement, key events and revenue' },
      { name: 'get_google_analytics_page_performance', sideEffect: 'read', label: 'Page performance', description: 'Page views, users, engagement time and key events per page' },
      { name: 'get_google_analytics_key_events', sideEffect: 'read', label: 'Key events', description: 'Key events (conversions) by event or by event and landing page' },
      { name: 'get_google_analytics_traffic_acquisition', sideEffect: 'read', label: 'Traffic acquisition', description: 'Traffic by channel group, source / medium or campaign' },
      { name: 'get_google_analytics_ecommerce_performance', sideEffect: 'read', label: 'Ecommerce performance', description: 'Item views, carts, purchases and revenue by item or landing page' },
      { name: 'get_google_analytics_site_search', sideEffect: 'read', label: 'Site search', description: 'What visitors search for on the site itself' },
      { name: 'get_google_analytics_audience_breakdown', sideEffect: 'read', label: 'Audience breakdown', description: 'Visitors by device, country, or new versus returning' },
      { name: 'get_google_analytics_measurement_health', sideEffect: 'read', label: 'Analytics measurement health', description: 'How Google Analytics is set up: streams, enhanced measurement, key events, custom definitions' },
      { name: 'find_keywords', sideEffect: 'read', label: 'Find Keywords', description: 'Keyword ideas around 1-5 seeds with volume, difficulty, CPC, competition and intent; filter and sort; stored a day' },
      { name: 'get_keyword_metrics', sideEffect: 'read', label: 'Keyword Metrics', description: 'Volume, difficulty, intent, CPC, competition and 3-month trend for up to 700 known keywords; refreshes matching saved keywords' },
      { name: 'list_saved_keywords', sideEffect: 'read', label: 'Saved Keywords', description: 'The workspace\'s saved keywords with last known metrics, tags and ids; filter by text or tags' },
      { name: 'add_saved_keywords', sideEffect: 'internal-write', writeTarget: 'artifact', label: 'Save Keywords', description: 'Save keywords in one market with their metrics and tags; re-saving keeps one row and adds tags' },
      { name: 'remove_saved_keywords', sideEffect: 'delete', label: 'Remove Saved Keywords', description: 'Permanently delete saved keywords by id' },
      { name: 'get_serp_results', sideEffect: 'read', label: 'Search Results', description: 'Live Google results for 1-10 keywords, each read 3 times and merged (best position, seen in); stored 12 hours' },
      { name: 'get_domain_overview', sideEffect: 'read', label: 'Domain Overview', description: 'A domain\'s estimated organic traffic, ranked keyword count, top keywords and pages (default: own site); stored 12 hours' },
      { name: 'get_ranked_keywords', sideEffect: 'read', label: 'Ranked Keywords', description: 'Keywords a domain, folder or page ranks for, with position, volume, traffic and URL; filters and paging (default: own site)' },
      { name: 'find_serp_competitors', sideEffect: 'read', label: 'Search Competitors', description: 'Domains competing in Google for 1-100 keywords: keyword count, average position, visibility, traffic; own site marked' },
      { name: 'get_seo_spend', sideEffect: 'read', label: 'Search Data Spend', description: 'This month\'s search data spend, ceiling, reset date and whether lookups are available' },
      { name: 'list_rank_trackers', sideEffect: 'read', label: "List rank trackers", description: "The workspace's rank trackers: site, market, devices, schedule, keyword count, newest check" },
      { name: 'get_rank_tracker', sideEffect: 'read', label: "Read rank tracker", description: "One rank tracker: summary per device (top 3/10/100, average position, movers) and a page of keywords with latest positions and change" },
      { name: 'get_rank_history', sideEffect: 'read', label: "Read rank history", description: "A keyword's positions over completed checks, or the tracker's totals per check" },
      { name: 'get_rank_tracker_cost_estimate', sideEffect: 'read', label: "Estimate rank check cost", description: "Free maths: the most a check costs and the monthly cost on a schedule, for a saved tracker (before and after a change) or a draft" },
      { name: 'create_rank_tracker', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Create rank tracker", description: "Set up a rank tracker (site, market, devices, depth, schedule, optional keywords). A schedule with keywords needs confirmed_with_user" },
      { name: 'update_rank_tracker', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Update rank tracker", description: "Change devices, depth, schedule or pause. A change that raises the monthly cost needs confirmed_with_user and is refused unattended" },
      { name: 'add_rank_tracking_keywords', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Add rank tracking keywords", description: "Add keywords to a tracker. On a scheduled tracker it needs confirmed_with_user and is refused unattended" },
      { name: 'remove_rank_tracking_keywords', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Remove rank tracking keywords", description: "Stop following keywords; their history stays" },
      { name: 'start_rank_check', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Start rank check", description: "A paid check of every keyword now (background, about 1-2 hours). Above $0.25 estimated it needs confirmed_with_user" },
      { name: 'cancel_rank_check', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Cancel rank check", description: "Stop a queued or running rank check (by check_id or tracker_id)" },
      { name: 'delete_rank_tracker', sideEffect: 'delete', label: "Delete rank tracker", description: "Delete a tracker with its keywords, checks and history; a running check is stopped first" },
      { name: 'find_local_businesses', sideEffect: 'read', label: "Find Local Businesses", description: "Find a business on Google Maps by name in a town (its cid, coordinate, rating), or businesses near a coordinate filtered by category, rating, reviews or unclaimed" },
      { name: 'list_tracked_businesses', sideEffect: 'read', label: "Tracked Businesses", description: "The Google places this workspace follows for local SEO, with their rank grids and latest scans" },
      { name: 'add_tracked_business', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Track Business", description: "Follow a Google place found by a search, for its profile, reviews and Maps rank grids" },
      { name: 'remove_tracked_business', sideEffect: 'delete', label: "Remove Tracked Business", description: "Stop following a Google place, with its rank grids and their scans" },
      { name: 'get_google_business_profile', sideEffect: 'read', label: "Google Business Profile", description: "A Google Business Profile: categories, rating and reviews by star, hours, contact, claimed, photos" },
      { name: 'get_google_business_reviews', sideEffect: 'read', label: "Google Business Reviews", description: "A business's Google reviews, newest first, with stars, text and the owner's replies; unanswered counted" },
      { name: 'get_google_business_updates', sideEffect: 'read', label: "Google Business Posts", description: "The posts (updates, offers, events) on a Google Business Profile, newest first" },
      { name: 'get_google_business_questions', sideEffect: 'read', label: "Google Business Q&A", description: "The questions and answers on a Google Business Profile, with how many are unanswered" },
      { name: 'get_local_map_results', sideEffect: 'read', label: "Google Maps Results", description: "The Google Maps list for one search from one spot (a tracked business, a coordinate or a town), with positions" },
      { name: 'list_local_rank_grids', sideEffect: 'read', label: "Local Rank Grids", description: "The workspace's local rank grids with their keywords, size and latest scan" },
      { name: 'get_local_rank_grid', sideEffect: 'read', label: "Local Rank Grid", description: "A rank grid's latest scan as a square of Google Maps positions per keyword, top-3 share, average position and who wins" },
      { name: 'get_local_rank_grid_cost_estimate', sideEffect: 'read', label: "Rank Grid Cost Estimate", description: "What one scan of a local rank grid costs (searches and USD), free" },
      { name: 'create_local_rank_grid', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Create Rank Grid", description: "A square of points (3x3, 5x5, 7x7) around a tracked business with up to 5 keywords, to scan its Maps visibility" },
      { name: 'start_local_rank_scan', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Start Rank Scan", description: "Search Google Maps at every grid point for every keyword, in the background; a costly scan needs the person's yes" },
      { name: 'cancel_local_rank_scan', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Cancel Rank Scan", description: "Stop a running local rank scan, keeping the points already read" },
      { name: 'delete_local_rank_grid', sideEffect: 'delete', label: "Delete Rank Grid", description: "Delete a local rank grid with all its scans" },
      { name: 'get_backlinks_overview', sideEffect: 'read', label: "Backlinks overview", description: "Backlink totals, new and lost, dofollow share and a year of history for a domain or page (paid, stored 12h)" },
      { name: 'get_backlinks_profile', sideEffect: 'read', label: "Backlinks profile", description: "One page of a domain's backlinks, referring domains or top pages, filtered and sorted (paid, stored 12h)" },
      { name: 'list_ai_visibility_trackers', sideEffect: 'read', label: "AI visibility trackers", description: "The workspace's AI visibility trackers with their latest check" },
      { name: 'get_ai_visibility_tracker', sideEffect: 'read', label: "AI visibility tracker", description: "One AI visibility tracker: prompts, checks, cost, latest headline" },
      { name: 'get_ai_visibility_results', sideEffect: 'read', label: "AI visibility results", description: "One check's results: brand by engine and prompt, against competitors, gaps" },
      { name: 'get_ai_visibility_trend', sideEffect: 'read', label: "AI visibility trend", description: "Brand mention and citation rates over time, on matched prompt/engine cells" },
      { name: 'get_ai_visibility_sources', sideEffect: 'read', label: "AI cited sources", description: "Which sites AI answers cited in a check, own/competitor/other" },
      { name: 'get_ai_visibility_answer', sideEffect: 'read', label: "AI answer", description: "One stored AI answer in full with its cited pages" },
      { name: 'get_ai_visibility_cost_estimate', sideEffect: 'read', label: "AI visibility cost", description: "What a check and a month of the schedule cost (free maths)" },
      { name: 'create_ai_visibility_tracker', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Create AI visibility tracker", description: "Set up AI visibility tracking for a brand; a schedule needs the person's yes" },
      { name: 'update_ai_visibility_tracker', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Update AI visibility tracker", description: "Change a tracker; a monthly cost rise needs the person's yes" },
      { name: 'add_ai_visibility_prompts', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Add AI prompts", description: "Save prompts the agent wrote or found to a tracker" },
      { name: 'remove_ai_visibility_prompts', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Remove AI prompts", description: "Remove prompts from a tracker; their answers stay" },
      { name: 'start_ai_visibility_check', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Start AI visibility check", description: "A paid check now: every active prompt on every engine; above $0.25 needs the yes" },
      { name: 'cancel_ai_visibility_check', sideEffect: 'internal-write', writeTarget: 'artifact', label: "Stop AI visibility check", description: "Stop a running check; collected answers stay" },
      { name: 'delete_ai_visibility_tracker', sideEffect: 'delete', label: "Delete AI visibility tracker", description: "Delete a tracker with its prompts, checks and answers" },
      { name: 'find_ai_mentions', sideEffect: 'read', label: "Find AI mentions", description: "Prompt explorer: recorded AI questions whose answers mention a domain or brand (paid, stored 24h)" },
    ],
  },
]

export const ALL_CATEGORY_IDS = TOOL_CATEGORIES.map((c) => c.id)

export const ALL_TOOL_NAMES = TOOL_CATEGORIES.flatMap((c) => c.tools.map((t) => t.name))

/**
 * Registry tools only the MAIN CHAT can run. Their schema lives in the registry
 * (so the chat's ceiling, persona categories and search see them) but they
 * have no generic execute: the authenticated chat tool route
 * (/api/internal/chat/tool) supplies their identity and runs them, the way
 * ask_user is native to the chat agent. Every other surface treats them as
 * absent, never advertised: skill runs (computeSkillCeiling, the skill spec
 * rebuild and tool route, inherit-all included), the live agent's ceiling,
 * work runs (WORK_RUN_EXCLUDED_TOOLS, whatever the class), teammate chats
 * (TEAMMATE_CHAT_EXCLUDED_TOOLS: a bot's thread and conversations, and loop
 * runs' chats), the device ask (SURFACE_EXCLUDED_TOOLS), MCP (no execute) and
 * the library's tool picker. A call from anywhere else could only fail
 * TOOL_NO_EXECUTE.
 *
 *   start_helper         hand a job to a background helper, or a custom agent
 *                        (always-on-agent §4; its launch is keyed on eve's
 *                        call, turn and session ids);
 *   stop_helper          stop one of the person's running helpers (the Stop
 *                        button's own cancel path);
 *   send_bot_message     the main agent talks to a bot (bots-v4 Phases A3/A4,
 *                        docs/plans/bots-v4.md "The main agent talks to the
 *                        bots"): one turn in the chat of an item's run, or in
 *                        the bot's own thread, keyed on the same ids, so a
 *                        retried call sends once;
 *   wait_for_bot_reply   waits for a reply send_bot_message handed off;
 *   local_agents, start_local_agent, message_local_agent, read_local_agent,
 *   stop_local_agent     the Native Intelligence agent manages local agents on the person's
 *                        Mac (docs/plans/local-agents.md): only the main chat
 *                        (and, for the reads, a stop and an answer to an open
 *                        question, its home turns: serverTurnMayCall) ever
 *                        talks to the person's Mac. start_local_agent is keyed
 *                        on eve's call, turn and session ids, so a retried call
 *                        starts one once.
 *   start_cloud_coding_run  the cloud counterpart (docs/plans/environments.md
 *                        E2): files an action in a project and starts its
 *                        coding run in the chat's cloud environment; typed
 *                        turns only, keyed on the same ids.
 *   answer_guest         the main agent answers a guest's ask (guest access,
 *                        src/lib/guests/guest-asks.ts): a home turn may (its
 *                        guest_ask update carries the asks, serverTurnMayCall),
 *                        a typed turn's call is the person's outward call.
 *   ask_agent            the main agent asks a linked person's agent (agent
 *                        links, src/lib/agent-links/exchange.ts): a typed turn
 *                        starts an exchange (the person's outward call); a
 *                        home turn's agent_answer update may only follow up
 *                        inside one (serverTurnMayCall).
 *
 * So a bot never calls back into the main agent or another bot: no run, run
 * chat, bot chat, live agent or device ask holds the two relay tools, and the
 * chat tool route refuses them on a teammate or surface token besides.
 */
export const CHAT_NATIVE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'start_helper',
  'stop_helper',
  'send_bot_message',
  'wait_for_bot_reply',
  'local_agents',
  'start_local_agent',
  'message_local_agent',
  'read_local_agent',
  'stop_local_agent',
  'start_cloud_coding_run',
  'answer_guest',
  'ask_agent',
])

/** True for a tool only the main chat can run (CHAT_NATIVE_TOOL_NAMES). */
export function isChatNativeTool(name: string): boolean {
  return CHAT_NATIVE_TOOL_NAMES.has(name)
}

/**
 * The Dreamer's own tools (docs/plans/dreamer.md): the main agent's background
 * researcher, a work run of server kind 'dreamer' (agent_run.server_helper,
 * migration 720). Nothing else holds them, the main chat included:
 *
 *   read_parent_thread   the home thread's recent messages, as quoted text;
 *   write_agent_notes    replace one file of its notes (/agent_notes/);
 *   delete_agent_notes   delete exact files of its notes, never a folder;
 *   notify_parent        its one report per run (dreamer_report), which
 *                        starts a background update in the home thread
 *                        (home turn reason 'dreamer').
 *
 * Three fences, each enough alone:
 *   - the ceilings: every work run's (WORK_RUN_EXCLUDED_TOOLS) but the
 *     Dreamer's (ceilingForWorkRun adds them back for its own turns), every
 *     chat token's (chat-ceiling.ts isToolExcludedForSurface, the main chat
 *     included), a server turn's, a teammate's, a skill run's, the Mac body's
 *     and MCP's;
 *   - the trust authority (caller.ts decideAction): denied to every caller
 *     but the Dreamer's own unattended turns (DecideOptions.dreamerRun, set
 *     only by the work-run tool route from the run's row);
 *   - their execute exists only on a Dreamer run's tools (createTools'
 *     `dreamerRun`, src/lib/ai/tools/dreamer-notes.ts): anywhere else they are
 *     schema twins, like the chat-native tools, so no bridge can run them.
 */
export const DREAMER_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set(['read_parent_thread', 'write_agent_notes', 'delete_agent_notes', 'notify_parent'])

/**
 * The three reads of the Dreamer's notes (and of the read-only profile and
 * action items it is served): the main agent's in the person's own chat and
 * its home turns (so the parent can open what a report links to), and the
 * Dreamer's. The notes are private research about the person, so no other
 * surface holds them: not a teammate's chat, a skill or work run whose output
 * others may see, team chat, a guest, the Mac body or MCP.
 */
export const AGENT_NOTES_READ_TOOL_NAMES: ReadonlySet<string> = new Set(['list_agent_notes', 'search_agent_notes', 'read_agent_notes'])

/** Every tool of the Dreamer's notes: what only the main agent and the Dreamer may hold (see the two sets above). */
export const PARENT_NOTES_TOOL_NAMES: ReadonlySet<string> = new Set([...AGENT_NOTES_READ_TOOL_NAMES, ...DREAMER_ONLY_TOOL_NAMES])

/** True for a tool only the Dreamer holds (DREAMER_ONLY_TOOL_NAMES). */
export function isDreamerOnlyTool(name: string): boolean {
  return DREAMER_ONLY_TOOL_NAMES.has(name)
}

/** True for one of the Dreamer's notes tools, its reads included (PARENT_NOTES_TOOL_NAMES). */
export function isParentNotesTool(name: string): boolean {
  return PARENT_NOTES_TOOL_NAMES.has(name)
}

/**
 * Registry tools only an ATTENDED chat may hold (bots v3 Phase 5, "tell it what
 * to do next", docs/plans/bots-v3.md): the writes that let a bot act on what
 * its run did, at the person's word, in the conversation about it.
 *
 *   settle_card           accept, dismiss or start one of the person's cards
 *                         (the attention-items PATCH, owner-only);
 *   revise_email_draft    rewrite an unsent draft in place (the row and the
 *                         mailbox's draft), never send;
 *   discard_email_draft   discard drafts Native Intelligence wrote (the rows and the
 *                         mailbox's drafts), one or many, with why; never one
 *                         the person wrote, never send (GEN-1165). No bot is
 *                         granted it;
 *   undo_extraction_pass  undo what one extraction pass filed, and only that.
 *
 * And the main agent's reads of the bots' work (bots-v4 Phase A1,
 * docs/plans/bots-v4.md "The main agent talks to the bots"), which no bot is
 * granted (follow-through.ts), so only the main chat and a person's own
 * connector hold them:
 *
 *   list_bot_work         every bot the person can reach, with its state
 *                         and what it does, and what each busy one has
 *                         waiting on them, new and seen, with the bots'
 *                         own counts;
 *   get_bot_item          one of those items in full.
 *
 * And its writes on that work (bots-v4 Phase A2), at the person's word, with
 * the same effects as their click, also granted to no bot:
 *
 *   settle_work_item      Reviewed or Dismiss on a review (the activity
 *                         PATCH's path, owner-only);
 *   send_work_answer      the person's answer to a question a run waits on
 *                         (the respond route's path, the run's starter only).
 *
 * And managing the bots themselves (GEN-1168), under the agent editor's rules
 * (src/lib/bots/manage-bots.ts). An injected email must never get a run to
 * rename, delete or fold away the person's agents:
 *
 *   rename_bot            rename one;
 *   delete_bot            delete one, from the person's card;
 *   merge_bots            fold duplicates into one, from one card.
 *
 * And the main agent's memory (one-agent plan Part 3, "Memory"), granted to
 * no bot either: what the person told it to remember is theirs to say.
 *
 *   remember              save a fact about how the person works to their
 *                         profile (scope 'profile', every workspace; active
 *                         only on a verified quote of their words), or one
 *                         line to an area's note (personal, or a workspace
 *                         line that waits for an admin unless an owner or
 *                         admin said it).
 *
 * And the person's Now file (docs/plans/now-file.md): the main agent's
 * sketchpad, so only the person's own chat writes it (and, from Slice 2, the
 * check-in, through its own narrow exception: serverTurnMayCall's check_in
 * branch and the tool route's one grant, now-context.ts checkInNowGrant). A
 * background turn that read an email, a helper, a text, Slack, a guest, a run
 * and MCP (MCP_ATTENDED_TOOL_NAMES leaves it out) never can. No new gate:
 * being in this set is what keeps it from all of them.
 *
 *   update_now            add, replace, remove or move lines of the note, or
 *                         rewrite it (src/lib/now/now-file.ts).
 *
 * And finish_getting_started (docs/plans/getting-started-skill.md): the person
 * says they don't want the walk-through, or the agent has shown them it
 * working. Only their own turn ends it; MCP_ATTENDED_TOOL_NAMES leaves it out.
 *
 * And read_card (docs/plans/one-agent-and-chat-pages.md): the rows a card on
 * the person's screen shows now. Only the main chat sends its cards with a
 * turn, so nowhere else has a card for it to read.
 *
 * And the loop builders (A1b): what runs on its own is the person's to set up.
 * An injected email or capture must never get a skill run, a work run or the
 * device ask to build, re-aim, switch on or delete a loop. No bot is granted
 * them either.
 *
 *   create_flow           build a loop (on when the person asked for it,
 *                         off until their yes when the agent proposes it; a
 *                         webhook loop only from the person's verified card);
 *   update_flow           change one, or switch it on (with the person's yes;
 *                         a webhook loop only from their verified card,
 *                         someone else's outward loop only from its owner's);
 *   delete_flow           delete one and its run history (from a card);
 *   transfer_flow_owner   hand one to another member (their card);
 *   request_flow_takeover ask a loop's owner for it (the owner's card);
 *   test_flow             dry-run one: its skills run (and bill) as the
 *                         caller, nothing is sent or delivered.
 *
 * And the skill writers: a skill is instructions the main agent later loads
 * and follows (load_skill, the area packs), and a loop can run it on a
 * schedule. Injected text a run reads must never persist itself as one, to be
 * followed later. No bot is granted them; the `create-skill` system skill and
 * the library playbook are the main chat's (a background run that reads the
 * playbook leaves the step to the person: BACKGROUND_PERSON_STEPS_NOTE).
 *
 *   create_skill          save a new skill;
 *   update_skill          rewrite one (its prompt, or publish it).
 *
 * And restore_document_revision (documents phase 1): rolling a document back
 * to an earlier version is the person's call, made while they look at it. An
 * unattended run that could restore could also quietly undo the person's own
 * edits; it edits forward instead (the edit tools), and every edit stays in
 * the history for them to restore. revert_section_edit (canon D2, undoing one
 * edit at section level) is the same call, one section at a time.
 *
 * And delete_document (GEN-1169): deleting a document for good is the
 * person's card, and only their own chat can raise it for them. An unattended
 * run archives instead (archive_document), which they can undo.
 *
 * And the connection tools (flows-connectors F2): the person's own accounts
 * and connected apps are theirs to add, remove and widen, while they look.
 * An injected email must never get a run to list, connect, disconnect or
 * loosen one. Connecting happens on the provider's own page from a card;
 * disconnecting and loosening a tool's access are the person's cards.
 *
 *   list_connections      their integrations and apps, status and access;
 *   connect               a Connect card (their tap signs in on the provider);
 *   disconnect            remove one, from their card;
 *   set_tool_access       an app tool's access: tighten now, loosen by card.
 *
 * And review_post (content C0): the fresh-eyes review of a post the person is
 * looking at. Its reviewer must be another vendor than the writer, and only
 * the chat's envelope says who the writer was; it also spends a model call
 * per draft, which only the person's own conversation should ask for.
 *
 * And publish_post / schedule_post (content C2a): a post goes out through
 * their Typefully only on their own approval card, which only their own
 * chat can raise for them.
 *
 * And the inbox triage (GEN-1166): the person's own mailbox is theirs to
 * sort, while they look. An injected email must never get a run to archive or
 * mute the mail that would expose it, and a bulk change waits for their yes
 * in the chat. unsubscribe_thread also goes out only on their approval card.
 *
 *   update_email_thread   archive, read, star, label, mute (reversible);
 *   unsubscribe_thread    a list's one-click link or unsubscribe email.
 *
 * And set_working_hours (availability): the person's hours decide every time
 * offered for them, and its availability_sharing whether teammates see when
 * they are busy. An injected email must never get a run to clear their week,
 * open their weekend or share their time. Their own MCP connector doesn't
 * offer it either (src/lib/mcp/attended-tools.ts).
 *
 * NEVER in an unattended run: skill runs (computeSkillCeiling, and
 * NON_CHAT_TOOL_NAMES for inherit-all), work runs (WORK_RUN_EXCLUDED_TOOLS),
 * the live agent's ceiling, the device ask (SURFACE_EXCLUDED_TOOLS) and a
 * pinned or provisioned MCP run token. A bot's chat (a teammate chat, a loop
 * run's or a work run's follow-up chat) holds one only when its bot is granted
 * it (src/lib/chat/follow-through.ts: per system key, or per loop it fronts);
 * the main chat and a person's own MCP connector hold them as the person's
 * own tools. Each tool re-checks that the thing it touches is the caller's.
 */
export const ATTENDED_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'settle_card',
  'revise_email_draft',
  'discard_email_draft',
  'undo_extraction_pass',
  'list_bot_work',
  'get_bot_item',
  'settle_work_item',
  'send_work_answer',
  'rename_bot',
  'delete_bot',
  'merge_bots',
  'remember',
  'update_now',
  'finish_getting_started',
  'read_card',
  'create_flow',
  'update_flow',
  'delete_flow',
  'transfer_flow_owner',
  'request_flow_takeover',
  'test_flow',
  'create_skill',
  'update_skill',
  'restore_document_revision',
  'revert_section_edit',
  'delete_document',
  'list_connections',
  'connect',
  'disconnect',
  'set_tool_access',
  'review_post',
  'publish_post',
  'schedule_post',
  'update_email_thread',
  'unsubscribe_thread',
  // Roadmap B: what customers are told, and the website form's secret URL, change only at the person's word.
  'update_business_profile',
  'create_quote_form_link',
  // Availability: the person's working hours decide every time offered for them, so they change only at the person's word.
  'set_working_hours',
  // Availability phase 4a: a booking link opens the person's (or a teammate's) calendar to anyone, so it changes only at the person's word.
  'create_booking_link',
  'update_booking_link',
  'delete_booking_link',
  // Booking insights: whether a guest came is the person's own word, never a run's guess.
  'mark_booking_attendance',
  // Forms phase 1: a form's link lets anyone add rows to a table, so it is made and changed only at the person's word.
  'create_form',
  'update_form',
  // Forms phase 3: each personal link lets its holder add a row, so they are made only at the person's word.
  'create_form_invites',
  // Channel polls (docs/plans/channels-inbox.md): a poll reaches teammates, so it is posted only from the person's card.
  'post_team_chat_poll',
])

/** True for a tool only an attended chat may hold (ATTENDED_ONLY_TOOL_NAMES). */
export function isAttendedOnlyTool(name: string): boolean {
  return ATTENDED_ONLY_TOOL_NAMES.has(name)
}

/**
 * The registry an UNATTENDED runtime may hold: ALL_TOOL_NAMES minus the
 * chat-native tools, the attended-only ones and the Dreamer's notes tools
 * (PARENT_NOTES_TOOL_NAMES). What "inherit-all" means for a skill run.
 */
export const NON_CHAT_TOOL_NAMES: readonly string[] = ALL_TOOL_NAMES.filter(
  (name) => !isChatNativeTool(name) && !isAttendedOnlyTool(name) && !isParentNotesTool(name),
)

/**
 * Expands category IDs to flat list of tool names.
 * Unknown IDs (e.g. raw tool names from older skill configs) are passed through unchanged.
 */
export function getToolNamesForCategories(categoryIds: string[]): string[] {
  const result: string[] = []
  for (const id of categoryIds) {
    const category = TOOL_CATEGORIES.find((c) => c.id === id)
    if (category) {
      result.push(...category.tools.map((t) => t.name))
    } else {
      result.push(id)
    }
  }
  return [...new Set(result)]
}

/** Returns the ToolDefinition for a tool name, or undefined. */
export function getToolDefinition(toolName: string): ToolDefinition | undefined {
  for (const category of TOOL_CATEGORIES) {
    const tool = category.tools.find((t) => t.name === toolName)
    if (tool) return tool
  }
  return undefined
}

/**
 * The registry's side-effect class for a tool, or undefined for a name that is
 * not a registry tool. A Map lookup, so '__proto__' and friends are plain misses.
 */
export function getToolSideEffect(toolName: string): ToolSideEffect | undefined {
  return TOOL_REGISTRY_MAP.get(toolName)?.tool.sideEffect
}

/** The write target of an internal-write registry tool; undefined for every other class and for non-registry names. */
export function getToolWriteTarget(toolName: string): WriteTarget | undefined {
  const tool = TOOL_REGISTRY_MAP.get(toolName)?.tool
  return tool?.sideEffect === 'internal-write' ? tool.writeTarget : undefined
}

/** O(1) lookup: tool name → { tool, category }. Used by tool discovery search. */
export const TOOL_REGISTRY_MAP: Map<string, { tool: ToolDefinition; category: ToolCategory }> = new Map(
  TOOL_CATEGORIES.flatMap((cat) => cat.tools.map((t) => [t.name, { tool: t, category: cat }] as const)),
)

// ──────────────────────────────────────────────────────────────────
// Live meeting agent — hand-rolled READ resolvers
// ──────────────────────────────────────────────────────────────────

/**
 * The live agent's five resolver READS. Registered HERE so every name the live
 * agent can call has exactly one registry entry — the single source its eve spec
 * rebuild and ceiling tests read — instead of a parallel, unregistered set
 * (LIVE-AGENT-DESIGN §4.6).
 *
 * Three are hand-rolled and live-only (search_projects, search_contacts,
 * get_project_details — built by `createLiveAgentTools` beside its staging write
 * tools, src/lib/live-agent/tools.ts). They are deliberately NOT in
 * TOOL_CATEGORIES: those are the per-agent allowlist categories every other
 * runtime (chat, skills, work runs) grants from, and the category set itself is
 * load-bearing (agentInheritsAllTools reads "every category enabled" as
 * inherit-all). The live agent never narrows its staging half by category.
 *
 * The other two ARE registry read tools — `list_workspace_members` and
 * `list_labels` — with ONE definition each, the registry's (createTools).
 * createLiveAgentTools used to keep hand-rolled copies that the registry ones
 * shadowed; those copies are deleted. The live ceiling grants both names on
 * every turn whatever the persona's selection (LIVE_AGENT_PINNED_READ_TOOL_NAMES
 * in src/lib/live-agent/ceiling.ts). tool-registry-sync.test.ts pins both sides.
 */
export const LIVE_AGENT_RESOLVER_TOOL_NAMES = [
  'search_projects',
  'search_contacts',
  'list_workspace_members',
  'list_labels',
  'get_project_details',
] as const

/** The resolvers with no registry counterpart — defined only for the live agent. */
export const LIVE_AGENT_ONLY_RESOLVER_TOOLS: ToolDefinition[] = [
  { name: 'search_projects', sideEffect: 'read', label: 'Search Projects', description: 'Fuzzy-search workspace projects by name (tolerates transcription misspellings)' },
  { name: 'search_contacts', sideEffect: 'read', label: 'Search Contacts', description: 'Search CRM contacts by name or email' },
  { name: 'get_project_details', sideEffect: 'read', label: 'Project Details', description: 'Get a project with its milestones and recent actions' },
]

/**
 * The ONE definition of a live-agent resolver: the registry's own entry when the
 * name is a registry tool (list_workspace_members, list_labels), else its
 * live-only entry. Undefined for any other name.
 */
export function getLiveAgentResolverDefinition(toolName: string): ToolDefinition | undefined {
  if (!(LIVE_AGENT_RESOLVER_TOOL_NAMES as readonly string[]).includes(toolName)) return undefined
  return TOOL_REGISTRY_MAP.get(toolName)?.tool ?? LIVE_AGENT_ONLY_RESOLVER_TOOLS.find((t) => t.name === toolName)
}

// ──────────────────────────────────────────────────────────────────
// Mutation classification (report-mode flow runs)
// ──────────────────────────────────────────────────────────────────

/**
 * A tool is mutating when its name starts with a write verb.
 *
 * `settle_`, `revise_` and `undo_` joined it with bots v3 Phase 5's attended
 * tools (settle_card, revise_email_draft, undo_extraction_pass).
 *
 * `discard_` joined it with discard_email_draft (GEN-1165).
 *
 * `research_` and `cancel_` joined the list with the prospecting family:
 * `research_my_company` / `research_prospect_companies` each fire a paid Exa
 * search and write its result onto a row, and `cancel_prospecting_run` flips a
 * run's status. All three are writes wearing a domain verb. Registry tool
 * names are verb_noun by convention, so the prefix IS the classification —
 * the guard test (__tests__/mutating-tools.test.ts) asserts every real tool
 * is recognizably read- or write-shaped so a future tool can't silently
 * escape report mode.
 */
const MUTATING_TOOL_NAME_RE =
  /^(create|update|delete|complete|confirm|dismiss|accept|reorder|link|unlink|send|publish|schedule|archive|start|supersede|merge|ingest|propose|suggest|draft|generate|sync|set|add|remove|edit|attach|research|cancel|settle|revise|discard|undo|replace|append|insert|restore|revert|rename)_/

/**
 * The writes a report-mode run is DEFINED to be allowed: producing its own
 * output surface (a document + comments) and staging suggestions on it
 * (suggest_changes: nothing on the board changes until a person accepts).
 * Everything else that matches the write-verb pattern is denied in report mode.
 */
export const REPORT_MODE_WRITE_ALLOWLIST = ['create_document', 'add_comment', 'suggest_changes'] as const

/**
 * Tools that mutate despite not matching the verb pattern. Reviewed against
 * the full registry (2026-07-01): every mutator at that time matched the
 * pattern (list_/get_/read_/search-shaped names are all pure reads — including
 * get_action_suggestions, read_email, get_meeting_prep, traverse). It exists so
 * a non-verb-shaped mutator has an explicit home; the guard test fails on any
 * tool it can't classify.
 *
 * `push_action_to_asana` is the first entry: it creates a task in an EXTERNAL
 * system (and a local link row), so a report-mode run must not reach it, but
 * `push_` isn't a Native Intelligence write verb and renaming it would misdescribe what it
 * does. `push_action_to_jira` is its sibling for the same reason — every
 * `push_action_to_*` tool belongs here by construction.
 */
const NON_PREFIX_MUTATING_TOOLS: string[] = [
  // Channel polls (docs/plans/channels-inbox.md): posts a poll into a team chat channel. `post_` is no write verb here.
  'post_team_chat_poll',
  // Deals (roadmap #8): moving a deal's stage and adding a workspace custom
  // field both write. (create_/update_/undo_/set_ deal tools match the prefix.)
  'move_deal',
  'define_custom_field',
  // Snippets (699): creates or changes one. `save_` is no write verb.
  'save_snippet',
  // Tables (phase 5): adds and changes a table's rows. `write_` is no write verb.
  // (create_table, update_table_columns, archive_rows and undo_table_change match.)
  'write_rows',
  // Inbox triage (GEN-1166): calls a mailing list's one-click link or sends an
  // unsubscribe email from the person's mailbox. (update_email_thread matches `update_`.)
  'unsubscribe_thread',
  // (start_helper, which starts paid background work, matches `start_`.)
  // Cancels a running helper; `stop_` is no write verb, but it changes a run.
  'stop_helper',
  // Local agents (docs/plans/local-agents.md): a message starts or steers a
  // turn on the person's Mac, and a stop cancels one. (start_local_agent
  // matches `start_`; local_agents and read_local_agent only read.)
  'message_local_agent',
  'stop_local_agent',
  // Texts a guest the main agent's answer (guest access); `answer_` is no write verb.
  'answer_guest',
  // Sends a linked person's agent a message (agent links); `ask_` is no write verb.
  'ask_agent',
  // Saves a line to an area's memory; `remember` is no write verb, but a write.
  'remember',
  // The Dreamer (docs/plans/dreamer.md): replaces one of its note files, and stores its report and starts a
  // background update. Neither `write_` nor `notify_` is a write verb. (delete_agent_notes matches `delete_`.)
  'write_agent_notes',
  'notify_parent',
  // Ends the person's getting started (writes their onboarding progress); `finish_` is no write verb.
  'finish_getting_started',
  'push_action_to_asana',
  'push_action_to_jira',
  'push_action_to_linear',
  'push_action_to_copilot',
  // Stages sequence enrollments (writes sequence_enrollment rows). `enroll_`
  // isn't a Native Intelligence write verb and renaming would misdescribe the staging
  // semantics, so it lives here.
  'enroll_contacts_in_sequence',
  // Outreach launches (roadmap D1/D2): each raises the person's launch card
  // and, on their yes, arms sending. `launch_` is no Native Intelligence write verb.
  'launch_sequence',
  'launch_campaign',
  // A paid web search that fills the contact's empty columns; `enrich_` is no
  // Native Intelligence write verb, and the name is the person's own word for it.
  'enrich_contact',
  // Prospecting's three money-spending / CRM-writing tools whose names are
  // neither read- nor write-verb-shaped. `find_prospect_people` is the sharp
  // one: it READS like a search and is in fact a paid Exa run that writes
  // person entries onto the list, so it is also excluded from
  // isReadShapedToolName below — the `find_` prefix must not launder it.
  'find_prospect_people',
  // The combined verb, and the sharpest of the lot: `find_` over TWO paid runs
  // back to back. Same treatment as `find_prospect_people` — listed here, and
  // excluded from isReadShapedToolName below so the prefix cannot launder it.
  'find_prospects',
  'run_prospect_discovery',
  'save_prospect_entries',
  'publish_prospect_list',
  // Browser writes: verb-first names whose verbs (navigate/click/type) are none
  // of the write-verb regex's, so they're listed here. They act on the open web
  // (external-write), gated by the person's blocked sites in the agent's browser.
  'run_browser_task',
  'open_browser',
  'close_browser',
  // Writes a live_directive row for the meeting's note-taker (live-agent
  // messaging L2). `tell_` is not a write verb, and the name says what the user
  // asked for, so it lives here.
  'tell_note_taker',
  // Raises a card that changes who a loop runs as (F1). `transfer_` is not a
  // write verb.
  'transfer_flow_owner',
  // Raises the owner's card to hand a loop over (F1). `request_` is not a write verb.
  'request_flow_takeover',
  // Runs a loop's skill steps (a paid run, F1). `test_` is not a write verb.
  'test_flow',
  // Calls a server at a URL the model passes (F2). Neither verb is a Native Intelligence write verb.
  'connect',
  // Removes a connection from the person's card (F2).
  'disconnect',
  // Setup by text (src/lib/onboarding/text-setup.ts): a one_time_link row, and the owner's
  // business profile into the workspace memory. Neither `connect_` nor `save_` is a write verb.
  'connect_link',
  'save_business_profile',
  // Imports a contact file into the CRM (roadmap track G), or a connected Stripe's customers (#10). `import_` is not a write verb.
  'import_contact_file',
  'import_stripe_customers',
  // Prepares (stages) an import of tasks, Linear issues or a Notion export: its journal only, a preview
  // the person runs from the Import page (docs/plans/imports.md). `stage_` is not a write verb.
  'stage_import_from_file',
  'stage_linear_import',
  // A business's website (roadmap track E): connect_website saves the site and its project; the
  // other two open a pull request on its repo. None of `connect_`, `wire_`, `change_` is a write verb.
  'connect_website',
  'wire_website_form',
  'change_website',
  // The website we make for them: `make_` and `change_` are no write verbs.
  'make_my_website',
  'change_my_website',
  'change_website_booking',
  'bring_in_old_website',
  'choose_from_old_website',
  'make_website_from_old',
  'use_own_website_address',
  'stop_renewing_website_address',
  // Books a customer's chosen time on the owner's yes (roadmap F3): a booking, the owner's
  // calendar and the customer's text. `book_` is not a write verb. (send_quote matches `send_`.)
  'book_quote',
  // Moves a customer's booking and texts them (issue #11's follow-up). `move_` is not a write verb.
  // (cancel_booking matches `cancel_`.)
  'move_booking',
  // Time offers (availability phase 3a): an offer holds the person's time and may send; withdrawing lets it go.
  // Neither `offer_` nor `withdraw_` is a write verb. (accept_time_offer and cancel_offered_meeting match.)
  'offer_times',
  'withdraw_time_offer',
  // Polls (phase 5): a guest's answer may book, a poll's time booked at the person's word, a reminder sent.
  // None of `record_`, `book_`, `nudge_` is a write verb.
  'record_time_offer_answer',
  'book_poll_time',
  'nudge_time_offer',
  // Booking insights: a host's mark on a past booking (attended or a no-show). `mark_` is not a write verb.
  'mark_booking_attendance',
  // Studio (migration 620): a script written, a copy or a platform's version of a video made, frames
  // rendered and an export queued (the Studio worker's jobs). None of `write_`, `duplicate_`, `make_`,
  // `render_`, `export_` is a write verb. (edit_studio_video and archive_studio_video match the prefix.)
  'write_studio_script',
  'duplicate_studio_video',
  'make_studio_format',
  'render_studio_stills',
  'export_studio_video',
  // Studio ads: a batch or a motion ad rendered (Studio worker jobs). `make_` is not a write verb.
  'make_studio_static_ads',
  'make_studio_motion_ad',
  'make_studio_reel',
  // Studio's measured checks: each queues a render and its measurements (Studio worker jobs). None of `check_`,
  // `review_`, `look_` is a write verb.
  'check_studio_motion',
  'review_studio_video',
  'look_at_studio_video',
  // Comments the assistant writes on a canvas or a spreadsheet for the person, and threads it resolves:
  // each writes a comment row other people see. Neither `comment_` nor `resolve_` is a write verb.
  'comment_on_canvas',
  'resolve_canvas_comment',
  'comment_on_spreadsheet',
  'resolve_spreadsheet_comment',
  // Comments the assistant writes on a file for the person (711). `comment_` is not a write verb.
  'comment_on_file',
  // Studio's reference blueprint: a video's storyboard laid out in a reference's rhythm. `storyboard_` is not a write verb.
  'storyboard_from_studio_blueprint',
  // Studio code scenes: a scene's source compiled and kept (files and a record). `write_` is not a write verb.
  // (add_studio_scene matches the prefix.)
  'write_studio_scene',
  // Studio vision: a cut-out queued (a Studio worker job attached to the video) and the director pass (cuts the video).
  // Neither `cut_` nor `direct_` is a write verb. (set_studio_delivery_format matches the prefix.)
  'cut_out_studio_subject',
  'direct_studio_video',
  // Studio sound: a sound pass, an import and a listen queued (Studio worker jobs the app applies to the video).
  // None of `sound_`, `import_`, `listen_` is a write verb. (add_studio_sounds matches the prefix.)
  'sound_pass_studio_video',
  'import_studio_sound',
  'listen_to_studio_video',
  // Studio sound making: candidates made in code into the workspace's own library (a Studio worker job). `make_` is not
  // a write verb.
  'make_studio_sound',
  // Studio parity: bringing media in, a transcript, a font, moving charges and the continuity measure. None of
  // `import_`, `transcribe_`, `install_`, `assign_`, `check_` is a write verb. (set_studio_presentation matches the prefix.)
  'import_studio_file',
  'import_studio_media_from_link',
  'transcribe_studio_asset',
  'install_studio_font',
  'assign_studio_costs',
  'check_studio_continuity',
  // Studio product components: a product job prepared for the person's Mac (onboard, capture, refresh) and a capture
  // placed on a video. None of `onboard_`, `capture_`, `refresh_`, `place_` is a write verb.
  'onboard_studio_product',
  'capture_studio_component',
  'refresh_studio_components',
  'place_studio_component',
]

/**
 * Every registered tool name that mutates workspace state, minus the
 * report-mode allowlist. Feed this to computeToolCeiling's disabledTools arg
 * (and subtract it from the result — CORE_TOOL_NAMES bypass that arg) to
 * build the report-mode ceiling for headless run_skill flow actions.
 */
export function getMutatingToolNames(): Set<string> {
  const allowed = new Set<string>(REPORT_MODE_WRITE_ALLOWLIST)
  const mutating = new Set<string>()
  for (const name of ALL_TOOL_NAMES) {
    if (allowed.has(name)) continue
    if (MUTATING_TOOL_NAME_RE.test(name) || NON_PREFIX_MUTATING_TOOLS.includes(name)) {
      mutating.add(name)
    }
  }
  return mutating
}

/**
 * True when a tool name is read-shaped (never mutates). Exported for the
 * classification guard test: every real tool must be either read-shaped or
 * in getMutatingToolNames() ∪ REPORT_MODE_WRITE_ALLOWLIST.
 */
export function isReadShapedToolName(name: string): boolean {
  // `find_prospect_people` and `find_prospects` wear a read-shaped prefix over
  // PAID Exa runs that write list entries (`find_prospects` over two of them).
  // The prefix is the user-facing verb ("find me people at these companies")
  // and renaming it would misdescribe the tool, so the exception lives here —
  // and both are listed in NON_PREFIX_MUTATING_TOOLS above, which is what
  // actually keeps report mode away from them.
  if (name === 'find_prospect_people' || name === 'find_prospects') return false
  return (
    /^(list|get|read|search|find)_/.test(name) ||
    // Non-verb-prefixed pure reads, reviewed individually.
    name === 'find' ||
    name === 'search' ||
    name === 'deep_search' ||
    name === 'traverse' ||
    // Chat-only clarifying-question picker — asks, never writes.
    name === 'ask_user' ||
    // Puts a page in the chat: runs one query, writes nothing.
    name === 'show' ||
    // Reads a table's rows (Tables, phase 5); `query_` is no read prefix.
    name === 'query_rows' ||
    // Evaluates formulas against a spreadsheet on a throwaway copy (Spreadsheets, phase 3): writes
    // nothing. `calculate_` is no read prefix.
    name === 'calculate_spreadsheet' ||
    // Content C0: check a post (pure), and review one (a reviewer call that
    // writes nothing but its usage row, like web research). Neither posts.
    name === 'lint_post' ||
    name === 'review_post' ||
    // Polls a run row until it settles. Spends nothing and writes nothing —
    // `wait_` is simply not one of the read prefixes.
    name === 'wait_for_prospecting_run' ||
    // Waits on a relay row for a bot's reply (bots-v4 Phase A3). Reads only:
    // the message was sent by send_bot_message, which is a write.
    name === 'wait_for_bot_reply' ||
    // Lists the person's Macs, folders and local agents (docs/plans/local-agents.md).
    // Reads only; `local_` is no verb at all.
    name === 'local_agents' ||
    // In-app browser: a JPEG screenshot and the pending-command poll — both
    // pure reads whose verbs aren't read prefixes. (read_/get_browser_* match
    // the regex already.)
    name === 'screenshot_browser' ||
    name === 'wait_for_browser_command' ||
    // Studio: the readiness checklist (computed, saves nothing) and the job poll.
    name === 'check_studio_video' ||
    name === 'wait_for_studio_job' ||
    // Studio: judging sounds queues a measurement and writes nothing else (`judge_` is not a read prefix).
    name === 'judge_studio_sound' ||
    // Studio prices: a quote asks the provider what it would cost and spends nothing.
    name === 'quote_studio_narration' ||
    name === 'quote_studio_shot' ||
    name === 'quote_studio_revoice' ||
    name === 'quote_studio_sound_effect' ||
    name === 'quote_studio_music'
  )
}

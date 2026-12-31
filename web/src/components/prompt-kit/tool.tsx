'use client'

import { openCodingChat } from '@/app/account/(dashboard)/chat/current-chat-store'
import { Button } from '@/components/ui/button'
import { ShimmerText } from '@/components/ui/shimmer-text'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'
import { CheckCircle, ChevronDown, CircleAlert, CircleDashed, CirclePause, Clock3, ExternalLink, Settings, ShieldAlert, XCircle } from 'lucide-react'
import { memo, useState } from 'react'
import { browserTaskOutcome } from './browser-task-outcome'
import { describeSearchScope, readSearchScope } from '@/lib/ai/tools/search-scope'

export type ToolState =
  | 'partial-call'
  | 'call'
  | 'result'
  | 'error'

/** Describes a clickable entity link shown inline on a completed tool call. */
export type EntityLink = {
  id: string
  label: string
  /** Each opens as a card the person opened (chat-message.tsx chipOpenTarget):
   *  a record as its record card, a prospect list on the Prospecting card. */
  type:
    | 'action'
    | 'capture'
    | 'document'
    | 'contact'
    | 'company'
    | 'project'
    | 'initiative'
    | 'calendar-event'
    | 'prospect_list'
}

export type ToolProps = {
  name: string
  state: ToolState
  args?: Record<string, unknown>
  result?: unknown
  className?: string
  /** Clickable entity links extracted from the tool result */
  entityLinks?: EntityLink[]
  /** Callback when an entity link is clicked */
  onEntityClick?: (link: EntityLink) => void
}

const TOOL_LABELS: Record<string, string> = {
  // Search
  find: 'Search workspace',
  search: 'Search',
  deep_search: 'Deep search',
  search_tools: 'Discover tools',
  load_skill: 'Load skill',
  // Provider-executed internet access (eve built-ins). The chat renders
  // web_search through its own WebSearchCard; this label is the fallback for
  // any other surface that falls back to the generic chip.
  web_search: 'Search the web',
  web_fetch: 'Fetch web page',
  // Pages in the chat (a show card renders itself; this is the fallback chip).
  show: 'Show',
  read_card: 'Read a card',
  // Actions
  create_action: 'Create action',
  update_action: 'Update action',
  list_actions: 'List actions',
  complete_action: 'Complete action',
  suggest_changes: 'Suggest changes',
  settle_card: 'Settle card',
  list_bot_work: 'Read agent work',
  get_bot_item: 'Read an agent item',
  settle_work_item: 'Settle agent work',
  send_work_answer: 'Answer an agent',
  rename_bot: 'Rename an agent',
  delete_bot: 'Delete an agent',
  merge_bots: 'Merge agents',
  send_bot_message: 'Message an agent',
  wait_for_bot_reply: 'Wait for an agent',
  start_helper: 'Start a helper',
  stop_helper: 'Stop a helper',
  // Local agents on the person's Mac (docs/plans/local-agents.md).
  local_agents: 'Check local agents',
  start_local_agent: 'Start a local agent',
  message_local_agent: 'Message a local agent',
  read_local_agent: 'Read a local agent',
  stop_local_agent: 'Stop a local agent',
  // …and its cloud counterpart (docs/plans/environments.md E2).
  start_cloud_coding_run: 'Start a cloud coding run',
  // Guest access: the main agent's answer to a guest's ask.
  answer_guest: 'Answer a guest',
  ask_agent: 'Ask their agent',
  remember: 'Remember',
  // The person's Now file (docs/plans/now-file.md): the main agent's running notes.
  update_now: 'Update the Now file',
  // Getting started (docs/plans/getting-started-skill.md): the walk-through ends.
  finish_getting_started: 'Finish getting started',
  // Setup by text (src/lib/onboarding/text-setup.ts).
  connect_link: 'Make a connect link',
  save_business_profile: 'Save the business profile',
  // Bringing existing customers in (src/lib/ai/tools/contact-import.ts).
  read_contact_file: 'Read the contacts file',
  import_contact_file: 'Import contacts',
  import_stripe_customers: 'Import Stripe customers',
  list_contact_imports: 'Check imports',
  undo_contact_import: 'Undo the import',
  // Tables (src/lib/ai/tools/tables.ts).
  find_tables: 'Find tables',
  get_table: 'Read a table',
  create_table: 'Make a table',
  update_table_columns: 'Change columns',
  write_rows: 'Write rows',
  query_rows: 'Read rows',
  list_forms: 'Read forms',
  create_form: 'Make form',
  update_form: 'Change form',
  create_form_invites: 'Make invite links',
  get_my_website: 'Check your website',
  make_my_website: 'Make your website',
  bring_in_old_website: 'Read your old website',
  choose_from_old_website: 'Choose what comes over',
  make_website_from_old: 'Make your new website',
  use_own_website_address: 'Use your own address',
  find_website_address: 'Look for an address',
  stop_renewing_website_address: 'Stop renewing your address',
  change_my_website: 'Change your website',
  change_website_booking: 'Set up booking on your website',
  restore_my_website: 'Bring back an earlier version',
  create_website_photo_link: 'Make a photo link',
  read_team_chat_poll: 'Read a poll',
  post_team_chat_poll: 'Post a poll',
  archive_rows: 'Archive rows',
  undo_table_change: 'Undo the table change',
  // The agent's checklist for a long job (agents' native update_plan; the chat
  // draws its own plan card, this is the fallback chip for a refused call).
  update_plan: 'Update plan',
  delete_action: 'Delete action',
  list_action_lists: 'List action lists',
  move_action: 'Move action',
  confirm_action: 'Confirm action',
  dismiss_action: 'Dismiss action',
  get_action_suggestions: 'Get suggestions',
  reorder_actions: 'Reorder actions',
  create_actions_batch: 'Create actions',
  // Flows (loops)
  list_flows: 'List loops',
  create_flow: 'Create loop',
  update_flow: 'Update loop',
  delete_flow: 'Delete loop',
  list_flow_runs: 'Read loop runs',
  get_flow_run: 'Read loop run',
  get_page_change: 'Read page change',
  test_flow: 'Test loop',
  transfer_flow_owner: 'Hand over loop',
  request_flow_takeover: 'Ask for loop',
  // Skills
  list_skills: 'List skills',
  get_skill: 'Read skill',
  create_skill: 'Create skill',
  update_skill: 'Update skill',
  // Document part edits and history
  edit_document_lines: 'Edit document lines',
  replace_section: 'Replace document section',
  append_to_section: 'Add to document section',
  remove_section: 'Remove document section',
  insert_section_after: 'Add document section',
  list_document_revisions: 'Read document history',
  get_document_revision: 'Read document version',
  restore_document_revision: 'Restore document version',
  archive_document: 'Archive document',
  restore_document: 'Restore document',
  archive_reports: 'Archive reports',
  delete_document: 'Delete document',
  // Canon documents (D1/D2)
  read_canon: 'Read canon document',
  // Connections (F2)
  list_connections: 'Check connections',
  connect: 'Connect an app',
  disconnect: 'Disconnect',
  set_tool_access: 'Change tool access',
  get_tool_approval_result: 'Check approved call',
  read_guest_conversation: 'Read guest conversation',
  // Posts (content C0)
  lint_post: 'Check post',
  review_post: 'Review post',
  publish_post: 'Post via Typefully',
  send_payment_link: 'Send payment link',
  schedule_post: 'Queue in Typefully',
  create_canon_document: 'Create canon document',
  propose_section_edit: 'Edit canon section',
  revert_section_edit: 'Revert document edit',
  // Notes
  list_notes: 'List notes',
  create_note: 'Create note',
  update_note: 'Update note',
  archive_note: 'Archive note',
  get_note_content: 'Get note content',
  text_search_notes: 'Search notes',
  semantic_search_notes: 'Search notes',
  // Contacts
  search_contacts: 'Search contacts',
  list_contacts: 'List contacts',
  list_companies: 'List companies',
  create_company: 'Create company',
  update_company: 'Update company',
  get_contact: 'Get contact',
  create_contact: 'Create contact',
  update_contact: 'Update contact',
  enrich_contact: 'Enrich contact',
  toggle_favorite_contact: 'Toggle favorite',
  list_contact_groups: 'List contact groups',
  // Goals
  create_goal: 'Create goal',
  list_goals: 'List goals',
  get_goal: 'Get goal',
  update_goal: 'Update goal',
  delete_goal: 'Delete goal',
  create_milestone: 'Create milestone',
  update_milestone: 'Update milestone',
  delete_milestone: 'Delete milestone',
  // Projects
  list_projects: 'List projects',
  create_project: 'Create project',
  get_project_context: 'Get project context',
  // Calendar
  get_calendar_events: 'Get calendar events',
  find_times: 'Find times',
  get_working_hours: 'Read working hours',
  set_working_hours: 'Set working hours',
  offer_times: 'Offer times',
  list_time_offers: 'List time offers',
  withdraw_time_offer: 'Withdraw time offer',
  cancel_offered_meeting: 'Cancel offered meeting',
  accept_time_offer: 'Book offered time',
  record_time_offer_answer: 'Record poll answer',
  book_poll_time: 'Book poll time',
  nudge_time_offer: 'Nudge poll guests',
  list_booking_links: 'List booking links',
  create_booking_link: 'Create booking link',
  update_booking_link: 'Update booking link',
  list_link_bookings: 'List bookings',
  get_booking_insights: 'Booking insights',
  mark_booking_attendance: 'Mark attendance',
  delete_booking_link: 'Turn off booking link',
  // Studio (src/lib/ai/tools/studio.ts)
  list_studio_projects: 'List Studio projects',
  get_studio_video: 'Read video',
  get_studio_catalog: 'Studio catalog',
  get_studio_storyboard: 'Read storyboard',
  get_studio_script: 'Read script',
  write_studio_script: 'Write script',
  list_studio_assets: 'List media',
  create_studio_project: 'Create Studio project',
  update_studio_project: 'Update Studio project',
  create_studio_video: 'Create video',
  update_studio_video: 'Update video',
  duplicate_studio_video: 'Duplicate video',
  edit_studio_video: 'Edit video',
  make_studio_format: 'Make format',
  list_studio_versions: 'List versions',
  restore_studio_version: 'Restore version',
  check_studio_video: 'Check video',
  render_studio_stills: 'See frames',
  export_studio_video: 'Export video',
  get_studio_job: 'Check Studio job',
  wait_for_studio_job: 'Wait for Studio job',
  archive_studio_video: 'Archive video',
  // Studio ads (src/lib/ai/tools/studio-ads.ts)
  get_studio_brand_kit: 'Read brand kit',
  set_studio_brand_kit: 'Save brand kit',
  make_studio_static_ads: 'Make static ads',
  make_studio_motion_ad: 'Make motion ad',
  make_studio_reel: 'Make reel',
  list_studio_ads: 'List ads',
  // Studio vision (src/lib/ai/tools/studio-vision.ts)
  cut_out_studio_subject: 'Cut out subject',
  direct_studio_video: 'Director pass',
  set_studio_delivery_format: 'Set format',
  // Studio sound (src/lib/ai/tools/studio-sound.ts)
  sound_pass_studio_video: 'Sound pass',
  add_studio_sounds: 'Add sounds',
  import_studio_sound: 'Import sound',
  list_studio_sounds: 'List sounds',
  listen_to_studio_video: 'Listen to video',
  judge_studio_sound: 'Judge sound',
  make_studio_sound: 'Make sound',
  // Studio parity (studio.ts, studio-media.ts, src/lib/ai/tools/studio-library.ts)
  set_studio_presentation: 'Set presentation',
  assign_studio_costs: 'Assign costs',
  check_studio_continuity: 'Check continuity',
  import_studio_file: 'Import to Studio',
  import_studio_media_from_link: 'Import from link',
  transcribe_studio_asset: 'Transcribe media',
  get_studio_transcript: 'Get transcript',
  get_studio_images: 'See images',
  list_studio_fonts: 'List fonts',
  install_studio_font: 'Install font',
  // Studio product components (src/lib/ai/tools/studio-product.ts)
  list_studio_products: 'List products',
  onboard_studio_product: 'Set up a product',
  capture_studio_component: 'Film a component',
  refresh_studio_components: 'Refresh components',
  place_studio_component: 'Place component',
  // Studio checks (src/lib/ai/tools/studio-checks.ts)
  check_studio_motion: 'Check motion',
  review_studio_video: 'Review video',
  look_at_studio_video: 'Look at video',
  // Studio reference blueprint (src/lib/ai/tools/studio-blueprint.ts)
  get_studio_blueprint: 'Reference blueprint',
  storyboard_from_studio_blueprint: 'Storyboard from reference',
  // Studio code scenes (src/lib/ai/tools/studio-scenes.ts)
  write_studio_scene: 'Write scene',
  get_studio_scene: 'Read scene',
  list_studio_scenes: 'List scenes',
  add_studio_scene: 'Add scene',
  // Studio voice, generated shots and costs (src/lib/ai/tools/studio-media.ts)
  get_studio_voice: 'Read voice',
  list_studio_voices: 'List voices',
  set_studio_voice: 'Choose voice',
  quote_studio_narration: 'Quote narration',
  generate_studio_narration: 'Generate narration',
  quote_studio_shot: 'Quote shot',
  generate_studio_shot: 'Generate shot',
  get_studio_costs: 'Read costs',
  // Studio voice library, re-voicing, sound effects and music (src/lib/ai/tools/studio-audio.ts)
  search_studio_voices: 'Search voices',
  quote_studio_revoice: 'Quote re-voice',
  generate_studio_revoice: 'Re-voice speech',
  quote_studio_sound_effect: 'Quote sound effects',
  generate_studio_sound_effect: 'Generate sound effects',
  quote_studio_music: 'Quote music bed',
  generate_studio_music: 'Generate music bed',
  create_calendar_event: 'Create calendar event',
  update_calendar_event: 'Update calendar event',
  delete_calendar_event: 'Delete calendar event',
  // Email
  list_emails: 'List emails',
  get_email: 'Get email',
  search_emails: 'Search emails',
  create_email_draft: 'Create email draft',
  revise_email_draft: 'Revise email draft',
  update_email_thread: 'Update email threads',
  unsubscribe_thread: 'Unsubscribe',
  discard_email_draft: 'Discard email drafts',
  // Customers & bookings (roadmap B)
  list_quotes: 'List quotes',
  get_quote: 'Read quote',
  update_quote: 'Update quote',
  get_business_profile: 'Read business profile',
  update_business_profile: 'Update business profile',
  create_quote_form_link: 'Make quote form link',
  find_booking_slots: 'Find booking slots',
  list_bookings: 'List bookings',
  move_booking: 'Move booking',
  cancel_booking: 'Cancel booking',
  send_quote: 'Send quote',
  book_quote: 'Book quote',
  // Attachments
  list_attachments: 'List attachments',
  get_attachment_content: 'View attachment',
  attach_chat_file: 'Attach file',
  semantic_search_attachments: 'Search attachments',
  // Captures
  list_captures: 'List captures',
  get_capture_content: 'Read capture',
  get_capture_transcript: 'Read transcript',
  create_capture: 'Create capture',
  undo_extraction_pass: 'Undo extraction',
  // Knowledge
  get_claim: 'Get claim',
  list_claims: 'List claims',
  get_context_bundle: 'Gather context',
  get_dashboard_summary: 'Get dashboard summary',
  get_notifications: 'Get notifications',
  // Prospecting (Scout). The run tools render as a ProspectingRunCard in chat
  // rather than this chip, but the labels are still load-bearing: any surface
  // without the card falls back here, and a raw `find_prospect_people` is the
  // one place a user meets a tool name they never chose.
  research_my_company: 'Research my company',
  list_prospect_lists: 'List prospect lists',
  create_prospect_list: 'Create prospect list',
  update_prospect_list: 'Update prospect list',
  list_prospect_entries: 'List prospect entries',
  run_prospect_discovery: 'Run discovery',
  research_prospect_companies: 'Research accounts',
  find_prospect_people: 'Find people',
  find_prospects: 'Find prospects',
  wait_for_prospecting_run: 'Wait for run',
  get_prospecting_run_candidates: 'Run candidates',
  cancel_prospecting_run: 'Cancel run',
  save_prospect_entries: 'Save to list',
  publish_prospect_list: 'Publish to CRM',
  dismiss_prospect_entries: 'Dismiss entries',
  // SEO: the site audit.
  start_site_audit: 'Start site audit',
  list_site_audits: 'List site audits',
  get_site_audit: 'Read site audit',
  get_site_audit_issues: 'Read audit findings',
  get_site_audit_pages: 'Read audit pages',
  cancel_site_audit: 'Stop site audit',
  list_search_console_sites: 'Search Console sites',
  set_search_console_site: 'Search Console site',
  get_search_console_performance: 'Search performance',
  get_search_opportunities: 'Search opportunities',
  get_url_inspection: 'URL inspection',
  list_google_analytics_properties: 'Analytics properties',
  set_google_analytics_property: 'Analytics property',
  get_google_analytics_organic_overview: 'Organic overview',
  get_google_analytics_organic_landing_pages: 'Landing pages',
  get_google_analytics_page_performance: 'Page performance',
  get_google_analytics_key_events: 'Key events',
  get_google_analytics_traffic_acquisition: 'Traffic sources',
  get_google_analytics_ecommerce_performance: 'Ecommerce',
  get_google_analytics_site_search: 'Site search',
  get_google_analytics_audience_breakdown: 'Audience',
  get_google_analytics_measurement_health: 'Measurement health',
  find_keywords: 'Find keywords',
  get_keyword_metrics: 'Read keyword metrics',
  list_saved_keywords: 'Read saved keywords',
  add_saved_keywords: 'Save keywords',
  remove_saved_keywords: 'Remove saved keywords',
  get_serp_results: 'Read search results',
  get_domain_overview: 'Read domain overview',
  get_ranked_keywords: 'Read ranked keywords',
  find_serp_competitors: 'Find competitors',
  get_seo_spend: 'Read search data spend',
  list_rank_trackers: "Read rank trackers",
  get_rank_tracker: "Read rank tracker",
  get_rank_history: "Read rank history",
  get_rank_tracker_cost_estimate: "Estimate rank check cost",
  create_rank_tracker: "Create rank tracker",
  update_rank_tracker: "Update rank tracker",
  add_rank_tracking_keywords: "Add tracked keywords",
  remove_rank_tracking_keywords: "Remove tracked keywords",
  start_rank_check: "Start rank check",
  cancel_rank_check: "Stop rank check",
  delete_rank_tracker: "Delete rank tracker",
  find_local_businesses: "Find local businesses",
  list_tracked_businesses: "Read tracked businesses",
  add_tracked_business: "Track business",
  remove_tracked_business: "Remove tracked business",
  get_google_business_profile: "Read Google Business Profile",
  get_google_business_reviews: "Read Google reviews",
  get_google_business_updates: "Read Google Business posts",
  get_google_business_questions: "Read Google Business Q&A",
  get_local_map_results: "Read Google Maps results",
  list_local_rank_grids: "Read local rank grids",
  get_local_rank_grid: "Read local rank grid",
  get_local_rank_grid_cost_estimate: "Estimate map scan cost",
  create_local_rank_grid: "Create local rank grid",
  start_local_rank_scan: "Start map scan",
  cancel_local_rank_scan: "Stop map scan",
  delete_local_rank_grid: "Delete local rank grid",
  get_backlinks_overview: "Read backlinks overview",
  get_backlinks_profile: "Read backlinks",
  list_ai_visibility_trackers: "Read AI visibility trackers",
  get_ai_visibility_tracker: "Read AI visibility tracker",
  get_ai_visibility_results: "Read AI visibility results",
  get_ai_visibility_trend: "Read AI visibility trend",
  get_ai_visibility_sources: "Read AI cited sources",
  get_ai_visibility_answer: "Read AI answer",
  get_ai_visibility_cost_estimate: "Estimate AI check cost",
  create_ai_visibility_tracker: "Create AI visibility tracker",
  update_ai_visibility_tracker: "Update AI visibility tracker",
  add_ai_visibility_prompts: "Add AI prompts",
  remove_ai_visibility_prompts: "Remove AI prompts",
  start_ai_visibility_check: "Start AI visibility check",
  cancel_ai_visibility_check: "Stop AI visibility check",
  delete_ai_visibility_tracker: "Delete AI visibility tracker",
  find_ai_mentions: "Find AI mentions",
}

function getToolLabel(name: string): string {
  return TOOL_LABELS[name] || name.replace(/_/g, ' ')
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The coding chat a finished `start_local_agent` call started (its result's
 * `session_id`; refused because one already works in that folder, that one's),
 * or null: any other tool, a call still running or failed, a result naming none.
 */
export function startedCodingChat(name: string, state: ToolState, result: unknown): string | null {
  if (name !== 'start_local_agent' || state !== 'result') return null
  let value: unknown = result
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object') return null
  // Started: its own id. Refused because one already works in that folder: that one's (`busy`).
  const own = (value as { session_id?: unknown }).session_id
  const busy = (value as { busy?: { session_id?: unknown } | null }).busy?.session_id
  const id = typeof own === 'string' ? own : busy
  return typeof id === 'string' && SESSION_ID.test(id) ? id : null
}

/** The workspace searches whose result says what they covered (`scope`). */
const SCOPED_SEARCH_TOOLS = new Set(['find', 'deep_search'])

/**
 * A finished search's scope as a short line ("Past 4 weeks", "All time ·
 * transcripts"), so the person sees when the agent widened its search. Null
 * for any other tool, or a result without a scope.
 */
function searchScopeLine(name: string, state: ToolState, result: unknown): string | null {
  if (state !== 'result' || !SCOPED_SEARCH_TOOLS.has(name)) return null
  const scope = readSearchScope(result)
  return scope ? describeSearchScope(scope) : null
}

/**
 * A tool call as ONE line in the thread: an icon, the tool's label and its
 * status, collapsed by default. While it runs the label shimmers (ShimmerText,
 * which stops the moment the call settles); once done it is static, with a
 * search's scope after it. The input and output (or a failure's message) are
 * behind the chevron, so raw results never fill the thread. Tools whose
 * rendering IS the answer (a page card, a draft, a question) have their own
 * renderers instead (chat/tool-renderers.tsx).
 */
function ToolImpl({ name, state, args, result, className, entityLinks, onEntityClick }: ToolProps) {
  const [isOpen, setIsOpen] = useState(false)
  const browserOutcome = state === 'result' ? browserTaskOutcome(name, result) : null
  const scopeLine = searchScopeLine(name, state, result)
  const running = state === 'partial-call' || state === 'call'

  const stateIcon = (() => {
    if (browserOutcome) {
      const Icon = browserOutcome.label === 'Site blocked' ? ShieldAlert
        : browserOutcome.label === 'Waiting for result' ? Clock3
        : browserOutcome.label === 'Stopped' ? CirclePause : CircleAlert
      return <Icon className="h-4 w-4 text-muted-foreground" />
    }
    switch (state) {
      // In flight (args still streaming in, then running): a still icon, the
      // label's shimmer is the motion.
      case 'partial-call':
      case 'call':
        return <CircleDashed className="h-4 w-4 text-muted-foreground" />
      case 'result':
        return <CheckCircle className="h-4 w-4 text-muted-foreground" />
      // Quiet: the agent usually routes around a failed call; the message is
      // one click away (the row expands to it).
      case 'error':
        return <XCircle className="h-4 w-4 text-muted-foreground" />
      default:
        return <Settings className="h-4 w-4 text-muted-foreground" />
    }
  })()

  const stateLabel = (() => {
    if (browserOutcome) return browserOutcome.label
    switch (state) {
      case 'partial-call':
        return 'Calling…'
      case 'call':
        return 'Running…'
      case 'result':
        return 'Done'
      case 'error':
        return 'Error'
      default:
        return 'Pending'
    }
  })()

  const hasDetails =
    (args && Object.keys(args).length > 0) || result !== undefined

  const hasEntityLinks = entityLinks && entityLinks.length > 0
  // A coding chat the agent started itself: it never takes the middle (one-home-decisions.ts
  // AGENT_STARTED_CHAT_TAKES_THE_MIDDLE); it is a row in Recent, and one press from here.
  const startedChat = startedCodingChat(name, state, result)

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg',
        className,
      )}
    >
      <Collapsible open={isOpen} onOpenChange={setIsOpen}>
        <div className="flex items-center gap-2">
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              className="group/tool h-auto w-auto cursor-pointer justify-start gap-2 rounded-b-none px-0 py-1 font-normal hover:bg-transparent"
              disabled={!hasDetails}
            >
              {stateIcon}
              {running ? (
                <ShimmerText active className="text-sm font-medium">
                  {getToolLabel(name)}
                </ShimmerText>
              ) : (
                <span className="text-sm font-medium transition-colors group-hover/tool:text-foreground">
                  {getToolLabel(name)}
                </span>
              )}
              <span className="text-xs text-muted-foreground">
                {stateLabel}
              </span>
              {scopeLine && (
                <span data-search-scope className="truncate text-xs text-muted-foreground/70">
                  · {scopeLine}
                </span>
              )}
              {hasDetails && (
                <ChevronDown
                  className={cn(
                    'h-3.5 w-3.5 text-muted-foreground transition-transform',
                    isOpen && 'rotate-180',
                  )}
                />
              )}
            </Button>
          </CollapsibleTrigger>
          {startedChat && (
            <button
              type="button"
              data-tool-open-coding-chat={startedChat}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs font-medium text-primary transition-colors hover:bg-primary/10"
              onClick={() => openCodingChat(startedChat, { from: 'agent' })}
            >
              Open chat
              <ExternalLink className="h-3 w-3 shrink-0" />
            </button>
          )}
          {hasEntityLinks && entityLinks.length === 1 && (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs font-medium text-primary transition-colors hover:bg-primary/10"
              onClick={() => onEntityClick?.(entityLinks[0])}
            >
              {entityLinks[0].label}
              <ExternalLink className="h-3 w-3 shrink-0" />
            </button>
          )}
        </div>
        {browserOutcome?.message && (
          <p className="max-w-xl break-words pb-2 pl-6 text-xs leading-relaxed text-muted-foreground">
            {browserOutcome.message}
          </p>
        )}
        {hasEntityLinks && entityLinks.length > 1 && (
          <div className="flex flex-wrap gap-1.5 pb-1 pl-6">
            {entityLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                onClick={() => onEntityClick?.(link)}
              >
                {link.label}
                <ExternalLink className="h-3 w-3 shrink-0" />
              </button>
            ))}
          </div>
        )}
        {hasDetails && (
          <CollapsibleContent>
            {/* `ph-no-capture`: session replay blocks the raw tool input and
                output (a mail tool's carries subjects, bodies and drafts, and
                Native Intelligence never stores mail text). */}
            <div className="ph-no-capture space-y-3 p-3">
              {args && Object.keys(args).length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Input
                  </h4>
                  <div className="rounded p-2 font-mono text-xs">
                    {Object.entries(args).map(([key, value]) => (
                      <div key={key} className="mb-0.5">
                        <span className="text-muted-foreground">{key}:</span>{' '}
                        <span>
                          {typeof value === 'string'
                            ? value
                            : JSON.stringify(value)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {result !== undefined && (
                <div>
                  <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Output
                  </h4>
                  <div className="max-h-60 overflow-auto rounded p-2 font-mono text-xs">
                    <pre className="whitespace-pre-wrap">
                      {typeof result === 'string'
                        ? result
                        : JSON.stringify(result, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </CollapsibleContent>
        )}
      </Collapsible>
    </div>
  )
}

// Memoized: while a message streams, the parent re-walks and re-renders every
// tool part on each token. A completed tool's props (name/state/args/result) are
// referentially stable across those re-renders — the AI SDK only mutates the
// actively-streaming part — and onEntityClick is a stable useCallback, so default
// shallow comparison bails for every already-finished tool call. (entityLinks is
// undefined for all but the rare terminal create_* tools, so it doesn't defeat it.)
const Tool = memo(ToolImpl)

export { Tool, getToolLabel }

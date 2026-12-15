import { tool } from 'ai'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseCopilotOverrides, pushActionToCopilot } from '@/lib/tasks/copilot-push'
import { resolveEntityWorkspace } from './_shared'

/**
 * GitHub Copilot hand-off tool.
 *
 * A thin agent-facing wrapper over pushActionToCopilot, the SAME function the
 * "Push to…" menu's POST /api/account/actions/[id]/copilot calls, so chat, MCP
 * and the menu can't drift on gating or idempotency. Registered through
 * createTools(), so the MCP registrar exposes it as `ni_push_action_to_copilot`.
 *
 * It makes a GitHub issue from the action, assigned to Copilot's coding agent,
 * with the CALLER's own GitHub sign-in: Copilot then works on the person's own
 * Copilot plan and opens a pull request. The action is resolved to its own
 * workspace first (resolveEntityWorkspace), as the trackers' tools do, and the
 * repository must be one that workspace added.
 */
export function createCopilotTools(
  userId: string,
  supabase: SupabaseClient,
  workspaceId: string,
  strictWorkspace = false,
) {
  return {
    push_action_to_copilot: tool({
      description:
        "Hand a Native Intelligence action to GitHub Copilot's coding agent: creates a GitHub issue from the action " +
        "in one of the workspace's repositories, assigned to Copilot, which then makes the change and opens a pull " +
        'request that is linked back to the action. Uses the person\'s own GitHub sign-in and their Copilot plan. ' +
        'Accepts the action UUID or its identifier (e.g. ENG-42). Name repo_full_name when the workspace has more ' +
        'than one repository.',
      inputSchema: z.object({
        action_id: z.string().optional().describe('UUID of the action'),
        identifier: z.string().optional().describe('Action identifier like ENG-42'),
        repo_full_name: z
          .string()
          .optional()
          .describe("owner/name of one of the workspace's repositories. Defaults to its only one."),
        base_branch: z.string().optional().describe("Branch Copilot starts from. Defaults to the repository's default branch."),
        instructions: z.string().optional().describe('Extra guidance for Copilot beyond the action itself'),
        title: z.string().optional().describe("Issue title. Defaults to the action's title (the identifier stays out of GitHub)."),
      }),
      execute: async ({ action_id, identifier, ...overrideFields }) => {
        let id = action_id
        if (!id && identifier) {
          const { data } = await supabase
            .from('actions')
            .select('id')
            .eq('identifier', identifier)
            .eq('workspace_id', workspaceId)
            .maybeSingle()
          id = data?.id
        }
        if (!id) return { success: false, error: 'Provide action_id or identifier' }

        const resolved = await resolveEntityWorkspace(supabase, userId, 'actions', id, workspaceId, strictWorkspace)
        if (!resolved) return { success: false, error: 'Action not found', code: 'action_not_found' }

        const supplied = Object.fromEntries(Object.entries(overrideFields).filter(([, value]) => value !== undefined))
        const parsed = parseCopilotOverrides(Object.keys(supplied).length > 0 ? supplied : undefined)
        if (!parsed.ok) return { success: false, error: parsed.error }

        const result = await pushActionToCopilot({
          actionId: id,
          workspaceId: resolved.workspaceId,
          userId,
          supabase,
          ...(parsed.value ? { overrides: parsed.value } : {}),
        })
        if (!result.ok) return { success: false, error: result.error, code: result.code }

        return {
          success: true,
          already_linked: !result.created,
          action_id: id,
          issue_url: result.link.external_url,
          repository: result.link.external_scope ?? null,
          message: result.created
            ? `Assigned to Copilot: ${result.link.external_url ?? result.link.external_title ?? id}. Copilot will open a pull request, which gets linked to the action.`
            : `Already assigned to Copilot: ${result.link.external_url ?? result.link.external_title ?? id}`,
        }
      },
    }),
  }
}

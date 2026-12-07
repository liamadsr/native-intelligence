/**
 * What a computer said of its local model servers, and the one rule the page
 * shares with the server about them. No imports: the settings page (a client
 * component) reads this file; local-models.ts (server only) re-exports it.
 */

/** One server a computer can use, as its app said. */
export interface LocalModelServerView {
  /** `ollama`, `lmstudio`, or an added server's address. */
  id: string
  name: string
  url: string
  kind: 'ollama' | 'lmstudio'
  running: boolean
  /** Names only: labels. */
  models: string[]
  /** The person added it by address, with a yes on the computer. */
  addedByYou: boolean
  /**
   * On the computer itself (S1): Ollama and LM Studio always are (their fixed
   * local ports); an added server only when the computer said every address
   * its name resolves to is loopback. Only such a server takes a background
   * job's model calls; one elsewhere on the network is for the agent on that
   * computer only. An added server the app said nothing of is not.
   */
  onThisComputer: boolean
  /** Why what answers there isn't used (a few words), when it isn't. */
  refused: string | null
  /**
   * "Local models found for you" (an app with `localModelPerJob`): the
   * server's app is installed in its standard place but its server isn't
   * running; the app starts it for a job's call once the server has its yes.
   */
  installed: boolean
  /** The models on disk of an installed server that isn't running (names only). */
  diskModels: string[]
  /**
   * The person's yes on the computer for this server's models in jobs (its
   * native confirm). The model chosen on the computer is not: that choice
   * covers the chosen model only (jobModelsOf counts it allowed).
   */
  allowed: boolean
  /** A model's context window in tokens, as the computer last read it before a call. */
  contextWindows: Record<string, number>
}

/** The smallest context window a job's model may have: what the agent on the computer needs too. */
export const MIN_LOCAL_CONTEXT = 32_768

/** One model a computer offers jobs, one per model name (the first server listing it wins). */
export interface LocalJobModel {
  model: string
  /** The server's id (`ollama`, `lmstudio`, or an added server's address) and its name. */
  server: string
  serverName: string
  /** Its server has the person's yes for jobs, or it is the model chosen on the computer (which needs none). */
  allowed: boolean
  /** Its server is running now (else installed: the computer starts it for a call). */
  running: boolean
  /** Its window, when the computer has read it; null until a first call. */
  contextWindow: number | null
  /** Why a job can't use it (a known window too small), else null. */
  problem: string | null
}

/**
 * Every model a computer offers jobs: on a server on the computer itself, not
 * refused, running (its listed models) or installed and startable (its models
 * on disk). Allowed or not: the page asks for the yes. The model chosen on the
 * computer is allowed with no yes for jobs (the app sends a call naming it to
 * its chosen server, as before), and is that server's entry; the server's
 * other models still need the yes. Any other name: the first server listing
 * it, in the app's order (Ollama, LM Studio, then the added ones). Pure.
 */
export function jobModelsOf(report: LocalModelsReport | null): LocalJobModel[] {
  const out: LocalJobModel[] = []
  const at = new Map<string, number>()
  const chosen = report?.chosen
  for (const s of report?.servers ?? []) {
    if (!s.onThisComputer || s.refused) continue
    const names = s.running ? s.models : s.installed ? s.diskModels : []
    for (const model of names) {
      const isChosen = !!chosen?.model && chosen.server === s.id && chosen.model === model
      const i = at.get(model)
      if (i !== undefined && !isChosen) continue
      const window = s.contextWindows[model] ?? null
      const entry: LocalJobModel = {
        model,
        server: s.id,
        serverName: s.name,
        allowed: s.allowed || isChosen,
        running: s.running,
        contextWindow: window,
        problem: window !== null && window < MIN_LOCAL_CONTEXT ? tooSmall(window) : null,
      }
      if (i !== undefined) out[i] = entry
      else at.set(model, out.push(entry) - 1)
    }
  }
  return out
}

/**
 * Why a job's own model can't run on a computer now, in one sentence; null
 * when it can. `models`: what the computer offers jobs (jobModelsOf). Pure.
 */
export function jobModelProblem(models: readonly LocalJobModel[] | undefined, model: string, computer: string): string | null {
  const found = (models ?? []).find((m) => m.model === model)
  if (!found) return `${model} isn’t on ${computer} any more. Pick another model for this job.`
  if (!found.allowed) return `${found.serverName} on ${computer} doesn’t have your yes for jobs any more. Allow it again, or pick another model.`
  return found.problem
}

/** A known window too small for a job, in one sentence. */
export function tooSmall(window: number): string {
  return `Its context window is ${window.toLocaleString('en-US')} tokens; a job needs at least ${MIN_LOCAL_CONTEXT.toLocaleString('en-US')}. Raise it in the model server’s settings.`
}

/** Why a job isn't offered a computer whose model is on another machine (S1). One plain sentence. */
export const NETWORK_SERVER_NOT_FOR_JOBS =
  'Its model is served by another machine on its network, which only the agent on that computer uses; pick a model served on the computer itself to set a job to it.'

/**
 * The server the computer's chosen model is on is on the computer itself (S1),
 * so a background job's model calls may go to it. False with no choice, or a
 * choice of a server the report doesn't list. Pure.
 */
export function chosenServerOnThisComputer(report: LocalModelsReport | null): boolean {
  const server = report?.chosen?.server
  if (!server) return false
  return report!.servers.some((s) => s.id === server && s.onThisComputer)
}

/** What a computer's app last said of its local models (user_device.local_models). */
export interface LocalModelsReport {
  canRunLocal: boolean
  servers: LocalModelServerView[]
  /**
   * `{ server: null, model: null }`: Native Intelligence's models; a server id
   * and a model: that one; null: the app holds a choice it can't read.
   */
  chosen: { server: string | null; model: string | null } | null
}

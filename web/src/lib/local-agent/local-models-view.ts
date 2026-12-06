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

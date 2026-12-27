import type { ContextMessage } from '../types/chat'

export interface AgentContextPort {
  ingest: (envelope: ContextMessage) => void
  /** The contexts of one request of the conversation. */
  snapshot: (sessionId: string) => Record<string, ContextMessage[]>
  reset: () => void
}

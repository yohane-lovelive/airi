import type { ChatSessionMeta } from '@proj-airi/stage-ui/types/chat-session'

import { maxBy } from 'es-toolkit'

/**
 * The conversation with the newest message, whichever device it came from. Without a message, no conversation counts,
 * because each device starts with an empty one.
 *
 * @param sessions The conversations that this device knows.
 * @param opens Whether this device can show the conversation, for example because it has the card of its character.
 */
export function lastUsedSession(sessions: readonly ChatSessionMeta[], opens: (session: ChatSessionMeta) => boolean) {
  const talks = sessions.filter(session => session.summary?.lastAt !== undefined
    && !session.hidden && !session.recipeId && !session.bindings?.length && session.archivedAt === undefined && opens(session))
  return maxBy(talks, session => session.summary!.lastAt!)
}

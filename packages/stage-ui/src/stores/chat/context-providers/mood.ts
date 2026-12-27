import type { Mood } from '@proj-airi/core-agent'

import type { ContextMessage } from '../../../types/chat'

import { moodText } from '@proj-airi/core-agent'
import { ContextUpdateStrategy } from '@proj-airi/server-sdk'
import { nanoid } from 'nanoid'

/** The mood of the character for one request. An ordinary mood gives no context. The caller must not persist it. */
export function createMoodContext(mood: Mood): ContextMessage | undefined {
  const text = moodText(mood)
  if (!text)
    return undefined

  const contextId = 'system:mood'
  return {
    id: nanoid(),
    contextId,
    strategy: ContextUpdateStrategy.ReplaceSelf,
    metadata: { source: { id: contextId } },
    text,
    createdAt: Date.now(),
  }
}

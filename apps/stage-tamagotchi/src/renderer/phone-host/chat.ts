import type { ChatHistoryItem } from '@proj-airi/stage-ui/types/chat'

import type { PhoneChatLine } from '../../shared/phone/live'

import { getChatHistoryItemCopyText, getChatHistoryItemKey } from '@proj-airi/stage-ui/components/scenarios/chat/utils'

/** The newest lines are enough to go on with a talk. The PC has the whole conversation. */
const lineLimit = 60
const textLimit = 8000

/** One message as a line, or `undefined` for a message that the chat does not show as words of one of the two. */
export function phoneChatLine(message: ChatHistoryItem, index: number): PhoneChatLine | undefined {
  if (message.role !== 'assistant' && message.role !== 'user' && message.role !== 'error')
    return undefined
  // A notice tells the character something. The owner did not write it.
  if (message.role === 'user' && message.notice)
    return undefined
  const text = getChatHistoryItemCopyText(message).trim()
  if (!text)
    return undefined
  return { id: String(getChatHistoryItemKey(message, index)), role: message.role, text: text.length > textLimit ? `${text.slice(0, textLimit)}…` : text }
}

/**
 * The lines for the phone, the oldest first.
 *
 * @param messages The messages of the conversation.
 * @param draftId The reply that she writes now. It goes to the phone on its own, so it is no stored line yet.
 */
export function phoneChatLines(messages: readonly ChatHistoryItem[], draftId?: string): PhoneChatLine[] {
  const lines: PhoneChatLine[] = []
  for (let index = messages.length - 1; index >= 0 && lines.length < lineLimit; index--) {
    const message = messages[index]!
    const line = draftId !== undefined && message.id === draftId ? undefined : phoneChatLine(message, index)
    if (line)
      lines.unshift(line)
  }
  return lines
}

import type { ChatFeedEntry } from '@proj-airi/stage-shared/stage-sidecar'
import type { MaybeRefOrGetter } from 'vue'

import type { ChatHistoryItem, StreamingAssistantMessage } from '../types/chat'

import { CHAT_FEED_LIMITS } from '@proj-airi/stage-shared/stage-sidecar'
import { computed, onScopeDispose, toValue, watch } from 'vue'

import { getChatHistoryItemCopyText } from '../components/scenarios/chat/utils'

/** The names that the chat shows for the two speakers. */
export interface ChatFeedNames {
  assistant: string
  user: string
}

/** The time between two feeds. A reply changes with each token, and the panel of a sidecar needs at most 5 feeds each second. */
const SEND_GAP_MS = 200

/** Stands at the start of a text that lost its start. */
const CUT_MARK = '…'

/**
 * Keeps the end of a text that is longer than the protocol allows. A reply grows at its end, so the end is the part
 * that the panel must show.
 *
 * @example
 * keepEnd('abcdef', 4)
 * // => '…def'
 */
function keepEnd(text: string, limit: number) {
  if (text.length <= limit)
    return text

  const end = text.slice(text.length - limit + CUT_MARK.length)
  // The cut can fall between the two halves of a surrogate pair. The second half alone is a broken character.
  return CUT_MARK + (/^[\uDC00-\uDFFF]/.test(end) ? end.slice(1) : end)
}

/**
 * Makes the feed for the chat panel of a sidecar: the newest lines of the owner and of the character, the oldest first.
 *
 * A notice, a tool result, an error, and a reply with no text are no lines, because the panel shows only what the two
 * said. An image has no text, so it leaves no line of its own.
 *
 * @param messages The messages of the session that the chat shows.
 * @param streaming The reply that AIRI writes now, if one exists.
 */
export function chatFeedEntries(
  messages: readonly ChatHistoryItem[],
  streaming: StreamingAssistantMessage | undefined,
  names: ChatFeedNames,
): ChatFeedEntry[] {
  const streamingText = streaming ? getChatHistoryItemCopyText(streaming).trim() : ''
  const stored = Boolean(streaming?.id) && messages.some(message => message.role === 'assistant' && message.id === streaming?.id)
  // The session gets the reply in progress only at some moments. Until then, it is the newest line.
  const candidates = streaming && streamingText && !stored ? [...messages, streaming] : messages

  const entries: ChatFeedEntry[] = []
  for (let index = candidates.length - 1; index >= 0 && entries.length < CHAT_FEED_LIMITS.entries; index--) {
    const message = candidates[index]
    if (message.role !== 'assistant' && message.role !== 'user')
      continue
    if (message.role === 'user' && message.notice)
      continue

    let text = getChatHistoryItemCopyText(message).trim()
    // The session can hold an older state of the reply in progress. The longer text is the newer one.
    if (message.role === 'assistant' && message.id && message.id === streaming?.id && streamingText.length > text.length)
      text = streamingText
    if (!text)
      continue

    entries.unshift({
      role: message.role,
      name: (message.role === 'assistant' ? names.assistant : names.user).slice(0, CHAT_FEED_LIMITS.nameLength),
      text: keepEnd(text, CHAT_FEED_LIMITS.textLength),
    })
  }

  return entries
}

/**
 * Sends the chat to a sidecar, so its window can show it. The sidecar only shows the lines. The owner writes in the
 * chat of AIRI.
 *
 * Each send holds the whole feed. While `active` is false, nothing goes. A feed goes when `active` becomes true, and
 * then at each change of its lines, at most one in {@link SEND_GAP_MS}. A change inside this time waits for its end,
 * and then the newest feed goes. The same feed never goes two times in a row.
 *
 * Owned state: the timer of the wait, whether a change waits, and the last feed that went.
 */
export function useStageSidecarChat(params: {
  /** True while a sidecar draws the character. */
  active: MaybeRefOrGetter<boolean>
  /** The messages of the session that the chat shows. */
  messages: MaybeRefOrGetter<readonly ChatHistoryItem[]>
  /** The reply that AIRI writes now. */
  streamingMessage: MaybeRefOrGetter<StreamingAssistantMessage | undefined>
  names: MaybeRefOrGetter<ChatFeedNames>
  /** Gets the lines, the oldest first. */
  send: (entries: ChatFeedEntry[]) => void
}) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let changeWaits = false
  let sent: string | undefined

  const feed = computed(() => toValue(params.active)
    ? chatFeedEntries(toValue(params.messages), toValue(params.streamingMessage), toValue(params.names))
    : undefined)

  function sendNow() {
    const entries = feed.value
    // The sidecar left during the wait.
    if (!entries)
      return

    const key = JSON.stringify(entries)
    if (key === sent)
      return

    sent = key
    params.send(entries)
  }

  function sendSoon() {
    if (timer) {
      changeWaits = true
      return
    }

    sendNow()
    timer = setTimeout(() => {
      timer = undefined
      if (!changeWaits)
        return

      changeWaits = false
      sendSoon()
    }, SEND_GAP_MS)
  }

  // The text of the feed is the watched value, because each read of `feed` can give a new array with the same lines.
  watch(() => feed.value && JSON.stringify(feed.value), (key) => {
    if (key === undefined) {
      // A sidecar that comes back has no lines, so the next feed must go also when it did not change.
      sent = undefined
      return
    }

    sendSoon()
  }, { immediate: true })

  onScopeDispose(() => clearTimeout(timer))
}

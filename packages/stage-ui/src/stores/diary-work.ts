import type { ChatHistoryItem } from '@proj-airi/core-agent'
import type { JSONSchema7 } from '@xsai/text'
import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'
import type { InferOutput } from 'valibot'

import type { DiaryEntry } from '../libs/diary'
import type { CharacterRuntimeConfig } from './character/runtime-config'

import { errorMessageFrom } from '@moeru/std'
import { tool } from '@xsai/text'
import { subDays } from 'date-fns'
import { defineStore } from 'pinia'
import { safeParse } from 'valibot'
import { computed, onScopeDispose, ref } from 'vue'
import { toJsonSchema } from 'xsschema'

import { useTextGeneration } from '../composables/text-generation'
import { chatSessionsRepo } from '../database/repos/chat-sessions.repo'
import { DIARY_LIMITS, diaryDayOf, diaryDayToWrite, diaryLog, diaryPart, DiaryReportSchema, diaryRequest } from '../libs/diary'
import { Ticker } from '../workers/ticker'
import { useAutomaticResponseStore } from './automatic-response'
import { useCharacterRuntimeConfig } from './character/runtime-config'
import { useChatSessionStore } from './chat/session-store'
import { useDeviceFloorStore } from './device-floor'
import { useDiaryStore } from './diary'
import { useMissionsStore } from './missions'

const TICK_INTERVAL_MS = 60_000
const CALL_TIMEOUT_MS = 90_000
/** After a failed call, the next try waits this long, so a broken provider costs little. */
const RETRY_AFTER_MS = 30 * 60_000

/**
 * Writes the diary of the character on the stage, about her own conversations with the owner.
 *
 * - A day gets one entry, so one model call, at most.
 * - Only the renderer leader of the device that holds the floor writes on its own.
 *
 * Use when:
 * - An app starts its renderer. Call `initialize` once with the synced Pinia runtime.
 * - Settings asks for the entry of today.
 */
export const useDiaryWorkStore = defineStore('diary-work', () => {
  const writing = ref(false)
  const lastError = ref<string>()

  const diary = useDiaryStore()
  const chatSession = useChatSessionStore()
  const runtimeConfig = useCharacterRuntimeConfig()
  const missions = useMissionsStore()
  const deviceFloor = useDeviceFloorStore()
  const automaticResponse = useAutomaticResponseStore()
  const { generateText } = useTextGeneration()

  let leadership: Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'> | undefined
  let stopLeadershipListener: (() => void) | undefined
  let retryAt = 0

  /** The messages of the owner's own conversations with a character that changed in the last days. */
  async function messagesOf(characterId: string, now: number): Promise<ChatHistoryItem[]> {
    const oldest = subDays(now, DIARY_LIMITS.maxAgeDays + 2).getTime()
    const sessions = Object.values(chatSession.sessionMetas).filter(meta => meta.characterId === characterId
      && !meta.hidden && !meta.recipeId && !meta.bindings?.length
      && (meta.updatedAt >= oldest || meta.sessionId === chatSession.activeSessionId))
    const lists = await Promise.all(sessions.map(async ({ sessionId }) =>
      chatSession.getSessionMessagesIfLoaded(sessionId) ?? await chatSessionsRepo.getSessionMessages(sessionId) ?? []))
    // A branch copies the messages of its conversation, so one message can come twice.
    return [...new Map(lists.flat().map(message => [message.id ?? message, message])).values()]
  }

  async function write({ characterId, consciousness: { provider, model }, systemPrompt }: CharacterRuntimeConfig, day: string, messages: readonly ChatHistoryItem[]) {
    const part = diaryPart(messages, day, diary.covered[characterId])
    if (!provider || !model || !part.length)
      return false

    let report: InferOutput<typeof DiaryReportSchema> | undefined
    const stop = new AbortController()
    const reportTool = tool({
      name: 'write_diary',
      description: 'Write the diary entry of the day.',
      inputSchema: await toJsonSchema(DiaryReportSchema) as JSONSchema7,
      strict: true,
      execute: (input) => {
        const parsed = safeParse(DiaryReportSchema, input)
        if (!parsed.success)
          return `Give text with at most ${DIARY_LIMITS.maxTextLength} characters, and topic with at most ${DIARY_LIMITS.maxTopicLength} characters or null.`
        report = parsed.output
        // The entry is all that the diary needs, so the call stops before the model writes on.
        queueMicrotask(() => stop.abort('The diary got its entry.'))
        return 'Recorded.'
      },
    })
    try {
      const request = diaryRequest(systemPrompt, day, diaryLog(part, missions.missions))
      const text = await generateText({ providerId: provider, model }, 'diary')(request, AbortSignal.any([stop.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]), [reportTool])
      // A model without tools answers with the entry itself.
      if (!report && text.trim())
        report = { text: text.slice(0, DIARY_LIMITS.maxTextLength), topic: null }
    }
    catch (error) {
      if (!report)
        throw error
    }
    const written = report?.text.trim()
    if (!written)
      return false

    const topic = report?.topic?.trim()
    const entry: DiaryEntry = { characterId, day, text: written, ...(topic ? { topic } : {}), writtenAt: Date.now() }
    diary.save(entry, part.at(-1)!.createdAt ?? Date.now())
    return true
  }

  /** Runs one write. It keeps the error for Settings. */
  async function run(work: () => Promise<boolean>) {
    if (writing.value)
      return false
    writing.value = true
    try {
      const written = await work()
      lastError.value = undefined
      return written
    }
    catch (error) {
      retryAt = Date.now() + RETRY_AFTER_MS
      lastError.value = errorMessageFrom(error) ?? 'The model did not answer.'
      console.warn('[diary] An entry failed:', lastError.value)
      return false
    }
    finally {
      writing.value = false
    }
  }

  async function tick() {
    const now = Date.now()
    if (!leadership?.isLeader() || !diary.enabled || !automaticResponse.enabled || !deviceFloor.holdsFloor || now < retryAt)
      return
    const character = runtimeConfig.resolveStageCharacter()
    if (!character)
      return
    await run(async () => {
      const messages = await messagesOf(character.characterId, now)
      const day = diaryDayToWrite(messages, diary.covered[character.characterId], now)
      return day ? write(character, day, messages) : false
    })
  }

  /** Writes the entry of today now, and replaces the one that is there. Resolves to false when there is nothing to write. */
  async function writeToday() {
    const now = Date.now()
    const character = runtimeConfig.resolveStageCharacter()
    return run(async () => character ? write(character, diaryDayOf(now), await messagesOf(character.characterId, now)) : false)
  }

  const ticker = new Ticker(TICK_INTERVAL_MS, () => void tick())

  /** Starts the ticks while this renderer leads. Later calls do nothing. */
  function initialize(syncedPinia: Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'>) {
    if (leadership)
      return
    leadership = syncedPinia
    stopLeadershipListener = syncedPinia.onLeadershipChange((isLeader) => {
      if (isLeader)
        ticker.start()
      else
        ticker.stop()
    })
    if (syncedPinia.isLeader())
      ticker.start()
  }

  function dispose() {
    stopLeadershipListener?.()
    stopLeadershipListener = undefined
    ticker.stop()
    leadership = undefined
  }

  onScopeDispose(dispose)

  return {
    writing: computed(() => writing.value),
    lastError: computed(() => lastError.value),
    initialize,
    dispose,
    tick,
    writeToday,
  }
})

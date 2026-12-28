import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'
import type { RemoteStage } from '@proj-airi/stage-ui/stores/companion'

import type { PhonePresence, PhoneScreen, PhoneTask } from '../../shared/phone/live'
import type { LineContext } from './socket'

import { defineInvoke } from '@moeru/eventa'
import { Playback } from '@proj-airi/pipelines-audio'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useChatSessionStore } from '@proj-airi/stage-ui/stores/chat/session-store'
import { useChatStreamStore } from '@proj-airi/stage-ui/stores/chat/stream-store'
import { useCompanionStore } from '@proj-airi/stage-ui/stores/companion'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useHermesAgentStore } from '@proj-airi/stage-ui/stores/modules/hermes-agent'
import { useOwnerTypingStore } from '@proj-airi/stage-ui/stores/owner-typing'
import { useSettings } from '@proj-airi/stage-ui/stores/settings'
import { useVoiceStore } from '@proj-airi/stage-ui/stores/voice'
import { useIntervalFn, watchThrottled } from '@vueuse/core'
import { secondsToMilliseconds } from 'date-fns'
import { isEqual } from 'es-toolkit'
import { nanoid } from 'nanoid'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import * as v from 'valibot'

import { electronCompanionPutAway } from '../../shared/eventa/companion'
import { hermesTaskAnswer, hermesTaskList, hermesTaskStop } from '../../shared/eventa/hermes-agent'
import { phoneAnswerSchema, phoneAnswerTask, phoneCallCharacter, phoneChatChanged, phoneDecideApproval, phoneDecisionSchema, phoneDraftChanged, phoneMessageSchema, phonePresence, phonePresenceSchema, phoneScreenChanged, phoneSendMessage, phoneStopReply, phoneStopTask, phoneTaskSchema } from '../../shared/phone/live'
import { artistryToolReferences } from '../stores/tools'
import { usePhoneApprovals } from './approvals'
import { phoneChatLine, phoneChatLines } from './chat'
import { lastUsedSession } from './last-chat'
import { usePhoneListener } from './listener'
import { PhoneScene } from './scene'
import { defineLineHandler } from './socket'
import { PhoneSpeaker } from './speaker'

/** The page tells about itself every 10 seconds. After this silence, the phone is out of reach or asleep. */
const presenceTimeoutMs = secondsToMilliseconds(45)
const taskPollMs = secondsToMilliseconds(2)
/** A reply changes with each word. The phone needs a new text only a few times each second. */
const draftGapMs = 200
/** The report of a task can be long. The character tells the result in the chat too. */
const outputLimit = 4000

/**
 * Lets the page on the phone take part in the chat of this window.
 *
 * This window keeps the chat, the voice, and the tasks. The page shows them, and it can ask only what the handlers here
 * take. Call it in the setup of a component, because some stores need one.
 *
 * Returns the function that serves one line while the scope of its caller lives.
 */
export function usePhoneSessions(app: ReturnType<typeof useElectronEventaContext>['value']) {
  const chat = useChatStore()
  const chatSession = useChatSessionStore()
  const chatStream = useChatStreamStore()
  const companion = useCompanionStore()
  const cards = useAiriCardStore()
  const hearing = useHearingStore()
  const hermes = useHermesAgentStore()
  const ownerTyping = useOwnerTypingStore()
  const settings = useSettings()
  const voice = useVoiceStore()
  const listen = usePhoneListener()

  return function serve(line: LineContext, onTouch: (at: number) => void) {
    // --- Her body and voice on the phone

    const presence = shallowRef<PhonePresence>()
    const speaker = new PhoneSpeaker(line)
    const playback = new Playback(speaker)
    const scene = new PhoneScene(line)
    let silence: ReturnType<typeof setTimeout> | undefined

    const visible = computed(() => presence.value?.visible ?? false)
    const sounds = computed(() => presence.value?.sound ?? false)
    const stands = computed(() => presence.value?.scene ?? false)
    const stage = computed<RemoteStage | undefined>(() => visible.value
      ? { ...(stands.value ? { scene } : {}), ...(sounds.value ? { playback } : {}) }
      : undefined)
    watch(stage, next => companion.remote = next, { flush: 'sync' })
    onScopeDispose(() => {
      clearTimeout(silence)
      companion.remote = undefined
      speaker.close()
    })

    defineLineHandler(line, phonePresence, (input) => {
      const next = v.parse(phonePresenceSchema, input)
      presence.value = next
      onTouch(Date.now() - next.idleMs)
      if (next.typing)
        ownerTyping.report()
      clearTimeout(silence)
      silence = setTimeout(() => {
        presence.value = undefined
        speaker.endAll()
      }, presenceTimeoutMs)
    })

    /**
     * Opens the conversation that the owner used last, and brings its character. The owner can have talked on another
     * device since this window opened its conversation. While she is on the screen here, the window stays as it is.
     */
    async function openLastChat() {
      const last = lastUsedSession(Object.values(chatSession.sessionMetas), ({ sessionId }) => cards.cards.has(chatSession.characterMembersOf(sessionId)[0]))
      if (!last || last.sessionId === chatSession.activeSessionId)
        return
      const [characterId] = chatSession.characterMembersOf(last.sessionId)
      if (characterId !== cards.activeCardId)
        await cards.activateCard(characterId)
      await chatSession.setActiveSession(last.sessionId)
    }
    let opening = Promise.resolve()
    watch(() => visible.value && !companion.shown, (onPhone) => {
      if (onPhone)
        opening = openLastChat().catch(error => console.warn('[phone] The last conversation did not open:', error))
    })

    // --- What the page shows

    const tasks = shallowRef<PhoneTask[]>([])
    const listTasks = defineInvoke(app, hermesTaskList)
    async function readTasks() {
      if (!visible.value || !hermes.configured)
        return
      tasks.value = (await listTasks()).map(({ sessionId: _, output, ...task }) => ({
        ...task,
        ...(output === undefined ? {} : { output: output.length > outputLimit ? `${output.slice(0, outputLimit)}…` : output }),
      }))
    }
    function refreshTasks() {
      void readTasks().catch(error => console.warn('[phone] Failed to read the tasks of hermes:', error))
    }
    useIntervalFn(refreshTasks, taskPollMs)
    watch(visible, refreshTasks)

    const { approvals, decide } = usePhoneApprovals(app)
    const replying = computed(() => [...chat.activeTurns, ...voice.activeTurns].some(turn => turn.sessionId === chatSession.activeSessionId))
    const screen = computed<PhoneScreen>(() => ({
      place: companion.shown ? 'pc' : 'phone',
      characterName: cards.activeCard?.name?.trim() ?? '',
      modelId: settings.stageModelSelectedDisplayModel?.id,
      chatReady: chat.activeChatReady && !chat.activeChatArchived,
      hears: hearing.configured,
      replying: replying.value,
      thinking: chat.sending,
      tasks: tasks.value,
      approvals: approvals.value,
    }))
    let sentScreen: PhoneScreen | undefined
    watch(screen, (next) => {
      if (isEqual(next, sentScreen))
        return
      sentScreen = next
      void line.emit(phoneScreenChanged, next)
    }, { immediate: true })

    const draft = computed(() => phoneChatLine(chatStream.streamingMessage, 0))
    const lines = computed(() => phoneChatLines(chatSession.messages, draft.value && chatStream.streamingMessage.id))
    watch(() => JSON.stringify(lines.value), () => void line.emit(phoneChatChanged, { lines: lines.value }), { immediate: true })
    watchThrottled(() => draft.value && JSON.stringify(draft.value), () => void line.emit(phoneDraftChanged, { line: draft.value }), { throttle: draftGapMs, trailing: true, immediate: true })

    // --- What the owner asks on the phone

    async function stopReply(sessionId: string) {
      voice.interrupt(voice.activeTurns.filter(turn => turn.sessionId === sessionId), 'manual-session')
      for (const turn of chat.activeTurns.filter(turn => turn.sessionId === sessionId))
        await chat.cancelTurn(turn)
    }

    defineLineHandler(line, phoneSendMessage, async (input) => {
      const { text } = v.parse(phoneMessageSchema, input)
      await opening
      const sessionId = chatSession.activeSessionId
      const messageId = nanoid()
      companion.noteRemoteMessage(messageId)
      // A new message ends the reply before it, as in the chat of the PC.
      await stopReply(sessionId)
      await chat.submit({ sessionId, messageId, text, tools: artistryToolReferences })
    })
    listen(line, {
      sessionId: () => chatSession.activeSessionId,
      onStart: () => void stopReply(chatSession.activeSessionId).catch(error => console.warn('[phone] The reply did not stop:', error)),
      // She starts no small talk while the owner speaks.
      onSpeaking: () => ownerTyping.report(),
    })
    defineLineHandler(line, phoneStopReply, () => stopReply(chatSession.activeSessionId))
    defineLineHandler(line, phoneCallCharacter, () => defineInvoke(app, electronCompanionPutAway)())
    defineLineHandler(line, phoneStopTask, async (input) => {
      await defineInvoke(app, hermesTaskStop)(v.parse(phoneTaskSchema, input))
      refreshTasks()
    })
    defineLineHandler(line, phoneAnswerTask, async (input) => {
      await defineInvoke(app, hermesTaskAnswer)(v.parse(phoneAnswerSchema, input))
      refreshTasks()
    })
    defineLineHandler(line, phoneDecideApproval, async (input) => {
      const { id, approved } = v.parse(phoneDecisionSchema, input)
      await decide(id, approved)
    })
  }
}

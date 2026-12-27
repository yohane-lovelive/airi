<script setup lang="ts">
import type { TurnRef } from '@proj-airi/core-agent'
import type { Live2DLipSync, Live2DLipSyncOptions } from '@proj-airi/model-driver-lipsync'
import type { Profile } from '@proj-airi/model-driver-lipsync/shared/wlipsync'
import type { CaptionChannelEvent, PresenceBubbleState } from '@proj-airi/stage-shared'
import type { VrmInteractionTarget } from '@proj-airi/stage-ui-three'

import type { EmotionPayload } from '../../constants/emotions'
import type { MotionEntry } from '../../stores/motion-library'

import { defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom, sleep } from '@moeru/std'
import { BrowserPlayback } from '@proj-airi/audio/browser'
import { turnKey } from '@proj-airi/core-agent'
import { createLive2DLipSync } from '@proj-airi/model-driver-lipsync'
import { wlipsyncProfile } from '@proj-airi/model-driver-lipsync/shared/wlipsync'
import { normalizeActPayload, Playback, tokenAct } from '@proj-airi/pipelines-audio'
import { presenceBubbleIdle, presenceBubbleThinking } from '@proj-airi/stage-shared'
import { isBeatSyncSupported, listenBeatSyncBeatSignal } from '@proj-airi/stage-shared/beat-sync'
import { createLive2D, Live2DScene, useLive2dParams, useSettingsLive2d } from '@proj-airi/stage-ui-live2d'
import { MMDScene } from '@proj-airi/stage-ui-mmd'
import { SpineScene } from '@proj-airi/stage-ui-spine'
import { TachieScene } from '@proj-airi/stage-ui-tachie'
import { ThreeScene, useModelStore as useThreeModelStore } from '@proj-airi/stage-ui-three'
import { animations } from '@proj-airi/stage-ui-three/assets/vrm'
import { createQueue } from '@proj-airi/stream-kit'
import { Callout } from '@proj-airi/ui'
import { useBroadcastChannel, useEventListener, useTimestamp, watchDebounced } from '@vueuse/core'
// import { createTransformers } from '@xsai-transformers/embed'
// import embedWorkerURL from '@xsai-transformers/embed/worker?worker&url'
// import { embed } from '@xsai/embed'
import { nanoid } from 'nanoid'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onScopeDispose, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NoCharacterState from '../scenarios/characters/no-character-state.vue'
import StageAvatarModelDownload from './stage-avatar-model-download.vue'
import StageAvatarModelMissing from './stage-avatar-model-missing.vue'
import StageRenderError from './stage-render-error.vue'

import { useIdleLife } from '../../composables/idle-life'
import { useStageSidecarAttention } from '../../composables/stage-sidecar-attention'
import { useStageSidecarChat } from '../../composables/stage-sidecar-chat'
import { useStageSidecarFrames } from '../../composables/stage-sidecar-frames'
import { useStageSidecarScreen } from '../../composables/stage-sidecar-screen'
// import { useDuckDb } from '../../composables/use-duck-db'
import { Emotion, EMOTION_EmotionMotionName_value, EMOTION_VRMExpressionName_value, EmotionThinkMotionName } from '../../constants/emotions'
import { useLive2DStageMotionMagic } from '../../features/motions/live2d/use-live2d-stage-motion-magic'
import { createAvatarTouchAggregator } from '../../libs/avatar-touch/notify'
import { idleLifeMotion } from '../../libs/idle-life'
import { isOwnerTyping } from '../../libs/initiative/typing'
import { syncedRoles, usePiniaSynced } from '../../libs/pinia/synced-context'
import { getSpeechBusContext, speechOutputGetPlaybackState, speechOutputPlaybackStateChangedEvent } from '../../services/speech/bus'
import { useLlmStreamingControlStore } from '../../stores/ai/chat-llm/streaming-control'
import { useAudioContext, useSpeakingStore } from '../../stores/audio'
import { useBackgroundStore } from '../../stores/background'
import { useAvatarTouchStore } from '../../stores/character/avatar-touch'
import { useChatStore } from '../../stores/chat'
import { useCardRuntimeStore } from '../../stores/chat/card-runtime'
import { useChatSessionStore } from '../../stores/chat/session-store'
import { useChatStreamStore } from '../../stores/chat/stream-store'
import { useCompanionStore } from '../../stores/companion'
import { useDisplayModelsStore } from '../../stores/display-models'
import { useIdleLifeStore } from '../../stores/idle-life'
import { useInitiativeRunnerStore } from '../../stores/initiative-runner'
import { useSharedLive2DExpressionPreview } from '../../stores/live2d'
import { useMissionsStore } from '../../stores/missions'
import { useAiriCardStore } from '../../stores/modules/airi-card'
import { useSpeechStore } from '../../stores/modules/speech'
import { useMoodStore } from '../../stores/mood'
import { useMotionGenerationStore } from '../../stores/motion-generation'
import { useMotionLibraryStore } from '../../stores/motion-library'
import { useOwnerTypingStore } from '../../stores/owner-typing'
import { usePerceptionRunnerStore } from '../../stores/perception-runner'
import { useSettingsPresenceBubble } from '../../stores/presence-bubble'
import { useSettings } from '../../stores/settings'
import { useSettingsStageModel } from '../../stores/settings/stage-model'
import { useSpeechOutputControlStore } from '../../stores/speech-output-control'
import { useStageSidecarStore } from '../../stores/stage-sidecar'
import { useVoiceStore } from '../../stores/voice'
import { useVoiceMessagesStore } from '../../stores/voice-messages'

const props = withDefaults(defineProps<{
  cursorPosition?: { x: number, y: number }
  enableOrbitControls?: boolean
  paused?: boolean
  /**
   * Shows how to create a character when the device has none. A host whose chat panel already shows it passes
   * `false`, so the empty state does not appear twice.
   */
  noCharacterState?: boolean
}>(), {
  enableOrbitControls: true,
  paused: false,
  noCharacterState: true,
})

const emit = defineEmits<{
  error: [error: Error]
  /** The stage dropped a render error and starts a new load. */
  reset: []
  /** The active card has no model. The app opens the model settings. */
  selectAvatarModel: []
  /** The device has no character. The app opens the character settings, where the user creates or imports one. */
  manageCharacters: []
}>()
const componentState = defineModel<'pending' | 'loading' | 'mounted'>('state', { default: 'pending' })

// NOTICE: disabled together with the DuckDB start on mount below.
// const { getDb } = useDuckDb()
// const transformersProvider = createTransformers({ embedWorkerURL })

const vrmViewerRef = ref<InstanceType<typeof ThreeScene>>()
const live2dSceneRef = ref<InstanceType<typeof Live2DScene>>()
const spineSceneRef = ref<InstanceType<typeof SpineScene>>()
const tachieSceneRef = ref<InstanceType<typeof TachieScene>>()
const mmdSceneRef = ref<InstanceType<typeof MMDScene>>()

const { t } = useI18n()
const stageSidecar = useStageSidecarStore()
const settingsStore = useSettings()
const {
  stageModelRenderer,
  stageViewControlsEnabled,
  stageModelSelectedUrl,
  stageModelSelected,
  themeColorsHue,
  themeColorsHueDynamic,

} = storeToRefs(settingsStore)
const {
  live2dMotionDriver,
  live2dShadowEnabled,
  live2dMaxFps,
  live2dRenderScale,
} = storeToRefs(useSettingsLive2d())
useLive2DStageMotionMagic({
  active: () => stageModelRenderer.value === 'live2d' && live2dMotionDriver.value === 'magic' && !props.paused,
})
const {
  spinePremultipliedAlpha,
  spineDefaultMixDuration,
  spineIdleAnimationEnabled,
  spineMaxFps,
  spineRenderScale,
} = storeToRefs(settingsStore)
const { mouthOpenSize, nowSpeaking } = storeToRefs(useSpeakingStore())
/** `voicing` of `SpeechOutputPlaybackState` in the speech bus. The voice output below keeps it. */
const speechVoicing = shallowRef(false)
const disposePlaybackStateHandler = defineInvokeHandler(
  getSpeechBusContext(),
  speechOutputGetPlaybackState,
  () => ({ speaking: nowSpeaking.value, voicing: speechVoicing.value }),
)
// Emitted at once too, so a window that kept the state of a reloaded stage
// learns that the new stage voices nothing.
watch([nowSpeaking, speechVoicing], ([speaking, voicing]) => {
  getSpeechBusContext().emit(speechOutputPlaybackStateChangedEvent, { speaking, voicing })
}, { immediate: true })
const { audioContext } = useAudioContext()
const speechOutputControlStore = useSpeechOutputControlStore()
const { speechMuted, speechVolume } = storeToRefs(speechOutputControlStore)
const companion = useCompanionStore()
/** A character who is put away says nothing here, as with the mute switch. Her replies stay in the chat. */
const silent = computed(() => speechMuted.value || !companion.shown)
/** The device that she stands on instead of this one. */
const remoteStage = computed(() => companion.onRemote ? companion.remote : undefined)
/** What draws her now. Another device draws MMD models only. */
const shownRenderer = computed(() => remoteStage.value ? 'mmd' : stageModelRenderer.value)
const mmdBody = computed(() => remoteStage.value ? remoteStage.value.scene : mmdSceneRef.value)

/** The turns that sound on another device. The mute switch and the place of the character here do not stop them. */
const remoteTurns = new Set<string>()
/** Whether a turn makes no sound anywhere. */
function isSilent(turn: TurnRef) {
  return silent.value && !remoteTurns.has(turnKey(turn))
}
const lastVrmInteractionAt = new Map<VrmInteractionTarget, number>()
const VRM_INTERACTION_COOLDOWN_MS = 450

function getVrmInteractionExpression(target: VrmInteractionTarget) {
  if (target === 'head')
    return 'happy'
  if (target === 'leftFoot' || target === 'rightFoot')
    return 'relaxed'
  return 'surprised'
}

function onVRMInteract(target: VrmInteractionTarget) {
  const now = Date.now()
  const lastTriggeredAt = lastVrmInteractionAt.get(target) ?? 0
  if (now - lastTriggeredAt < VRM_INTERACTION_COOLDOWN_MS)
    return
  lastVrmInteractionAt.set(target, now)
  vrmViewerRef.value?.setExpression(getVrmInteractionExpression(target), 1)
}

const { onBeforeMessageComposed, onBeforeSend, onTokenLiteral, onTokenSpecial, onStreamEnd, onAssistantResponseEnd } = useChatStore()
// This context registers the hooks that speak a reply, so chat actions must run here.
const releaseSpeechPlayerRole = usePiniaSynced().addRole(syncedRoles.speechPlayer)
const cardRuntime = useCardRuntimeStore()
// A proposal of the character lives as long as its card. One that a restart left without its call goes. The chat runs
// the sweep where its turns run, because another context sees none of the calls that hold the cards.
void useChatStore().dropOrphanProposals()
const chatHookCleanups: Array<() => void> = []
// WORKAROUND: clear previous handlers on unmount to avoid duplicate calls when this component remounts.
//             We keep per-hook disposers instead of wiping the global chat hooks to play nicely with
//             cross-window broadcast wiring.

const live2dStore = useLive2dParams()
/** False for a moment while the scene mounts again. */
const sceneReady = ref(true)
/** The scene holds hundreds of megabytes, so it also unmounts while the character is put away. */
const showStage = computed(() => sceneReady.value && companion.shown)
const stageRenderError = shallowRef<Error>()
const viewUpdateCleanups: Array<() => void> = []

function handleStageRenderError(error: Error) {
  stageRenderError.value = error
  emit('error', error)
}

function reportStageRenderError(error: unknown) {
  console.error(error)
  handleStageRenderError(new Error(errorMessageFrom(error) ?? 'Failed to render stage'))
}

// Any reset clears the error the parent mirrors, so the loading surface can return
// while the new load runs. Every path that drops `stageRenderError` reports it here.
function clearStageRenderError() {
  stageRenderError.value = undefined
  emit('reset')
}

async function retryStageRenderer() {
  clearStageRenderError()
  sceneReady.value = false
  await nextTick()
  sceneReady.value = true
}

watch([stageModelRenderer, stageModelSelected, stageModelSelectedUrl], () => {
  clearStageRenderError()
})

// Caption + Presentation broadcast channels
const { post: postCaption } = useBroadcastChannel<CaptionChannelEvent, CaptionChannelEvent>({ name: 'airi-caption-overlay' })
const assistantCaption = ref('')

type PresentEvent
  = | { type: 'assistant-reset' }
    | { type: 'assistant-append', text: string }
const { post: postPresent } = useBroadcastChannel<PresentEvent, PresentEvent>({ name: 'airi-chat-present' })

viewUpdateCleanups.push(live2dStore.onShouldUpdateView(async () => {
  sceneReady.value = false
  await settingsStore.updateStageModel()
  setTimeout(() => {
    sceneReady.value = true
  }, 100)
}))

const audioAnalyser = ref<AnalyserNode>()
const lipSyncStarted = ref(false)
const lipSyncLoopId = ref<number>()
const live2dLipSync = ref<Live2DLipSync>()
const live2dLipSyncOptions: Live2DLipSyncOptions = { mouthUpdateIntervalMs: 50, mouthLerpWindowMs: 50 }
let playingCount = 0

function resetAssistantSpeechSurface(source: string) {
  if (playingCount === 0)
    nowSpeaking.value = false
  mouthOpenSize.value = 0
  assistantCaption.value = ''

  try {
    postCaption({ type: 'caption-assistant', text: '' })
  }
  catch (error) {
    console.warn(`[Stage] Failed to post caption reset for ${source} (channel may be closed)`, { error })
  }

  try {
    postPresent({ type: 'assistant-reset' })
  }
  catch (error) {
    console.warn(`[Stage] Failed to post present reset for ${source} (channel may be closed)`, { error })
  }
}

const { activeCardId: selectedCharacterId, activeCard, selectedAvatarModel, ready: cardsReady } = storeToRefs(useAiriCardStore())
const { stageModelUnavailable } = storeToRefs(useSettingsStageModel())
const { syncStatuses: displayModelSyncStatuses, downloadProgress: displayModelDownloadProgress } = storeToRefs(useDisplayModelsStore())
/** The model of the card comes from the account, and its file downloads now. */
const stageModelDownloading = computed(() => !!stageModelSelected.value && displayModelSyncStatuses.value[stageModelSelected.value] === 'downloading')
// Before the card store is ready, no card owns the Stage yet, so an empty Stage is not a missing model.
// `missing`: the card has no model. `unavailable`: this device cannot load the model of the card.
/** The model of the active card downloads from the account. It shows before the renderer knows the model. */
const showStageModelDownload = computed(() => cardsReady.value && !!activeCard.value && !!selectedAvatarModel.value && stageModelDownloading.value)
const avatarModelPrompt = computed<'missing' | 'unavailable' | undefined>(() => {
  if (showStageModelDownload.value)
    return undefined
  if (!cardsReady.value || stageModelRenderer.value !== 'disabled' || stageRenderError.value)
    return undefined
  // A device without characters shows how to create one, not a missing model.
  if (!activeCard.value)
    return undefined
  if (!selectedAvatarModel.value)
    return 'missing'
  return stageModelUnavailable.value ? 'unavailable' : undefined
})
const { sending: chatSending } = storeToRefs(useChatStore())
const { presenceOverride } = storeToRefs(useSettingsPresenceBubble())

// `sending` is raised before the request leaves and cleared once the send
// settles, which is the span the character has nothing to say yet.
//
// Unread stays at zero: nothing reports whether the chat window is showing, so
// there is no read cursor to count against.
const chatPresence = computed<PresenceBubbleState>(() => chatSending.value ? presenceBubbleThinking : presenceBubbleIdle)
const presenceBubble = computed<PresenceBubbleState>(() => presenceOverride.value ?? chatPresence.value)
const speechStore = useSpeechStore()
const chatSession = useChatSessionStore()
const backgroundStore = useBackgroundStore()
const { activeBackgroundUrl } = storeToRefs(backgroundStore)

const { currentMotion } = storeToRefs(useLive2dParams())
const live2d = createLive2D({
  controlPolicy: () => selectedAvatarModel.value?.type === 'live2d'
    ? selectedAvatarModel.value.config.controls
    : undefined,
})
useSharedLive2DExpressionPreview(live2d, selectedCharacterId, () => selectedAvatarModel.value?.id)

/**
 * `gestureSeconds`: a gesture of the motion library plays for the same marker. The expression lasts as long, and MMD
 * plays no mapped motion besides it.
 */
const emotionsQueue = createQueue<EmotionPayload & { gestureSeconds?: number }>({
  handlers: [
    async (ctx) => {
      if (shownRenderer.value === 'vrm') {
        // console.debug('VRM emotion anime: ', ctx.data)
        const value = EMOTION_VRMExpressionName_value[ctx.data.name]
        if (!value)
          return

        const holdMs = ctx.data.gestureSeconds ? ctx.data.gestureSeconds * 1000 : undefined
        await vrmViewerRef.value!.setExpression(value, ctx.data.intensity, holdMs)
      }
      else if (shownRenderer.value === 'live2d') {
        currentMotion.value = { group: EMOTION_EmotionMotionName_value[ctx.data.name] }
      }
      else if (shownRenderer.value === 'spine') {
        spineSceneRef.value?.setEmotion(ctx.data.name, ctx.data.intensity)
      }
      else if (shownRenderer.value === 'tachie') {
        tachieSceneRef.value?.setEmotion(ctx.data.name, ctx.data.intensity)
      }
      else if (shownRenderer.value === 'mmd') {
        const holdMs = ctx.data.gestureSeconds ? ctx.data.gestureSeconds * 1000 : undefined
        mmdBody.value?.setEmotion(ctx.data.name, ctx.data.intensity, !ctx.data.gestureSeconds, holdMs)
      }
      else if (shownRenderer.value === 'unity') {
        // The sidecar owns the tables of VRM and MMD models. An MMD model shows emotions that a VRM model has no
        // expression for, so the name must stay as it is here.
        stageSidecar.setExpression(ctx.data.name, ctx.data.intensity, ctx.data.gestureSeconds ? ctx.data.gestureSeconds * 1000 : undefined)
      }
    },
  ],
})

const streamingControl = useLlmStreamingControlStore()
const moods = useMoodStore()
const motionLibrary = useMotionLibraryStore()
const motionGeneration = useMotionGenerationStore()
// A generation waits for the end of a chat turn, so it does not slow the reply.
watch(chatSending, sending => motionGeneration.setBusy(sending), { immediate: true })

/** The clips of the motion library play on these renderers. */
const playsLibraryMotion = computed(() => shownRenderer.value === 'vrm' || shownRenderer.value === 'mmd' || shownRenderer.value === 'unity')

/** Until when a gesture of a line or of the owner plays. The silent life of the character waits for its end. */
let libraryGestureUntil = 0
/** Whether the gesture that plays now belongs to the silent life. */
let idleActionPlays = false

/**
 * Plays a clip of the motion library on a VRM or MMD model, or on a sidecar. Without an emotion in the marker, a VRM
 * model also plays the expression tracks of an imported clip.
 *
 * @returns whether the clip plays.
 */
async function playLibraryEntry(entry: MotionEntry, withExpressions: boolean) {
  const source = await motionLibrary.sourceOf(entry)
  if (!source)
    return false
  libraryGestureUntil = Date.now() + entry.duration * 1000
  idleActionPlays = false
  if (shownRenderer.value === 'unity')
    return await stageSidecar.playGesture(source)
  const played = shownRenderer.value === 'vrm'
    ? await vrmViewerRef.value?.playGesture(source, { withExpressions })
    : await mmdBody.value?.playGesture(source)
  return !!played
}

/**
 * Plays the gesture of the motion library that fits the free-text `motion` of an `ACT` marker.
 *
 * @returns the length of the gesture in seconds, or undefined when none plays.
 */
async function playLibraryGesture(motion: string, withExpressions: boolean) {
  await motionLibrary.ready()
  const entry = motionLibrary.choose(motion)
  if (!entry) {
    // Only the emotion plays now. The generated clip plays the next time that a marker asks for the motion.
    motionGeneration.request(motion)
    return undefined
  }
  if (!await playLibraryEntry(entry, withExpressions))
    return undefined
  void motionLibrary.recordUse(entry.id)
  return entry.duration
}

// A clip that the owner asked for plays when the generator gives it.
watch(() => motionGeneration.playRequest, async (request) => {
  await motionLibrary.ready()
  const entry = request && motionLibrary.entries.find(candidate => candidate.id === request.id)
  if (entry && playsLibraryMotion.value && await playLibraryEntry(entry, true))
    void motionLibrary.recordUse(entry.id)
})

// The preview of Settings plays here. It counts no use, because the owner, not the model, chose it.
watch(() => motionLibrary.previewRequest, (request) => {
  const entry = request && motionLibrary.entries.find(candidate => candidate.id === request.id)
  if (entry && playsLibraryMotion.value)
    void playLibraryEntry(entry, true)
})

function toStageEmotionPayload(payload: { name: string, intensity: number }): EmotionPayload | undefined {
  switch (payload.name) {
    case 'happy':
      return { name: Emotion.Happy, intensity: payload.intensity }
    case 'sad':
      return { name: Emotion.Sad, intensity: payload.intensity }
    case 'angry':
      return { name: Emotion.Angry, intensity: payload.intensity }
    case 'think':
      return { name: Emotion.Think, intensity: payload.intensity }
    case 'surprised':
      return { name: Emotion.Surprise, intensity: payload.intensity }
    case 'awkward':
      return { name: Emotion.Awkward, intensity: payload.intensity }
    case 'question':
      return { name: Emotion.Question, intensity: payload.intensity }
    case 'curious':
      return { name: Emotion.Curious, intensity: payload.intensity }
    case 'neutral':
      return { name: Emotion.Neutral, intensity: payload.intensity }
    default:
      return undefined
  }
}

chatHookCleanups.push(streamingControl.onSignal(async (signal) => {
  if (signal.type === 'act') {
    const act = normalizeActPayload(signal.payload)
    let explicitLive2DMotion = false
    // Her own lines tell how a talk goes, so their emotions move her mood.
    if (act.emotion)
      moods.feel(selectedCharacterId.value, { type: 'felt', emotion: act.emotion.name, intensity: act.emotion.intensity })
    let gestureSeconds: number | undefined

    if (act.motion && playsLibraryMotion.value)
      gestureSeconds = await playLibraryGesture(act.motion, !act.emotion)

    if (stageModelRenderer.value === 'live2d') {
      if (act.motion) {
        if (await live2d.motions.execute(act.motion))
          explicitLive2DMotion = true
      }

      if (act.expression === null) {
        await live2d.expressions.resetExecution()
      }
      else if (act.expression) {
        await live2d.expressions.execute(act.expression)
      }
    }

    if (act.emotion && !explicitLive2DMotion) {
      const emotion = toStageEmotionPayload(act.emotion)
      if (!emotion)
        return

      // eslint-disable-next-line no-console
      console.debug('emotion detected', emotion)
      emotionsQueue.enqueue({ ...emotion, gestureSeconds })
    }
    return
  }

  if (signal.type === 'delay') {
    // eslint-disable-next-line no-console
    console.debug('delay detected', signal.seconds)
    await sleep(signal.seconds * 1000)
  }
}))

// Play special token: plugin CALL, delay, or emotion.
/** Tells an ACT token, which moves the character, from the other special tokens of a reply. */
const actToken = tokenAct()

/**
 * Plays a special token of a reply or a card of the session `sessionId`. An emotion moves only the character that this
 * stage shows, so it plays only when that character is a member of the session. A chat of another character still
 * speaks here, and its other tokens still play.
 */
function playSpecialOfSession(special: string, sessionId: string, turnId?: string) {
  const stageCharacter = selectedCharacterId.value
  if (actToken.match(special) && (!stageCharacter || !chatSession.characterMembersOf(sessionId).includes(stageCharacter)))
    return
  void playSpecialToken(special, turnId ? { turnId } : undefined)
}

async function playSpecialToken(
  special: string,
  options?: {
    turnId?: string
    intentId?: string
    streamId?: string
  },
) {
  await streamingControl.dispatchWith(special, {
    turnId: options?.turnId,
    intentId: options?.intentId,
    streamId: options?.streamId,
  })
}
let disconnectLipSync: (() => void) | undefined
let disconnectAnalyser: (() => void) | undefined

const voice = useVoiceStore()
const avatarTouch = useAvatarTouchStore()
// A burst of touches on the avatar becomes one notification for the character.
// The avatar already plays its own reaction, so a skipped notification still shows the touch.
const avatarTouchAggregator = createAvatarTouchAggregator({
  onSummary: (summary) => {
    // A reply in progress keeps the floor. A notification reply would play over it.
    if (voice.activeTurns.length > 0)
      return
    void avatarTouch.notifyTouch(summary).catch(error => console.error('Avatar touch notification failed', error))
  },
})
// Lip sync and the spectrum analyser connect to the playback through voice output plugins.
// The playback connects them before this volume, so a low volume does not change the mouth or the analyser.
const speechDestination = audioContext.createGain()
speechDestination.connect(audioContext.destination)
/** Connects a renderer node, for example the VRM or MMD lip sync worklet, to the played speech. */
const connectSpeech = (node: AudioNode) => voice.connectSpeechNode(node)
const { bodyMotionEnabled } = storeToRefs(useThreeModelStore())
useStageSidecarFrames({
  active: () => stageModelRenderer.value === 'unity',
  audioContext,
  connectSpeech,
  isSpeaking: () => nowSpeaking.value,
  isThinking: () => presenceBubble.value.thinking,
  isBodyMotionEnabled: () => bodyMotionEnabled.value,
  send: frame => stageSidecar.sendFrame(frame),
})
// A commentary ends at its time limit, so the activity checks the clock each second.
const missionsStore = useMissionsStore()
const missionClock = useTimestamp({ interval: 1000 })
const isCommenting = () => missionsStore.commentaryAt(missionClock.value) !== undefined
const watchesVideo = () => Boolean(missionsStore.screenTalkAt(missionClock.value)?.values.video)
useStageSidecarAttention({
  active: () => stageModelRenderer.value === 'unity',
  isThinking: () => presenceBubble.value.thinking,
  isSpeaking: () => nowSpeaking.value,
  isCommenting,
  send: target => stageSidecar.setAttention(target),
  sendActivity: activity => stageSidecar.setActivity(activity),
})
// During a commentary, the game also shows on the monitor of the room.
const perceptionRunner = usePerceptionRunnerStore()
useStageSidecarScreen({
  active: () => stageModelRenderer.value === 'unity' && isCommenting(),
  subscribe: listener => perceptionRunner.onScreenFrame(listener),
  send: image => stageSidecar.sendScreen(image),
})
// While nobody talks, the character lives on: she stretches, reads, or sleeps, and notices when the owner leaves.
const idleLife = useIdleLifeStore()
const initiativeRunner = useInitiativeRunnerStore()
const ownerTyping = useOwnerTypingStore()
const voiceMessages = useVoiceMessagesStore()
const localScene = computed(() => {
  if (stageModelRenderer.value === 'vrm')
    return vrmViewerRef.value
  return stageModelRenderer.value === 'mmd' ? mmdSceneRef.value : undefined
})
/** The scene on this window or on the other device. */
const idleLifeScene = computed(() => {
  if (remoteStage.value)
    return remoteStage.value.scene
  return !props.paused && componentState.value === 'mounted' ? localScene.value : undefined
})
/** The mood of the character that the stage shows. The steps are large, so the face does not change each second. */
const stageMood = computed(() => Math.round(moods.moodOf(selectedCharacterId.value, new Date(missionClock.value)).feeling * 10) / 10)
// She keeps time with the music of the device, while Beat Sync listens. Her own voice is part of that sound.
if (isBeatSyncSupported()) {
  onScopeDispose(listenBeatSyncBeatSignal(() => {
    if (!nowSpeaking.value && !speechVoicing.value)
      localScene.value?.musicBeat()
  }))
}
// An MMD model keeps the face of a line until the next one. After the talk, it returns to the face of her mood.
const inTalk = computed(() => presenceBubble.value.thinking || nowSpeaking.value || speechVoicing.value)
watchDebounced(inTalk, (talking) => {
  if (!talking && shownRenderer.value === 'mmd')
    mmdBody.value?.setEmotion(Emotion.Neutral, 1, false)
}, { debounce: 4_000 })
// The scene of this window takes the mood as a prop. Another device gets each change.
watch([() => remoteStage.value?.scene, stageMood], ([scene, mood]) => scene?.setMood(mood), { immediate: true })
useIdleLife({
  active: () => idleLife.enabled && !!idleLifeScene.value,
  isBusy: () => presenceBubble.value.thinking || nowSpeaking.value || speechVoicing.value || voiceMessages.isRecording || voice.state?.phase === 'capturing'
    || isOwnerTyping(ownerTyping.typingUntil, missionClock.value) || isCommenting() || missionClock.value < libraryGestureUntil,
  pace: () => idleLife.pace,
  inner: () => ({ energy: initiativeRunner.state?.inner.energy ?? 1, mood: stageMood.value, watching: watchesVideo() }),
  presenceSource: () => idleLife.presenceSource,
  onScreenChange: listener => perceptionRunner.onEvents((events) => {
    if (events.some(event => event.type !== 'still'))
      listener()
  }),
  async play(action, seconds) {
    const motion = idleLifeMotion(action, seconds, Math.random)
    if (!motion || !await idleLifeScene.value?.playGesture({ kind: 'keys', id: motion.gesture.id, part: 'upper', gesture: motion.gesture }))
      return undefined
    idleActionPlays = true
    if (motion.emotion)
      emotionsQueue.enqueue({ ...motion.emotion, gestureSeconds: motion.gesture.duration })
    return motion.gesture.duration
  },
  stop() {
    // A gesture of a line can play by now, and it must go on.
    if (idleActionPlays)
      idleLifeScene.value?.stopGesture()
    idleActionPlays = false
  },
})
// The window of a sidecar can show the chat. The names are the ones of the chat history.
const { messages: chatMessages } = storeToRefs(chatSession)
const { streamingMessage } = storeToRefs(useChatStreamStore())
const chatNames = computed(() => ({
  assistant: activeCard.value?.name?.trim() || t('stage.chat.message.character-name.airi'),
  user: t('stage.chat.message.character-name.you'),
}))
useStageSidecarChat({
  active: () => stageModelRenderer.value === 'unity',
  messages: chatMessages,
  streamingMessage,
  names: chatNames,
  send: entries => stageSidecar.sendChat(entries),
})
// setTargetAtTime smooths slider drags into the gain, so volume changes do not click.
watch(speechVolume, (volume) => {
  speechDestination.gain.setTargetAtTime(volume, audioContext.currentTime, 0.05)
}, { immediate: true })
const playback = new Playback(new BrowserPlayback(audioContext, { destination: speechDestination }))

function resetSpeakingState() {
  nowSpeaking.value = false
  mouthOpenSize.value = 0
}

// A response leaves the active turns after its playback drains, or at once
// when it is canceled or interrupted.
watch(() => voice.activeTurns, (turns) => {
  if (turns.length === 0)
    speechVoicing.value = false
  const active = new Set(turns.map(turnKey))
  for (const key of remoteTurns) {
    if (!active.has(key))
      remoteTurns.delete(key)
  }
})

const cards = useAiriCardStore()
/** The speech provider and model of the character of the chat that this window shows. */
const shownChatSpeech = computed(() => {
  const [characterId] = chatSession.characterMembersOf(chatSession.activeSessionId)
  if (!cards.ready || !characterId || !cards.getCard(characterId))
    return undefined

  return cards.getModules(characterId).speech
})
// The speech store loads the voice catalog of its own selection only. A reply reads the language of
// its voice from the catalog of the character's provider, so load that catalog when it is another provider.
watch([() => shownChatSpeech.value?.provider, () => shownChatSpeech.value?.model], async ([provider, model]) => {
  if (provider)
    await speechStore.loadVoicesForCharacter(provider, model || undefined)
}, { immediate: true })

const disconnectVoiceOutput = voice.connectOutput((turn) => {
  const remote = companion.soundsRemotely(turn.turnId)
  // Without a player, the reply stays text.
  const player = remote ? companion.remote?.playback : silent.value ? undefined : playback
  if (remote && player)
    remoteTurns.add(turnKey(turn))
  const output = {
    playback: player ?? playback,
    onSpecial: (special: string) => playSpecialOfSession(special, turn.sessionId, turn.turnId),
    onPlaybackStart: ({ text }: { text: string }) => {
      playingCount += 1
      nowSpeaking.value = true
      // The captions and the chat windows of this device follow the sound that it makes.
      if (remote)
        return
      speechVoicing.value = true
      assistantCaption.value += ` ${text}`
      try {
        postCaption({ type: 'caption-assistant', text })
        postPresent({ type: 'assistant-append', text })
      }
      catch (error) {
        console.error('Speech presentation channel failed', error)
      }
    },
    onPlaybackEnd: () => {
      playingCount -= 1
      if (playingCount === 0)
        resetSpeakingState()
    },
  }
  if (!player)
    return { ...output, synthesize: async () => null }
  try {
    const [characterId] = chatSession.characterMembersOf(turn.sessionId)
    if (!characterId)
      throw new Error('The response session has no character')
    return speechStore.createOutput(turn, cards.getModules(characterId).speech, output, audioContext)
  }
  catch (error) {
    // Text replies remain available when optional speech output is not configured.
    console.error('Speech output is unavailable', error)
    return { ...output, synthesize: async () => null }
  }
}, playback)

function startLipSyncLoop() {
  if (lipSyncLoopId.value)
    return

  const tick = () => {
    if (!nowSpeaking.value || !live2dLipSync.value) {
      mouthOpenSize.value = 0
    }
    else {
      mouthOpenSize.value = live2dLipSync.value.getMouthOpen()
    }
    lipSyncLoopId.value = requestAnimationFrame(tick)
  }

  lipSyncLoopId.value = requestAnimationFrame(tick)
}

function stopLipSyncLoop() {
  if (lipSyncLoopId.value) {
    cancelAnimationFrame(lipSyncLoopId.value)
    lipSyncLoopId.value = undefined
  }

  mouthOpenSize.value = 0
}

function resetLive2dLipSync() {
  stopLipSyncLoop()

  disconnectLipSync?.()
  disconnectLipSync = undefined
  live2dLipSync.value = undefined
  lipSyncStarted.value = false
}

function syncLipSyncLoop() {
  if (stageModelRenderer.value === 'live2d' && !props.paused && lipSyncStarted.value) {
    startLipSyncLoop()
    return
  }

  stopLipSyncLoop()
}

async function setupLipSync() {
  if (stageModelRenderer.value !== 'live2d') {
    resetLive2dLipSync()
    return
  }

  if (lipSyncStarted.value)
    return

  try {
    const lipSync = await createLive2DLipSync(audioContext, wlipsyncProfile as Profile, live2dLipSyncOptions)
    live2dLipSync.value = lipSync
    disconnectLipSync = connectSpeech(lipSync.node)
    await audioContext.resume()
    lipSyncStarted.value = true
    syncLipSyncLoop()
  }
  catch (error) {
    resetLive2dLipSync()
    console.error('Failed to setup Live2D lip sync', error)
  }
}

function setupAnalyser() {
  if (!audioAnalyser.value) {
    audioAnalyser.value = audioContext.createAnalyser()
    disconnectAnalyser = connectSpeech(audioAnalyser.value)
  }
}

watch(silent, (nowSilent) => {
  if (nowSilent) {
    for (const turn of voice.activeTurns.filter(isSilent))
      voice.getSpeech(turn)?.cancel('Speech muted')
  }
})

// Only a reply that speaks drives speech and expression. Background work and scene replies never speak here.
function holdsVoice(context: { speaks?: boolean }) {
  return context.speaks ?? false
}

chatHookCleanups.push(onBeforeMessageComposed(async (_message, context) => {
  if (!holdsVoice(context))
    return
  voice.startResponse(context, { notice: context.message.role === 'user' && Boolean(context.message.notice) })
  if (context.sessionId === chatSession.activeSessionId)
    resetAssistantSpeechSurface('new-message')
  setupAnalyser()
  await setupLipSync()
}))

chatHookCleanups.push(onBeforeSend(async (_message, context) => {
  if (holdsVoice(context))
    currentMotion.value = { group: EmotionThinkMotionName }
}))

chatHookCleanups.push(onTokenLiteral(async (literal, context) => {
  if (holdsVoice(context) && !isSilent(context))
    await voice.getSpeech(context)?.write(literal)
}))

chatHookCleanups.push(onTokenSpecial(async (special, context) => {
  if (!holdsVoice(context))
    return
  if (isSilent(context))
    await playSpecialToken(special, { turnId: context.turnId })
  else
    voice.getSpeech(context)?.special(special)
}))

chatHookCleanups.push(onStreamEnd(async (context) => {
  void voice.finishResponse(context).catch(error => console.error('Speech response completion failed', error))
}))

chatHookCleanups.push(onAssistantResponseEnd(async (_message, context) => {
  if (!holdsVoice(context))
    return
  void voice.finishResponse(context).catch(error => console.error('Speech response completion failed', error))
}))

// A card plays an emotion and a line on the character as a reply does. The line plays as a notice: it waits for the
// reply that the character says now, and does not stop it. No chat turn holds the line, so its interruption only stops
// the playback.
chatHookCleanups.push(cardRuntime.onAct(({ sessionId, emotion, line }) => {
  const token = emotion ? `<|ACT ${JSON.stringify({ emotion: { name: emotion, intensity: 1 } })}|>` : undefined
  if (!line || (silent.value && !remoteStage.value?.playback)) {
    if (token)
      playSpecialOfSession(token, sessionId)
    return
  }
  void (async () => {
    const turn = { sessionId, turnId: nanoid() }
    voice.startResponse(turn, { notice: true, recorded: false })
    try {
      setupAnalyser()
      await setupLipSync()
      const speech = voice.getSpeech(turn)
      if (token)
        speech?.special(token)
      await speech?.write(line)
    }
    finally {
      await voice.finishResponse(turn)
    }
  })().catch(error => console.error('[card] The line of a card did not play:', errorMessageFrom(error)))
}))

// Resume audio context on first user interaction (browser requirement)
let audioContextResumed = false
function resumeAudioContextOnInteraction() {
  if (audioContextResumed || !audioContext)
    return
  audioContextResumed = true
  audioContext.resume().catch(() => {
    // Ignore errors - audio context will be resumed when needed
  })
}

// The listeners close over this setup scope, so a listener that outlives the
// stage keeps the whole unmounted stage alive, including its WebGL canvas.
// `useEventListener` removes them on unmount if no interaction came first.
useEventListener(['click', 'touchstart', 'keydown'], resumeAudioContextOnInteraction, { once: true, passive: true })

// NOTICE:
// DuckDB stays off until a separate layer owns it. Nothing reads it yet,
// and its WebAssembly worker kept 320-390 MB of memory in iOS Safari.
// Restore when a feature uses DuckDB.
// onMounted(async () => {
//   await getDb()
// })

watch([stageModelRenderer, () => props.paused], ([renderer]) => {
  if (renderer === 'godot' || renderer === 'unity') {
    componentState.value = 'mounted'
  }

  if (renderer !== 'live2d') {
    resetLive2dLipSync()
    return
  }

  syncLipSyncLoop()
}, { immediate: true })

function canvasElement() {
  if (stageModelRenderer.value === 'live2d')
    return live2dSceneRef.value?.canvasElement()

  else if (stageModelRenderer.value === 'vrm')
    return vrmViewerRef.value?.canvasElement()

  else if (stageModelRenderer.value === 'spine')
    return spineSceneRef.value?.canvasElement()

  else if (stageModelRenderer.value === 'tachie')
    return tachieSceneRef.value?.canvasElement()

  else if (stageModelRenderer.value === 'mmd')
    return mmdSceneRef.value?.canvasElement()
}

function readRenderTargetRegionAtClientPoint(clientX: number, clientY: number, radius: number) {
  if (stageModelRenderer.value !== 'vrm')
    return null

  return vrmViewerRef.value?.readRenderTargetRegionAtClientPoint?.(clientX, clientY, radius) ?? null
}

async function captureCharacterFrame() {
  if (stageModelRenderer.value === 'live2d')
    return live2dSceneRef.value?.captureFrame()
  if (stageModelRenderer.value === 'vrm')
    return vrmViewerRef.value?.captureFrame()
  if (stageModelRenderer.value === 'spine')
    return spineSceneRef.value?.captureFrame()
  if (stageModelRenderer.value === 'tachie')
    return tachieSceneRef.value?.captureFrame()
  if (stageModelRenderer.value === 'mmd')
    return mmdSceneRef.value?.captureFrame()
}

onUnmounted(() => {
  avatarTouchAggregator.dispose()
  live2d.dispose()
  disposePlaybackStateHandler()
  resetLive2dLipSync()
  disconnectAnalyser?.()
  chatHookCleanups.forEach(dispose => dispose?.())
  viewUpdateCleanups.forEach(dispose => dispose?.())
  disconnectVoiceOutput()
  releaseSpeechPlayerRole()
  speechDestination.disconnect()
})

defineExpose({
  canvasElement,
  /**
   * The frame already carries the scene: every renderer paints it into the canvas it
   * draws to, so what comes back is the whole picture.
   */
  captureFrame: captureCharacterFrame,
  readRenderTargetRegionAtClientPoint,
  setExpression: async (expression: string, intensity = 1) => {
    if (stageModelRenderer.value === 'vrm') {
      await vrmViewerRef.value?.setExpression(expression, intensity)
    }
    else if (stageModelRenderer.value === 'unity') {
      stageSidecar.setExpression(expression, intensity)
    }
  },
})
</script>

<template>
  <div relative h-full w-full>
    <div relative h-full w-full>
      <Live2DScene
        v-if="stageModelRenderer === 'live2d' && showStage"
        ref="live2dSceneRef"
        v-model:state="componentState"
        :context="live2d"
        :presence="presenceBubble"
        min-w="50% <lg:full"
        h-full w-full flex-1
        :model-src="stageModelSelectedUrl"
        :model-id="stageModelSelected"
        :background-url="activeBackgroundUrl"
        :cursor-position="cursorPosition"
        :mouth-open-size="mouthOpenSize"
        :now-speaking="nowSpeaking"
        :paused="paused"
        :theme-colors-hue="themeColorsHue"
        :theme-colors-hue-dynamic="themeColorsHueDynamic"
        :live2d-shadow-enabled="live2dShadowEnabled"
        :live2d-max-fps="live2dMaxFps"
        :live2d-render-scale="live2dRenderScale"
        @error="handleStageRenderError"
        @touch="avatarTouchAggregator.record"
      />
      <ThreeScene
        v-if="stageModelRenderer === 'vrm' && showStage"
        ref="vrmViewerRef"
        v-model:state="componentState"
        :presence="presenceBubble"
        :mood="stageMood"
        :background-url="activeBackgroundUrl"
        min-w="50% <lg:full" h-full w-full flex-1
        :model-id="stageModelSelected"
        :model-src="stageModelSelectedUrl"
        :cursor-position="cursorPosition"
        :idle-animation="animations.idleLoop.toString()"
        :paused="paused"
        :show-axes="stageViewControlsEnabled"
        :enable-orbit-controls="props.enableOrbitControls"
        :audio-context="audioContext"
        :connect-speech="connectSpeech"
        :speech-active="nowSpeaking"
        @error="reportStageRenderError"
        @vrm-interact="onVRMInteract"
      />
      <SpineScene
        v-if="stageModelRenderer === 'spine' && showStage"
        ref="spineSceneRef"
        v-model:state="componentState"
        :background-url="activeBackgroundUrl"
        min-w="50% <lg:full"
        h-full w-full flex-1
        :model-src="stageModelSelectedUrl"
        :model-id="stageModelSelected"
        :paused="paused"
        :premultiplied-alpha="spinePremultipliedAlpha"
        :default-mix-duration="spineDefaultMixDuration"
        :idle-animation-enabled="spineIdleAnimationEnabled"
        :max-fps="spineMaxFps"
        :render-scale="spineRenderScale"
        @error="reportStageRenderError"
      />
      <TachieScene
        v-if="stageModelRenderer === 'tachie' && showStage"
        ref="tachieSceneRef"
        v-model:state="componentState"
        :background-url="activeBackgroundUrl"
        min-w="50% <lg:full"
        h-full w-full flex-1
        :model-src="stageModelSelectedUrl"
        :model-id="stageModelSelected"
        :paused="paused"
        :theme-colors-hue="themeColorsHue"
        :theme-colors-hue-dynamic="themeColorsHueDynamic"
        @error="reportStageRenderError"
      />
      <MMDScene
        v-if="stageModelRenderer === 'mmd' && showStage"
        ref="mmdSceneRef"
        v-model:state="componentState"
        :background-url="activeBackgroundUrl"
        min-w="50% <lg:full"
        h-full w-full flex-1
        :model-src="stageModelSelectedUrl"
        :model-id="stageModelSelected"
        :paused="paused"
        :cursor-position="cursorPosition"
        :enable-orbit-controls="props.enableOrbitControls"
        :audio-context="audioContext"
        :connect-speech="connectSpeech"
        :default-idle-animation-url="animations.idleLoop.toString()"
        :thinking="presenceBubble.thinking"
        :mood="stageMood"
        @error="reportStageRenderError"
      />
      <div
        v-if="stageModelRenderer === 'godot'"
        :class="[
          'h-full w-full',
          'flex items-center justify-center',
          'px-4 py-6',
        ]"
      >
        <div
          :class="[
            'w-96 max-w-full',
            'min-h-32',
            'flex items-center justify-center',
          ]"
        >
          <Callout label="Godot Stage (Experimental)">
            <p>Godot Stage (experimental) is running...</p>
          </Callout>
        </div>
      </div>
      <div
        v-if="stageModelRenderer === 'unity'"
        :class="[
          'h-full w-full',
          'flex items-center justify-center',
          'px-4 py-6',
        ]"
      >
        <div
          :class="[
            'w-96 max-w-full',
            'min-h-32',
            'flex items-center justify-center',
          ]"
        >
          <Callout :label="t('stage.unity-stage.title')">
            <p>{{ t('stage.unity-stage.running') }}</p>
          </Callout>
        </div>
      </div>

      <div
        v-if="props.noCharacterState && cardsReady && !activeCard && !stageRenderError"
        :class="['absolute inset-0 flex items-center justify-center p-4']"
      >
        <NoCharacterState
          :class="['rounded-2xl', 'bg-white/90 dark:bg-neutral-900/90']"
          @manage="emit('manageCharacters')"
        />
      </div>
      <!-- A temporary part: it fades in over the Stage and fades out as the model loads under it. -->
      <Transition
        enter-active-class="transition-[opacity,transform] duration-250 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 scale-96"
        leave-active-class="transition-opacity duration-250 ease-linear motion-reduce:transition-none"
        leave-to-class="opacity-0"
      >
        <StageAvatarModelDownload
          v-if="showStageModelDownload"
          :name="activeCard?.name ?? ''"
          :progress="displayModelDownloadProgress[stageModelSelected]"
        />
      </Transition>
      <StageAvatarModelMissing
        v-if="avatarModelPrompt"
        :reason="avatarModelPrompt"
        :name="activeCard?.name ?? ''"
        @select="emit('selectAvatarModel')"
      />
      <StageRenderError
        v-if="stageRenderError"
        :error="stageRenderError"
        :renderer="stageModelRenderer === 'live2d' ? 'Live2D' : stageModelRenderer ?? 'Model'"
        :model-id="stageModelSelected"
        @retry="retryStageRenderer"
      />
    </div>
  </div>
</template>

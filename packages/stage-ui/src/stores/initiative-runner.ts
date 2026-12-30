import type { ChatAttachment, InitiativeDecision, InitiativeEvent, InitiativeHost, InitiativeRhythm, InitiativeScreenContext, InitiativeState, InitiativeTime, InitiativeWaitReason, LineAngle, MissionInstance, RosterWatch, ScreenFocus, SpeechType, TalkSegment, TimelineNote, TopicSeed } from '@proj-airi/core-agent'
import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import type { OwnerPresence, OwnerPresenceSource } from '../libs/initiative/presence'
import type { CapturedFrame } from '../libs/perception/frame-ring'
import type { ScreenLookResult } from '../libs/perception/screen-look'
import type { MemoryEntry } from '../types/memory'

import { errorMessageFrom } from '@moeru/std'
import {
  advanceTalkSegment,
  calendarTopicSeeds,
  CAST_READ_END_MARKER,
  castReadNoticeText,
  createInitiativeState,
  currentTopicThread,
  decideInitiative,
  decideInterruption,
  drawLineAngle,
  drawLineLength,
  drawScreenFocus,
  EMPTY_ROSTER_WATCH,
  initiativeEndMarker,
  initiativeNoticeText,
  initiativeReadout,
  initiativeTimeFrom,
  observeInitiative,
  observeRosterLook,
  pickTopicSeeds,
  RECENT_ANGLE_COUNT,
  RECENT_FOCUS_COUNT,
  requestRhythmTurn,
  resolveInitiativeOptions,
  SCREEN_GATE,
  standingTopicSeeds,
  startRosterRead,
  startTalkSegment,
  TOPIC_LIMITS,
  topicOf,
  topicVariety,
} from '@proj-airi/core-agent'
import { COMMENTARY_FRAME_POLICY, sceneAnchorAt } from '@proj-airi/stage-shared/perception'
import { useTimeoutFn } from '@vueuse/core'
import { sample } from 'es-toolkit'
import { nanoid } from 'nanoid'
import { defineStore, storeToRefs } from 'pinia'
import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'

import { extractMessageText } from '../libs/chat-sync/wire-message'
import { INITIATIVE_SOURCE, initiativeConversationFacts, initiativeEventOf } from '../libs/initiative/conversation'
import { isWatching, markAway, observePresence, observeWatching, OWNER_PRESENCE_LIMITS, shouldGreet } from '../libs/initiative/presence'
import { TopicVectors } from '../libs/initiative/topic-vectors'
import { initiativeTopicLines, memoryTopicSeeds, screenTopicSeeds } from '../libs/initiative/topics'
import { isOwnerTyping } from '../libs/initiative/typing'
import { gameAccounts, isGameAccount, MEMORY_INDEX_LIMIT, MEMORY_INDEX_LIMIT_WITH_RECALL } from '../libs/memory-index'
import { eventPressureFactor, IMAGE_BUDGET_LIMITS } from '../libs/perception/image-budget'
import { ScreenLook } from '../libs/perception/screen-look'
import { buildScreenTurn, imageAttachment } from '../libs/perception/screen-turn'
import { Ticker } from '../workers/ticker'
import { useLLM } from './ai/chat-llm/llm'
import { useSpeakingStore } from './audio'
import { useAutomaticResponseStore } from './automatic-response'
import { useChatStore } from './chat'
import { useChatSessionStore } from './chat/session-store'
import { useCompanionStore } from './companion'
import { useDecisionModelStore } from './decision-model'
import { useDeviceFloorStore } from './device-floor'
import { useDiaryStore } from './diary'
import { useInitiativeStore } from './initiative'
import { useInitiativeInspectorStore } from './initiative-inspector'
import { useIntentionsStore } from './intentions'
import { useMemoryStore } from './memory'
import { useMemoryRecallStore } from './memory-recall'
import { useMemorySyncStore } from './memory-sync'
import { useMissionsStore } from './missions'
import { useWebSearchStore } from './modules/web-search'
import { useMoodStore } from './mood'
import { useOwnerTypingStore } from './owner-typing'
import { usePerceptionStore } from './perception'
import { usePerceptionRunnerStore } from './perception-runner'
import { useSpeechOutputControlStore } from './speech-output-control'
import { useTimelineStore } from './timeline'
import { useVoiceStore } from './voice'
import { useVoiceMessagesStore } from './voice-messages'

/** The policy decides once each second. The drive changes slowly, so a finer check adds nothing. */
const TICK_INTERVAL_MS = 1_000

const DAY_MS = 24 * 60 * 60_000
/** A mission change counts as a timeline note only when it happened this recently. */
const MISSION_NOTE_WINDOW_MS = 60_000
/** The first turn with the screen treats the frames of this time as news. */
const FIRST_SCREEN_TURN_LOOKBACK_MS = 60_000

/** The note that the timeline gets when a mission starts or ends. */
function missionNote(mission: MissionInstance, change: 'started' | 'ended') {
  switch (mission.template) {
    case 'small-talk':
      return `Mission ${change}: small talk (${mission.values.minutes} min)`
    case 'commentary':
      return `Mission ${change}: commentary on ${mission.values.app}`
    case 'screen-talk':
      return `Mission ${change}: screen talk while seeing ${mission.values.app}`
    case 'watch':
      return `Mission ${change}: watch "${mission.values.condition}" in ${mission.values.app}`
    case 'reminder':
      return `Mission ${change}: reminder "${mission.values.text}"`
  }
}

/** A phone that locks, or that changes its network, is back in this time. The small talk on it then goes on. */
const REMOTE_RETURN_MS = 60_000

/** The recent autonomous turns that the runner remembers, so it interrupts only its own speech. */
const RECENT_TURN_COUNT = 5

/** Gates that hold for longer than a pending rhythm turn waits. A greeting or a welcome back then never starts. */
const LASTING_WAIT_REASONS: readonly InitiativeWaitReason[] = ['quiet-hours', 'owner-quiet', 'daily-budget']

/**
 * Runs autonomous speech on the renderer leader: the character starts to talk without an owner message.
 *
 * State model:
 * - The policy state of `@proj-airi/core-agent` lives here, in memory only. A restart or a new leader starts rested and
 *   not bored. Turning the feature off drops the state.
 * - Each tick asks `decideInitiative`. On a turn, a transient notice goes to the conversation that the owner has open.
 *   History keeps the reply only, so silent turns leave no trace.
 * - Stored messages of that conversation feed the policy: an owner message, and a reply that no autonomous turn started.
 * - Topics flow. The model ends each line with a topic label, and the reply keeps it. Each drive turn reads the lines
 *   of recent days: the current thread and its heat, and a few seeds from the memory index and the calendar that are
 *   far from the recent topics. A seed that a spoken turn offered rests for six hours. A cold thread asks the model
 *   for a new topic.
 * - Small talk that the owner asked for makes the idle pace faster, and the situation block names it. When the owner
 *   leaves, the runner ends the small talk.
 * - Screen perception feeds the drive: each screen event adds pressure by its salience, less when the image budget
 *   runs low. A drive turn while perception runs attaches the frames that `fresh-keyframes` picks, inside the image
 *   budget. The notice keeps them out of history, so they never reach the disk.
 * - While perception runs, code writes timeline notes: app switches, owner messages, and mission starts and ends. A
 *   drive turn with the screen gives the timeline of the conversation to the model, which adds notes with markers.
 * - Commentary that the owner asked for switches the policy to its commentary mode, with a pace that follows the screen
 *   activity. The perception runner then captures the window of its app, and it follows the next window of the app.
 *   When no window of the app is open for 5 minutes, the commentary ends.
 *   A very large screen event interrupts the commentary line that plays: the sentence ends first, or the largest events
 *   cut it at once. The timeline notes the cut line.
 * - While a commentary watches its window and the owner set up the decision model, the runner looks at the screen each
 *   2 seconds. A look that finds a roster screen starts a cast read: a turn without speech that writes who takes part
 *   to the timeline. The look also asks whether to react. That answer starts no turn yet.
 * - The open intentions add drive, and the situation block lists them. The owner's temporary changes, for example a
 *   quiet time, change the options at each tick.
 * - While a window watches the inspector, each tick publishes a readout of the policy to it.
 * - The daily rhythm adds two turns that the drive does not start. At app start, a conversation quiet for hours gets a
 *   greeting. When the owner comes back after time away, the character welcomes the owner back. The presence source of
 *   the app tells when the owner left and came back. A rhythm turn that the gates hold for two minutes is dropped.
 * - Owner input wins. The owner types in a chat input of any window, speaks, or queues a message. Then no turn starts,
 *   and a turn in flight is cancelled and closes as `dropped`. A dropped turn keeps its drive, so the character speaks
 *   again with fresh context once the owner stops.
 * - The switch for automatic responses pauses all of it. The turn in flight ends, and no look or turn starts. The turns
 *   of today still count afterwards, so the switch does not refill the daily budget.
 *
 * Use when:
 * - An app starts its renderer. Call `initialize` once with the synced Pinia runtime.
 */
export const useInitiativeRunnerStore = defineStore('initiative-runner', () => {
  const initiative = useInitiativeStore()
  const automaticResponse = useAutomaticResponseStore()
  const companion = useCompanionStore()
  const webSearch = useWebSearchStore()
  const intentions = useIntentionsStore()
  const chat = useChatStore()
  const chatSession = useChatSessionStore()
  const speaking = useSpeakingStore()
  const voice = useVoiceStore()
  const voiceMessages = useVoiceMessagesStore()
  const ownerTyping = useOwnerTypingStore()
  const inspector = useInitiativeInspectorStore()
  const memory = useMemoryStore()
  const memorySync = useMemorySyncStore()
  const deviceFloor = useDeviceFloorStore()
  const memoryRecall = useMemoryRecallStore()
  const missions = useMissionsStore()
  const moods = useMoodStore()
  const diary = useDiaryStore()
  const perception = usePerceptionStore()
  const perceptionRunner = usePerceptionRunnerStore()
  const timeline = useTimelineStore()
  const speechControl = useSpeechOutputControlStore()
  // Topic labels and seeds compare by meaning while the memory sync is active, and by character pairs otherwise.
  const topicVectors = new TopicVectors({
    embed: (texts, signal) => memoryRecall.embedTexts(texts, signal),
    // One small PC can run the voice and the memory server, and then a computation delays the next sentence.
    busy: () => speaking.nowSpeaking || speechControl.activeTurns.length > 0,
  })
  const decisionModel = useDecisionModelStore()
  const screenLook = new ScreenLook((input, questions, signal) => decisionModel.decide(input, questions, signal))
  /** What the looks know about a roster screen. See `observeRosterLook`. */
  let rosterWatch: RosterWatch = EMPTY_ROSTER_WATCH
  /** The last look of the screen, for an inspector. */
  const lastLook = shallowRef<ScreenLookResult>()
  /** The newest autonomous turns, so an interruption stops only speech that this runner started. */
  const recentTurnIds: string[] = []
  /** The largest screen salience since the last turn started, and the one that the current line answers. */
  let salienceSinceTurn = 0
  let lineSalience = 0
  let lastInterruptAt: number | undefined
  const { activeSessionId } = storeToRefs(chatSession)

  /** The policy state. Undefined while the feature is off or this renderer does not lead. */
  const state = shallowRef<InitiativeState>()
  /** The turns of the day when the owner paused automatic responses. The next state goes on from them. */
  let pausedBudget: InitiativeState['budget'] | undefined
  /** The autonomous turn in flight. The policy holds one turn at most. */
  let running: { sessionId: string, turnId: string, dropped: boolean } | undefined
  /** Whether a turn that the policy started still prepares its notice. A cast read waits for it. */
  let preparingTurn = false
  const ticker = new Ticker(TICK_INTERVAL_MS, tick)
  const lookTicker = new Ticker(SCREEN_GATE.stepMs, () => void lookAtScreen())
  let leadership: SyncedPiniaRuntime | undefined
  let stopLeadershipListener: (() => void) | undefined
  let presenceSource: OwnerPresenceSource | undefined
  let stopAwayListener: (() => void) | undefined
  /** Whether the owner is away now. The leader reads the presence source to keep it. */
  const presence = shallowRef<OwnerPresence>({})
  let lastPresenceReadAt = 0
  /** The time of the owner's last input, as the last reading told it. Undefined without a presence source. */
  let lastInputAt: number | undefined
  /** Since when the owner watches something that plays. See `observeWatching`. */
  let watchingSince: number | undefined
  /** When they last watched a video together. The owner gives no input then, and is there. */
  let watchedAt = 0
  /** Whether this runner checked the greeting of this app start. It greets once at most. */
  let greetingChecked = false
  /** A greeting or a welcome back that waits for the gates. */
  let pendingRhythm: { rhythm: InitiativeRhythm, until: number, awayMs?: number } | undefined
  /** The last greeting or welcome back that started, for the inspector and the gap between them. */
  const lastRhythm = shallowRef<{ rhythm: InitiativeRhythm, at: number }>()
  /** The hinted speech types of today's spoken turns, for the variety in the inspector. It is runtime state only. */
  let spokenTypes: { day: string, types: SpeechType[] } = { day: '', types: [] }
  /** The seeds of the last drive turn, for the inspector. */
  let lastSeeds: TopicSeed[] = []
  /** When a spoken turn last offered each seed. A seed rests for a while after that. It is runtime state only. */
  const seedOfferedAt = new Map<string, number>()
  /** The memories that `recall` turns brought up, by id. They rest as long as seeds, so one memory does not come back each turn. */
  const recalledMemoryAt = new Map<string, number>()
  /** The ways of talking of the last lines, newest last. It is runtime state only. */
  let recentAngles: LineAngle[] = []
  /** Where the last lines of a commentary looked, newest last. It is runtime state only. */
  let recentFocuses: ScreenFocus[] = []
  /** The topic of the solo talk that runs now. It is runtime state only. */
  let talkSegment: TalkSegment | undefined
  /** The memory of the last `recall` turn, for the inspector. */
  let lastRecalledMemory: string | undefined
  /** When the last turn with the screen started. Later frames and events are news to the model. */
  let lastScreenTurnAt: number | undefined
  /** The anchor frame of the current scene. The runner keeps it, because the ring drops frames after a minute. */
  let sceneAnchor: CapturedFrame | undefined

  const ownerSpeaking = computed(() => voiceMessages.isRecording || voice.state?.phase === 'capturing')
  const activeMessages = computed(() => chatSession.getSessionMessagesIfLoaded(activeSessionId.value))

  /** The small talk that runs at `now`. Missions that are off run no small talk. */
  function smallTalkAt(now: number) {
    return missions.enabled ? missions.smallTalkAt(now) : undefined
  }

  /** The commentary that runs at `now`. Missions that are off run no commentary. */
  function commentaryAt(now: number) {
    return missions.enabled ? missions.commentaryAt(now) : undefined
  }

  /** The screen talk that runs at `now`. Missions that are off run no screen talk. */
  function screenTalkAt(now: number) {
    return missions.enabled ? missions.screenTalkAt(now) : undefined
  }

  /**
   * The options at `now`. The owner's temporary changes and the foreground missions end on their own, so each call
   * reads them again. Commentary paces itself by the screen activity. Screen talk keeps the pace of small talk, and a
   * video together goes slower.
   */
  function optionsAt(now: number) {
    const commentary = commentaryAt(now)
    return resolveInitiativeOptions(initiative.settingsAt(now, {
      smallTalk: Boolean(smallTalkAt(now) || screenTalkAt(now)),
      solo: Boolean(smallTalkAt(now)?.values.solo),
      video: Boolean(screenTalkAt(now)?.values.video),
      ...(commentary ? { commentaryActivity: perceptionRunner.activity() } : {}),
    }))
  }

  function host(now: number): InitiativeHost {
    return {
      ownerActive: ownerSpeaking.value || isOwnerTyping(ownerTyping.typingUntil, now),
      speechPlaying: speaking.nowSpeaking,
      // A cast read counts from its start, before the chat store knows its request.
      turnRunning: chat.sending || chat.activeTurns.length > 0 || Boolean(running),
      intentions: intentions.openAt(now).length,
      mood: moods.moodOf(chat.personaOf(activeSessionId.value), new Date(now)).feeling,
      // Without a frame, a commentary makes up what it cannot see. So an empty image budget counts like a hidden window.
      commentaryBlind: Boolean(commentaryAt(now)) && (!perceptionRunner.targetInView() || perception.budgetAt(now, true).remaining <= 0),
      // An owner who watches a film gives no input for long, and still sits there.
      ownerAway: presence.value.awaySince !== undefined && !isWatching(watchingSince, now),
      ownerBusy: lastInputAt !== undefined && now - lastInputAt < OWNER_PRESENCE_LIMITS.busyAfterInputMs,
      ownerWatching: isWatching(watchingSince, now),
    }
  }

  function observe(event: InitiativeEvent) {
    if (!state.value)
      return
    const time = initiativeTimeFrom(new Date())
    state.value = observeInitiative(state.value, event, time, optionsAt(time.now), Math.random)
  }

  /** Cancels the turn in flight. Its speech is stale, because the owner comes first. */
  function dropRunningTurn() {
    if (!running || running.dropped)
      return
    running.dropped = true
    void chat.cancelTurn({ sessionId: running.sessionId, turnId: running.turnId })
  }

  /** Whether a line that the character starts can search the web now. */
  function searchesLeft(now: number) {
    return webSearch.configured && webSearch.autonomousSearchesLeft(now) > 0
  }

  /** The autonomous lines of a conversation in the recent days that topics avoid. */
  function recentTopicLines(sessionId: string, now: number) {
    return initiativeTopicLines(chatSession.getSessionMessages(sessionId), now - TOPIC_LIMITS.recentDays * DAY_MS)
  }

  /**
   * The current thread and a few seeds far from the recent topics. While a thread is warm, only the memories that fit
   * its topic and the newest memories are seeds. A new topic can come from anywhere: the memories, the diary, the
   * screen of the last hours, the date, the profile of the character, and small everyday things.
   *
   * Solo talk gets one seed, because its segment is about that topic. Only solo talk gets topics from the web, because
   * its turns see no screen, and a turn with the screen cannot search.
   */
  async function topicsOf(sessionId: string, time: InitiativeTime) {
    const persona = chat.personaOf(sessionId)
    const lines = recentTopicLines(sessionId, time.now)
    const recentTopics = lines.map(topicOf)
    const solo = Boolean(smallTalkAt(time.now)?.values.solo)
    const indexSeeds = memory.enabled ? memoryTopicSeeds(memory.entries, persona, memorySync.active ? MEMORY_INDEX_LIMIT_WITH_RECALL : MEMORY_INDEX_LIMIT) : []
    const calendarSeeds = calendarTopicSeeds(time.localDay)
    const diarySeeds = diary.recentOf(persona, time.now).flatMap(entry => entry.topic ? [{ text: entry.topic, source: 'diary' as const }] : [])
    await topicVectors.prepare([...recentTopics, ...[...diarySeeds, ...indexSeeds, ...calendarSeeds].map(seed => seed.text)])
    // Nobody answers solo talk, so its topics cool slower.
    const thread = currentTopicThread(lines, topicVectors.similarity, solo ? TOPIC_LIMITS.soloHeatStep : TOPIC_LIMITS.unansweredHeatStep)
    const warm = Boolean(thread) && !thread?.cold
    const recalled = memory.enabled && thread && warm ? await memoryRecall.recall(thread.topic, persona) : undefined
    const recalledSeeds = memoryTopicSeeds(recalled?.entries ?? [], persona)
    if (recalledSeeds.length)
      await topicVectors.prepare(recalledSeeds.map(seed => seed.text))
    const newTopicSeeds = warm && !solo
      ? []
      : [...screenTopicSeeds(await timeline.load(sessionId).catch(() => timeline.timelineOf(sessionId)), time.now), ...standingTopicSeeds({ canSearch: solo && searchesLeft(time.now) })]
    for (const [text, at] of seedOfferedAt) {
      if (time.now - at >= TOPIC_LIMITS.seedRestMs)
        seedOfferedAt.delete(text)
    }
    const seeds = pickTopicSeeds({
      seeds: [...recalledSeeds, ...diarySeeds, ...indexSeeds, ...calendarSeeds, ...newTopicSeeds],
      recentTopics,
      resting: [...seedOfferedAt.keys()],
      random: Math.random,
      similarity: topicVectors.similarity,
      ...(solo ? { count: 1 } : {}),
    })
    return { thread, seeds, recentTopics }
  }

  /**
   * The memory that a `recall` turn can bring up: the best one for the current topic, the scene, or the last line,
   * that did not come up in the rest time. When none fits, any rested memory comes, so an old fact is not lost.
   */
  async function recallMemoryOf(sessionId: string, query: string | undefined, now: number) {
    if (!memory.enabled)
      return undefined
    for (const [id, at] of recalledMemoryAt) {
      if (now - at >= TOPIC_LIMITS.seedRestMs)
        recalledMemoryAt.delete(id)
    }
    const persona = chat.personaOf(sessionId)
    const rested = (entry: MemoryEntry) => !recalledMemoryAt.has(entry.id) && !isGameAccount(entry)
    const fitting = query ? (await memoryRecall.recall(query, persona)).entries.find(rested) : undefined
    return fitting ?? sample(memory.entries.filter(entry => (!entry.persona || entry.persona === persona) && rested(entry)))
  }

  /**
   * The screen part of a drive turn while perception runs and no excluded window is in front. Records the frames that
   * go to the model in the image budget.
   */
  async function screenOf(now: number): Promise<{ context: InitiativeScreenContext, attachments: ChatAttachment[], anchor?: { text: string, image: string } } | undefined> {
    if (!perception.enabled || !perceptionRunner.running() || perceptionRunner.excludedNow()) {
      // Without a capture, the scene of the anchor is gone.
      if (!perceptionRunner.running())
        sceneAnchor = undefined
      return undefined
    }
    try {
      const commentary = Boolean(commentaryAt(now))
      const frames = perceptionRunner.frames()
      // A scene change or an app switch starts a new scene, and its first frame becomes the anchor.
      const anchorAt = sceneAnchorAt({
        frames,
        boundaries: perceptionRunner.events().filter(event => event.type === 'scene-change' || event.type === 'app-switch').map(event => event.at),
        ...(sceneAnchor ? { previous: sceneAnchor.at } : {}),
      })
      sceneAnchor = frames.find(frame => frame.at === anchorAt) ?? sceneAnchor
      const turn = await buildScreenTurn({
        policy: commentary ? COMMENTARY_FRAME_POLICY : perception.framePolicy,
        ...(sceneAnchor ? { anchor: sceneAnchor } : {}),
        frames: perceptionRunner.frames(),
        events: perceptionRunner.events(),
        ...(perceptionRunner.foregroundApp() ? { app: perceptionRunner.foregroundApp() } : {}),
        budget: perception.budgetAt(now, commentary),
        ...(commentary ? { maxImagesPerTurn: IMAGE_BUDGET_LIMITS.maxCommentaryImagesPerTurn } : {}),
        since: lastScreenTurnAt ?? now - FIRST_SCREEN_TURN_LOOKBACK_MS,
        now,
      })
      lastScreenTurnAt = now
      if (turn.images)
        perception.recordImages(turn.images, now)
      return turn
    }
    catch (error) {
      console.warn('[initiative] Failed to prepare the screen frames:', errorMessageFrom(error))
      return undefined
    }
  }

  async function runTurn(decision: Extract<InitiativeDecision, { kind: 'turn' }>, sessionId: string, awayMs?: number) {
    const date = new Date()
    const time = initiativeTimeFrom(date)
    const mode = state.value?.mode ?? 'idle'
    const facts = initiativeConversationFacts(chatSession.getSessionMessages(sessionId))
    // A greeting and a welcome back have their own reason. Topic ideas would pull them away from it.
    const rhythm = decision.trigger === 'greeting' || decision.trigger === 'welcome-back'
    const smallTalk = rhythm ? undefined : smallTalkAt(time.now)
    const screenTalk = rhythm ? undefined : screenTalkAt(time.now)
    // A video is the topic while they watch it together.
    const video = Boolean(screenTalk?.values.video)
    const topics = rhythm || video ? undefined : await topicsOf(sessionId, time)
    // Solo talk is not about the screen, so it spends no images and stays fast.
    const solo = Boolean(smallTalk?.values.solo)
    // Solo talk goes from topic to topic, a few lines each. Another mode ends the segment.
    const [firstSeed] = topics?.seeds ?? []
    const segment = solo ? talkSegment ?? (firstSeed ? startTalkSegment(firstSeed, recentAngles, Math.random) : undefined) : undefined
    // Commentary follows the screen, and a segment has its topic, so neither gets topic ideas.
    const seeds = mode === 'commentary' ? [] : segment ? [segment.seed] : topics?.seeds ?? []
    lastSeeds = seeds
    const screen = rhythm || solo ? undefined : await screenOf(time.now)
    const screenTimeline = screen ? await timeline.load(sessionId).catch(() => timeline.timelineOf(sessionId)) : undefined
    const speechType = video || segment ? undefined : decision.speechType
    const recallMemory = speechType === 'recall'
      ? await recallMemoryOf(sessionId, topics?.thread?.topic ?? screenTimeline?.scene?.text ?? facts.recentLines.at(-1), time.now)
      : undefined
    lastRecalledMemory = recallMemory?.id
    // A line that an event on the screen started is about that moment. A line out of boredom starts its own topic.
    const onScreen = Boolean(screen) && (mode === 'commentary' || decision.trigger === 'event')
    const angle = rhythm || video || segment ? undefined : drawLineAngle({ onScreen, ...(speechType ? { speechType } : {}), recent: recentAngles }, Math.random)
    const focus = mode === 'commentary' && screen ? drawScreenFocus(recentFocuses, Math.random) : undefined
    // A greeting is a few words, and so is a line beside a video. Other lines draw a length, so small talk and calm commentary can talk longer.
    const watching = mode === 'idle' && !smallTalk && !screenTalk && isWatching(watchingSince, time.now)
    const lineLength = rhythm || video || watching
      ? 'short'
      : drawLineLength({
          mode,
          smallTalk: Boolean(smallTalk || screenTalk),
          solo,
          ...(mode === 'commentary' ? { activity: perceptionRunner.activity() } : {}),
          hasNotes: Boolean(screenTimeline?.notes.length),
        }, Math.random)
    const text = initiativeNoticeText({
      mode,
      lineLength,
      trigger: decision.trigger,
      ...(speechType ? { speechType } : {}),
      ...(angle ? { angle } : {}),
      ...(focus ? { focus } : {}),
      ...(segment ? { segment, recentTopics: topics?.recentTopics ?? [] } : {}),
      now: time.now,
      localMinutes: time.localMinutes,
      ...facts,
      intentions: intentions.openAt(time.now),
      ...(awayMs !== undefined ? { awayMs } : {}),
      ...(smallTalk ? { smallTalkEndsAt: smallTalk.values.endsAt } : {}),
      ...(solo ? { solo } : {}),
      ...(screenTalk ? { screenTalk: { app: screenTalk.values.app, endsAt: screenTalk.values.endsAt, video } } : {}),
      // A turn with images of the screen cannot search, except in a screen talk. See `webSearchRefusalOf`.
      ...(!rhythm && !video && (!screen || screenTalk) && searchesLeft(time.now) ? { canSearch: true } : {}),
      ...(screen ? { screen: screen.context } : {}),
      ...(screenTimeline ? { timeline: screenTimeline } : {}),
      // The owner's player names come from the memories, so the model can tell which character on the screen is the owner's.
      ...(mode === 'commentary' && screen && memory.enabled ? { ownerAccounts: gameAccounts(memory.entries, chat.personaOf(sessionId)) } : {}),
      // With the decision model, the cast reads keep the cast. Without it, a turn about the screen writes the cast.
      ...(mode === 'commentary' && screen && decisionModel.configured ? { castFromReads: true } : {}),
      ...(topics?.thread ? { thread: topics.thread } : {}),
      ...(seeds.length ? { seeds } : {}),
      ...(recallMemory ? { recallMemory: [recallMemory.description, recallMemory.body].filter(Boolean).join(': ') } : {}),
    })
    const turn = { sessionId, turnId: nanoid(), dropped: false }
    running = turn
    recentTurnIds.push(turn.turnId)
    recentTurnIds.splice(0, Math.max(0, recentTurnIds.length - RECENT_TURN_COUNT))
    lineSalience = salienceSinceTurn
    salienceSinceTurn = 0
    let outcome: 'spoke' | 'silent' | 'dropped' | 'failed' = 'failed'
    try {
      const result = await chat.deliverNotice(sessionId, { source: INITIATIVE_SOURCE, text, transient: true, endMarker: initiativeEndMarker({ solo }), ...(screen?.attachments.length ? { attachments: screen.attachments } : {}), ...(screen?.anchor ? { anchor: screen.anchor } : {}) }, turn.turnId)
      outcome = turn.dropped ? 'dropped' : result === 'spoke' ? 'spoke' : result === 'failed' ? 'failed' : 'silent'
    }
    catch (error) {
      console.warn('[initiative] Failed to run an autonomous turn:', errorMessageFrom(error))
    }
    finally {
      running = undefined
    }
    if (outcome === 'spoke') {
      for (const seed of seeds)
        seedOfferedAt.set(seed.text, time.now)
      const usedAngle = segment?.line === 1 ? segment.angle : angle
      if (usedAngle)
        recentAngles = [...recentAngles, usedAngle].slice(-RECENT_ANGLE_COUNT)
      if (focus)
        recentFocuses = [...recentFocuses, focus].slice(-RECENT_FOCUS_COUNT)
      talkSegment = segment ? advanceTalkSegment(segment) : undefined
      if (recallMemory)
        recalledMemoryAt.set(recallMemory.id, time.now)
    }
    if (outcome === 'spoke' && speechType) {
      const day = initiativeTimeFrom(new Date()).localDay
      spokenTypes = { day, types: [...(spokenTypes.day === day ? spokenTypes.types : []), speechType] }
    }
    // The `NEXT` marker of the reply tells whether the character goes on, waits for the owner, or closed the topic.
    const next = outcome === 'spoke' ? chatSession.getSessionMessages(sessionId).findLast(message => message.role === 'assistant')?.next : undefined
    observe({ type: 'turn-finished', outcome, ...(next ? { next } : {}) })
  }

  /**
   * One look of the screen while a commentary sees its window. The decision model answers whether the screen shows a
   * roster, and a roster screen without a new cast starts a cast read.
   */
  async function lookAtScreen() {
    const now = Date.now()
    // The cast serves the lines of a commentary, so no other mode pays for looks.
    const watching = Boolean(leadership?.isLeader()) && automaticResponse.enabled && initiative.enabled && deviceFloor.holdsFloor && decisionModel.configured
      && perception.enabled && Boolean(commentaryAt(now)) && perceptionRunner.targetInView()
    if (!watching) {
      screenLook.reset()
      rosterWatch = EMPTY_ROSTER_WATCH
      return
    }
    const look = await screenLook.look(perceptionRunner.frames().at(-1), now)
    if (!look)
      return
    lastLook.value = look
    const sessionId = activeSessionId.value
    const castAt = timeline.timelineOf(sessionId).cast?.at
    const observed = observeRosterLook(rosterWatch, { at: look.at, probability: look.roster, iconList: look.iconList, ...(castAt !== undefined ? { castAt } : {}) })
    rosterWatch = observed.watch
    if (observed.wanted)
      void readCast(sessionId)
  }

  /**
   * Reads the cast of the scene from the roster screen that shows now, in a turn without speech. The reply holds only
   * markers, so nothing is spoken or stored. The chat store finds the owner in the roster and writes the cast to the
   * timeline.
   *
   * The owner comes first, and one turn runs at a time. A read that cannot start now starts at a later look, while the
   * roster screen still shows.
   */
  async function readCast(sessionId: string) {
    const now = Date.now()
    const frame = perceptionRunner.frames().at(-1)
    const free = !running && !preparingTurn && !host(now).ownerActive && !speaking.nowSpeaking && !chat.sending && chat.activeTurns.length === 0
    if (!frame || !free || !activeMessages.value || sessionId !== activeSessionId.value || perception.budgetAt(now, true).remaining <= 0)
      return
    const turn = { sessionId, turnId: nanoid(), dropped: false }
    running = turn
    rosterWatch = startRosterRead(rosterWatch, now)
    try {
      const text = castReadNoticeText()
      const attachments = [await imageAttachment(frame.image)]
      // The owner started to type or to speak while the frame was read.
      if (turn.dropped)
        return
      perception.recordImages(attachments.length, now)
      await chat.deliverNotice(sessionId, { source: INITIATIVE_SOURCE, text, transient: true, endMarker: CAST_READ_END_MARKER, attachments }, turn.turnId)
    }
    catch (error) {
      console.warn('[initiative] Failed to read the cast of the scene:', errorMessageFrom(error))
    }
    finally {
      if (running === turn)
        running = undefined
    }
  }

  /** Drops the state for a pause of her own talks, but keeps the count of today's turns. */
  function pauseState() {
    pausedBudget = state.value?.budget ?? pausedBudget
    pendingRhythm = undefined
    state.value = undefined
  }

  function tick() {
    // Another device of the account holds the floor, so it speaks and this one stays quiet.
    if (!leadership?.isLeader() || !initiative.enabled || !deviceFloor.holdsFloor) {
      state.value = undefined
      return
    }
    // She starts no talk while she is put away, and the next talk waits until she is back, here or on another device.
    if (!automaticResponse.enabled || !companion.present) {
      pauseState()
      return
    }
    // The situation block reads the open conversation, so a turn waits until its messages are loaded.
    const sessionId = activeSessionId.value
    if (!activeMessages.value)
      return

    const time = initiativeTimeFrom(new Date())
    const currentHost = host(time.now)
    const options = optionsAt(time.now)
    checkGreeting(time.now)
    readPresence(time.now)

    let current = state.value ?? { ...createInitiativeState(time), ...(pausedBudget ? { budget: pausedBudget } : {}) }
    pausedBudget = undefined
    // The policy follows the foreground mission: commentary has its own pace.
    const mode = commentaryAt(time.now) ? 'commentary' : 'idle'
    if (current.mode !== mode)
      current = observeInitiative(current, { type: 'mode-changed', mode }, time, options)
    const rhythm = pendingRhythm && pendingRhythm.until > time.now ? pendingRhythm : undefined
    const { state: next, decision } = rhythm
      ? requestRhythmTurn(current, rhythm.rhythm, currentHost, time, options)
      : decideInitiative(current, currentHost, time, Math.random, options)
    state.value = next
    if (!rhythm || decision.kind === 'turn' || LASTING_WAIT_REASONS.includes(decision.reason))
      pendingRhythm = undefined
    if (rhythm && decision.kind === 'turn')
      lastRhythm.value = { rhythm: rhythm.rhythm, at: time.now }

    // The turn starts before the readout, so an error of the readout cannot leave a decided turn without a start.
    if (decision.kind === 'turn') {
      preparingTurn = true
      void runTurn(decision, sessionId, rhythm?.awayMs)
        .catch((error) => {
          // The policy starts no other turn until this one ends. So a turn that stops before its model call also reports its end.
          console.warn('[initiative] Failed to prepare an autonomous turn:', errorMessageFrom(error))
          observe({ type: 'turn-finished', outcome: 'failed' })
        })
        .finally(() => {
          preparingTurn = false
        })
    }
    if (inspector.isWatched(time.now))
      inspector.publish(initiativeReadout(next, currentHost, time, options), time.now, { awaySince: presence.value.awaySince, lastRhythm: lastRhythm.value }, topicReadout(sessionId, time))
  }

  /** The current thread, the last seeds, and the variety of today's lines, for the inspector. */
  function topicReadout(sessionId: string, time: InitiativeTime) {
    const lines = recentTopicLines(sessionId, time.now)
    const midnight = new Date(time.now).setHours(0, 0, 0, 0)
    const thread = currentTopicThread(lines, topicVectors.similarity)
    return {
      ...(thread ? { thread } : {}),
      seeds: lastSeeds.map(seed => seed.text),
      variety: topicVariety(lines.filter(line => line.at >= midnight && !line.reply), spokenTypes.day === time.localDay ? spokenTypes.types : [], topicVectors.similarity),
      similarity: topicVectors.lastMode,
      ...(lastRecalledMemory ? { recalledMemory: lastRecalledMemory } : {}),
    }
  }

  /** At the first tick with the open conversation, a conversation quiet for hours gets a greeting. */
  function checkGreeting(now: number) {
    if (greetingChecked)
      return
    greetingChecked = true
    const facts = initiativeConversationFacts(activeMessages.value ?? [])
    const lastMessageAt = Math.max(facts.lastOwnerAt ?? -Infinity, facts.lastSpokeAt ?? -Infinity)
    if (initiative.greetingEnabled && shouldGreet(Number.isFinite(lastMessageAt) ? lastMessageAt : undefined, now))
      pendingRhythm = { rhythm: 'greeting', until: now + OWNER_PRESENCE_LIMITS.rhythmHoldMs }
  }

  /** Reads the idle time now and then. A return after a long absence asks for a welcome back. */
  function readPresence(now: number) {
    if (!presenceSource || now - lastPresenceReadAt < OWNER_PRESENCE_LIMITS.pollMs)
      return
    lastPresenceReadAt = now
    void presenceSource.idleMs().then((idleMs) => {
      const readAt = Date.now()
      if (screenTalkAt(readAt)?.values.video)
        watchedAt = readAt
      lastInputAt = readAt - idleMs
      watchingSince = perceptionRunner.running() ? observeWatching(watchingSince, { activity: perceptionRunner.activity(), idleMs, now: readAt }) : undefined
      const { presence: next, returnedAfterMs } = observePresence(presence.value, Math.min(idleMs, readAt - watchedAt), readAt)
      presence.value = next
      const recentRhythm = lastRhythm.value && readAt - lastRhythm.value.at < OWNER_PRESENCE_LIMITS.rhythmGapMs
      if (returnedAfterMs !== undefined && returnedAfterMs >= OWNER_PRESENCE_LIMITS.welcomeBackAfterMs && initiative.welcomeBackEnabled && !recentRhythm && !pendingRhythm)
        pendingRhythm = { rhythm: 'welcome-back', until: readAt + OWNER_PRESENCE_LIMITS.rhythmHoldMs, awayMs: returnedAfterMs }
    }).catch(error => console.warn('[initiative] Failed to read the idle time:', errorMessageFrom(error)))
  }

  // Each new message of the open conversation can change the drive. A switch to another conversation is not an event.
  let lastMessage: { sessionId: string, id?: string } | undefined
  watch(() => activeMessages.value?.at(-1), (message) => {
    const sessionId = activeSessionId.value
    const seen = lastMessage
    lastMessage = { sessionId, id: message?.id }
    if (!message || !seen || seen.sessionId !== sessionId || seen.id === message.id)
      return
    const event = initiativeEventOf(message)
    if (!event)
      return
    if (event.type === 'owner-message') {
      dropRunningTurn()
      // The reply follows the owner, so solo talk does not go back to the topic from before.
      talkSegment = undefined
      noteScreenHistory([{ at: message.createdAt ?? Date.now(), text: 'The owner sent a message', source: 'code' }])
      perceptionRunner.recordOwnerMessage(message.createdAt ?? Date.now())
    }
    observe(event)
  })

  // A screen recording keeps the start of the newest chat request, for replay evaluation.
  const llm = useLLM()
  watch(() => llm.lastChatRequestStart, (start) => {
    if (start)
      perceptionRunner.recordRequestStart(start)
  })

  // The pause before the next turn counts from the end of the speech, so a long line does not shorten it.
  watch(() => speaking.nowSpeaking, (speakingNow, speakingBefore) => {
    if (speakingBefore && !speakingNow)
      observe({ type: 'speech-ended' })
  })

  // Small talk ends when the owner leaves the device. Only the leader writes the end.
  watch(() => presence.value.awaySince, (awaySince) => {
    // A listener of solo talk gives no input for a long time, so only a screen lock or sleep ends solo talk. See `initialize`.
    const smallTalk = smallTalkAt(Date.now())
    if (awaySince !== undefined && leadership?.isLeader() && smallTalk && !smallTalk.values.solo)
      void missions.endForeground('away', 'small-talk').catch(error => console.warn('[initiative] Failed to end small talk:', errorMessageFrom(error)))
  })

  /** Adds code notes to the timeline of the open conversation, while this renderer leads and perception runs. */
  function noteScreenHistory(notes: readonly TimelineNote[]) {
    if (!leadership?.isLeader() || !perceptionRunner.running() || !notes.length)
      return
    void timeline.addNotes(activeSessionId.value, notes).catch(error => console.warn('[initiative] Failed to write the timeline:', errorMessageFrom(error)))
  }

  /**
   * Interrupts the commentary line that plays now for a very large event. The current sentence ends first, unless the
   * event is one of the largest. The new event then starts the next line, and the timeline notes the cut.
   */
  function interruptForEvent(salience: number, now: number) {
    if (!commentaryAt(now) || !speaking.nowSpeaking)
      return
    const decision = decideInterruption({ salience, lineSalience, ...(lastInterruptAt !== undefined ? { lastInterruptAt } : {}), now })
    const turns = speechControl.activeTurns.filter(turn => recentTurnIds.includes(turn.turnId))
    if (decision === 'none' || !turns.length)
      return
    lastInterruptAt = now
    void speechControl.interruptTurns(turns, { cause: 'commentary-event', afterCurrentClip: decision === 'after-sentence' })
      .catch(error => console.warn('[initiative] Failed to interrupt the commentary line:', errorMessageFrom(error)))
    const cut = chatSession.getSessionMessages(activeSessionId.value).findLast(message => message.role === 'assistant' && message.proactive && turns.some(turn => turn.turnId === message.proactive?.turnId))
    const text = cut ? extractMessageText(cut).trim().slice(0, 80) : ''
    noteScreenHistory([{ at: now, text: text ? `A new event cut the line "${text}"` : 'A new event cut the commentary line', source: 'code' }])
  }

  // Each screen event pushes the drive. A low image budget weakens it, so turns with frames come less often.
  const stopScreenEvents = perceptionRunner.onEvents((events) => {
    noteScreenHistory(events.flatMap(event => event.type === 'app-switch' ? [{ at: event.at, text: `The owner switched to ${event.app}`, source: 'code' as const }] : []))
    if (!state.value)
      return
    const now = Date.now()
    const largest = Math.max(...events.map(event => event.salience))
    salienceSinceTurn = Math.max(salienceSinceTurn, largest)
    interruptForEvent(largest, now)
    // The policy counts salience squared, so the square root of the factor scales the pressure by the factor.
    const scale = Math.sqrt(eventPressureFactor(perception.budgetAt(now, Boolean(commentaryAt(now)))))
    for (const event of events)
      observe({ type: 'perceived', salience: event.salience * scale })
  })

  // A commentary, a screen talk, or a watch looks at the window of its app. The perception runner captures it, and its
  // close ends the mission. Only one commentary or screen talk runs, and it wins over a watch. The watch then waits
  // until its app is in front.
  watch(() => {
    if (!missions.enabled)
      return undefined
    const foreground = missions.active.find(mission => mission.template === 'commentary' || mission.template === 'screen-talk')
    const watching = missions.active.find(mission => mission.template === 'watch')
    if (foreground?.template === 'commentary' || foreground?.template === 'screen-talk')
      return foreground.values.app
    return watching?.template === 'watch' ? watching.values.app : undefined
  }, app => perceptionRunner.setTarget(app), { immediate: true })
  const stopTargetClosed = perceptionRunner.onTargetClosed((app) => {
    if (!leadership?.isLeader())
      return
    const target = missions.active.find(mission => (mission.template === 'commentary' || mission.template === 'screen-talk' || mission.template === 'watch') && mission.values.app === app)
    if (target)
      void missions.stop(target.id, 'target-closed').catch(error => console.warn('[initiative] Failed to end the mission of a closed window:', errorMessageFrom(error)))
  })

  // A mission that starts or ends is part of what happened while the character watched the screen. The first read of
  // the stored missions also changes the list, so only a change of the last minute counts.
  let knownMissions = new Map<string, MissionInstance>()
  watch(() => missions.active, (active) => {
    const now = Date.now()
    const recent = (at: number) => now - at < MISSION_NOTE_WINDOW_MS
    const next = new Map(active.map(mission => [mission.id, mission]))
    const started = active.filter(mission => !knownMissions.has(mission.id) && recent(mission.createdAt))
    const ended = missions.missions.filter(mission => knownMissions.has(mission.id) && !next.has(mission.id) && recent(mission.updatedAt))
    noteScreenHistory([
      ...started.map(mission => ({ at: mission.createdAt, text: missionNote(mission, 'started'), source: 'code' as const })),
      ...ended.map(mission => ({ at: mission.updatedAt, text: missionNote(mission, 'ended'), source: 'code' as const })),
    ])
    knownMissions = next
  })

  // The owner starts to speak, or queues a message behind the turn. Either one makes the turn stale.
  watch(() => ownerSpeaking.value || chat.pendingQueuedSendCount > 0, (ownerFirst) => {
    if (ownerFirst)
      dropRunningTurn()
  })

  // The owner pauses automatic responses. The turn in flight must not cost more, and its speech must end.
  watch(() => automaticResponse.enabled, (enabled) => {
    if (enabled)
      return
    dropRunningTurn()
    pauseState()
  })

  // The owner puts the character away. A commentary, a screen talk, or small talk needs her there, so it ends as by a
  // stop of the owner. On another device she can go on with small talk, but she sees no screen there.
  function endForegroundMission() {
    if (leadership?.isLeader())
      void missions.endForeground('owner').catch(error => console.warn('[initiative] Failed to end the mission of a character who is put away:', errorMessageFrom(error)))
  }
  const remoteLoss = useTimeoutFn(endForegroundMission, REMOTE_RETURN_MS, { immediate: false })
  watch([() => companion.shown, () => companion.present], ([shown, present], [wasShown]) => {
    remoteLoss.stop()
    if (shown)
      return
    if (!present) {
      dropRunningTurn()
      pauseState()
    }
    if (!present && !wasShown)
      remoteLoss.start()
    else if (!present || !smallTalkAt(Date.now()))
      endForegroundMission()
  })

  // The owner starts to type. A chat input writes a new end time for typing, so the first write of a pause starts it.
  watch(() => ownerTyping.typingUntil, (typingUntil) => {
    if (isOwnerTyping(typingUntil, Date.now()))
      dropRunningTurn()
  })

  /**
   * Starts the ticker while this renderer leads. Later calls do nothing.
   *
   * @param syncedPinia The synced Pinia runtime. Only its leader runs the policy.
   * @param source Where the app reads whether the owner is at the device. Without it, no welcome back comes.
   */
  function initialize(syncedPinia: SyncedPiniaRuntime, source?: OwnerPresenceSource) {
    if (leadership)
      return
    leadership = syncedPinia
    presenceSource = source
    stopAwayListener = source?.onAway?.(() => {
      presence.value = markAway(presence.value, Date.now())
      if (leadership?.isLeader() && smallTalkAt(Date.now())?.values.solo)
        void missions.endForeground('away', 'small-talk').catch(error => console.warn('[initiative] Failed to end solo talk:', errorMessageFrom(error)))
    })
    initiative.supported = true
    stopLeadershipListener = syncedPinia.onLeadershipChange((isLeader) => {
      if (isLeader) {
        ticker.start()
        lookTicker.start()
      }
      else {
        ticker.stop()
        lookTicker.stop()
        state.value = undefined
      }
    })
    if (syncedPinia.isLeader()) {
      ticker.start()
      lookTicker.start()
    }
  }

  function dispose() {
    stopScreenEvents()
    stopTargetClosed()
    stopLeadershipListener?.()
    stopLeadershipListener = undefined
    stopAwayListener?.()
    stopAwayListener = undefined
    presenceSource = undefined
    ticker.stop()
    lookTicker.stop()
    leadership = undefined
    state.value = undefined
  }

  onScopeDispose(dispose)

  return {
    /** The policy state, for an inspector. It is read only. */
    state: readonly(state),
    /** The last look of the screen: the chances that it shows a moment to react to, and a roster. It is read only. */
    lastLook: readonly(lastLook),
    initialize,
    dispose,
  }
})

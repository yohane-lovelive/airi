import type { AudioPlayback } from '@proj-airi/pipelines-audio'
import type { GestureClipSource } from '@proj-airi/stage-shared/body-motion'

import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

/** The body of the character on another device. It moves like the scene of this window. */
export interface RemoteScene {
  setEmotion: (name: string, intensity: number, withMotion: boolean, holdMs?: number) => void
  /** Resolves to whether the gesture plays. */
  playGesture: (source: GestureClipSource) => Promise<boolean>
  stopGesture: () => void
  /** -1 quiet to 1 cheerful, as the scenes of this window take it. */
  setMood: (mood: number) => void
}

/** Another device of the owner that shows AIRI now, for example a phone. */
export interface RemoteStage {
  /** Absent while the device draws no character. */
  scene?: RemoteScene
  /** Absent while the device plays no sound. */
  playback?: AudioPlayback
}

/**
 * Where the character is: at this device, on another device of the owner, or nowhere.
 *
 * The desktop app can put her away and go on in the background. While `shown` is false, this window draws no character,
 * speaks and listens to nothing, does not look at the screen, and starts no talk of its own. The chat, the memory, and
 * the tasks of the owner go on.
 *
 * While she is put away, another device can show her. She is in one place at a time, so the other device gets only the
 * replies to its own messages while `shown` is true.
 *
 * Only the window that hosts the stage follows the app, so the state stays in that window. The web app always shows her.
 */
export const useCompanionStore = defineStore('companion', () => {
  const shown = shallowRef(true)
  /** The device that has AIRI open now. The app that connects the device sets it. */
  const remote = shallowRef<RemoteStage>()
  const onRemote = computed(() => !shown.value && remote.value !== undefined)
  /** She is somewhere, so she can start a talk. */
  const present = computed(() => shown.value || onRemote.value)
  /** The ids of the messages that the owner sent on another device. A chat turn has the id of its message. */
  const remoteMessages = new Set<string>()

  function noteRemoteMessage(messageId: string) {
    remoteMessages.add(messageId)
  }

  /** Whether the voice of a turn belongs to the other device. She answers where the owner asked, and all else sounds where she is. */
  function soundsRemotely(turnId: string) {
    return onRemote.value || remoteMessages.has(turnId)
  }

  return { shown, remote, onRemote, present, noteRemoteMessage, soundsRemotely }
})

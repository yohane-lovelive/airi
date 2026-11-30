import type { GestureClipSource } from '@proj-airi/stage-shared/body-motion'
import type { CharacterActivity, CharacterAttentionTarget, CharacterFrame, ChatFeedEntry } from '@proj-airi/stage-shared/stage-sidecar'

import { defineStore } from 'pinia'

/**
 * Where the signals of the character go when a sidecar draws it.
 *
 * `stage-ui` cannot import the IPC contracts of an app, so the desktop app registers this output. The web app registers
 * nothing, because it has no sidecar.
 */
export interface StageSidecarOutput {
  /** @param holdMs How long the expression stays. Without a value, the sidecar uses its default. */
  setExpression: (name: string, intensity: number, holdMs?: number) => void
  /** @returns whether the clip reached the sidecar. */
  playGesture: (source: GestureClipSource) => Promise<boolean>
  sendFrame: (frame: CharacterFrame) => void
  /** Called only when the target changes. A new sidecar has no target, so the output sends the last one again. */
  setAttention: (target: CharacterAttentionTarget) => void
  /** Called only when the activity changes. A new sidecar has no activity, so the output sends the last one again. */
  setActivity: (activity: CharacterActivity) => void
  /** Sends one frame of a commentary, a JPEG in base64, for the screen of the room. A late frame has no value. */
  sendScreen: (image: string) => void
  /**
   * Sends the newest lines of the chat, the oldest first, for a panel that shows them. Each call replaces the lines
   * before it. A new sidecar has no lines, so the output sends the last ones again.
   */
  sendChat: (entries: ChatFeedEntry[]) => void
}

/**
 * Holds the one output of this window. The output is not state: it is a set of functions, so it stays out of the store
 * state and out of any synchronization. Without an output, each call does nothing.
 */
export const useStageSidecarStore = defineStore('stage-sidecar', () => {
  let output: StageSidecarOutput | undefined

  function setOutput(next: StageSidecarOutput | undefined) {
    output = next
  }

  return {
    setOutput,
    setExpression: (name: string, intensity: number, holdMs?: number) => output?.setExpression(name, intensity, holdMs),
    playGesture: async (source: GestureClipSource) => await output?.playGesture(source) ?? false,
    sendFrame: (frame: CharacterFrame) => output?.sendFrame(frame),
    setAttention: (target: CharacterAttentionTarget) => output?.setAttention(target),
    setActivity: (activity: CharacterActivity) => output?.setActivity(activity),
    sendScreen: (image: string) => output?.sendScreen(image),
    sendChat: (entries: ChatFeedEntry[]) => output?.sendChat(entries),
  }
})

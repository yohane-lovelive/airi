import type { GestureClipSource } from '@proj-airi/stage-shared/body-motion'
import type { RemoteScene } from '@proj-airi/stage-ui/stores/companion'

import type { LineContext } from './socket'

import { defineInvoke } from '@moeru/eventa'
import { encodeBase64 } from '@moeru/std/base64'
import { secondsToMilliseconds } from 'date-fns'

import { phoneBearing, phoneEmotion, phonePlayGesture, phoneStopGesture } from '../../shared/phone/live'

/** A gesture belongs to a word. One that did not start by then comes too late. */
const gestureTimeoutMs = secondsToMilliseconds(5)

/** Moves the character on the phone. */
export class PhoneScene implements RemoteScene {
  /** The files that the page has already. */
  private readonly sentFiles = new Set<string>()

  constructor(private readonly line: LineContext) {}

  setEmotion(name: string, intensity: number, withMotion: boolean, holdMs?: number): void {
    void this.line.emit(phoneEmotion, { name, intensity, withMotion, holdMs })
  }

  async playGesture(source: GestureClipSource): Promise<boolean> {
    const known = this.sentFiles.has(source.id)
    if (source.kind === 'vrma')
      this.sentFiles.add(source.id)
    const gesture = source.kind === 'keys'
      ? source
      : { kind: source.kind, id: source.id, part: source.part, ...(known ? {} : { data: encodeBase64(new Uint8Array(source.vrma)) }) }
    try {
      return await defineInvoke(this.line, phonePlayGesture)(gesture, { signal: AbortSignal.timeout(gestureTimeoutMs) })
    }
    catch (error) {
      console.warn('[phone] A gesture did not play:', error)
      return false
    }
  }

  stopGesture(): void {
    void this.line.emit(phoneStopGesture, undefined)
  }

  setMood(mood: number): void {
    void this.line.emit(phoneBearing, { mood })
  }
}

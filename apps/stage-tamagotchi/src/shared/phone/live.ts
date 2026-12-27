import type { InferOutput } from 'valibot'

import type { HermesTask } from '../eventa/hermes-agent'

import { defineEventa, defineInvokeEventa } from '@moeru/eventa'
import { boolean, maxLength, minLength, minValue, number, object, optional, pipe, string, trim } from 'valibot'

/**
 * The live line between the page on the phone and the window that runs the chat.
 *
 * It is a WebSocket on the entry for phones. The main process checks the phone and passes the text on, and both pages
 * speak Eventa over it. So every value here must survive JSON.
 */
export const PHONE_LINE_PATH = '/api/line'

/** Why AIRI closed a line, as the code of the close event. Any other code means that the connection was lost. */
export const PHONE_LINE_CLOSED = {
  /** Another page took the line. One page has it at a time, so she speaks in one place. */
  taken: 4001,
  /** The owner removed this phone, or turned the entry off. */
  removed: 4003,
  /** AIRI quits. The page tries again. */
  quit: 1001,
} as const

/** What the page tells about itself. It repeats this, so AIRI notices a phone that went out of reach. */
export const phonePresenceSchema = object({
  /** The page shows on the phone. */
  visible: boolean(),
  /** The page can play sound. A browser allows it after the first tap. */
  sound: boolean(),
  /** The 3D model stands and can move. */
  scene: boolean(),
  /** The time since the owner last touched the page. */
  idleMs: pipe(number(), minValue(0)),
  /** The owner writes a message now. */
  typing: boolean(),
})
export type PhonePresence = InferOutput<typeof phonePresenceSchema>

const idSchema = pipe(string(), minLength(1), maxLength(300))
export const phoneMessageSchema = object({ text: pipe(string(), trim(), minLength(1), maxLength(20_000)) })
export const phoneTaskSchema = object({ id: idSchema })
export const phoneAnswerSchema = object({ id: idSchema, answer: pipe(string(), trim(), minLength(1), maxLength(4000)) })
export const phoneDecisionSchema = object({ id: idSchema, approved: boolean() })
export const phoneClipStateSchema = object({ id: idSchema })
/** The phone sends the voice of the owner as mono samples at this rate. Speech recognition needs no higher one. */
export const PHONE_VOICE_RATE = 16_000
export const phoneRecordingSchema = object({ id: idSchema })
export const phoneVoiceBlockSchema = object({ id: idSchema, data: pipe(string(), minLength(1), maxLength(64_000)) })
export const phoneClipEndSchema = object({ id: idSchema, throughMs: pipe(number(), minValue(0)), error: optional(pipe(string(), maxLength(500))) })

export interface PhoneChatLine {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
}

export type PhoneTask = Omit<HermesTask, 'sessionId'>

/** An action that waits for the owner. */
export interface PhoneApproval {
  id: string
  /** `hermes`: the phone can allow it. The phone can only refuse the others, and the owner allows them on the PC. */
  kind: 'hermes' | 'command' | 'computer'
  /** What runs, for example the command. */
  action: string
  reason?: string
  /** The hermes task that asks. */
  request?: string
}

/** All that the page shows besides the chat. */
export interface PhoneScreen {
  /** Where she stands. She is in one place at a time. */
  place: 'phone' | 'pc'
  characterName: string
  /** The model of the character. The page loads another one when it changes. */
  modelId?: string
  /** The chat can take a message. */
  chatReady: boolean
  /** The PC has a speech recognition that works, so the owner can speak on the phone. */
  hears: boolean
  /** A reply runs or plays, and the owner can stop it. */
  replying: boolean
  thinking: boolean
  tasks: PhoneTask[]
  approvals: PhoneApproval[]
}

/** The audio of a clip. `blocks` means that `phoneClipBlock` brings the samples, and `phoneClipSealed` ends them. */
export type PhoneClipAudio = { kind: 'file', type: string, data: string } | { kind: 'blocks' }

/** A gesture of the motion library. The page keeps the file of a `vrma`, so `data` comes only the first time. */
export type PhoneGesture
  = | { kind: 'keys', id: string, part: 'upper', gesture: unknown }
    | { kind: 'vrma', id: string, part: 'upper' | 'full', data?: string }

// The phone asks AIRI.
export const phonePresence = defineInvokeEventa<void, PhonePresence>('eventa:invoke:phone-line:presence')
export const phoneSendMessage = defineInvokeEventa<void, InferOutput<typeof phoneMessageSchema>>('eventa:invoke:phone-line:send-message')
export const phoneStopReply = defineInvokeEventa<void>('eventa:invoke:phone-line:stop-reply')
/** Brings her from the PC to the phone. */
export const phoneCallCharacter = defineInvokeEventa<void>('eventa:invoke:phone-line:call-character')
export const phoneStopTask = defineInvokeEventa<void, InferOutput<typeof phoneTaskSchema>>('eventa:invoke:phone-line:stop-task')
export const phoneAnswerTask = defineInvokeEventa<void, InferOutput<typeof phoneAnswerSchema>>('eventa:invoke:phone-line:answer-task')
export const phoneDecideApproval = defineInvokeEventa<void, InferOutput<typeof phoneDecisionSchema>>('eventa:invoke:phone-line:decide-approval')
export const phoneClipStarted = defineEventa<InferOutput<typeof phoneClipStateSchema>>('eventa:event:phone-line:clip-started')
export const phoneClipEnded = defineEventa<InferOutput<typeof phoneClipEndSchema>>('eventa:event:phone-line:clip-ended')
/** The owner speaks. The answer comes after `phoneVoiceSealed`, and it is empty when AIRI heard no speech. */
export const phoneListen = defineInvokeEventa<{ text: string }, InferOutput<typeof phoneRecordingSchema>>('eventa:invoke:phone-line:listen')
/** Mono samples as signed 16-bit integers, in base64. */
export const phoneVoiceBlock = defineEventa<InferOutput<typeof phoneVoiceBlockSchema>>('eventa:event:phone-line:voice-block')
export const phoneVoiceSealed = defineEventa<InferOutput<typeof phoneRecordingSchema>>('eventa:event:phone-line:voice-sealed')
export const phoneVoiceDropped = defineEventa<InferOutput<typeof phoneRecordingSchema>>('eventa:event:phone-line:voice-dropped')

// AIRI tells the phone.
/** What the speech recognition heard until now. */
export const phoneHeard = defineEventa<{ id: string, text: string }>('eventa:event:phone-line:heard')
export const phoneScreenChanged = defineEventa<PhoneScreen>('eventa:event:phone-line:screen')
/** The stored lines of the conversation that the PC shows, the oldest first. */
export const phoneChatChanged = defineEventa<{ lines: PhoneChatLine[] }>('eventa:event:phone-line:chat')
/** The reply that she writes now. `line` is absent after its end, and the stored lines hold it then. */
export const phoneDraftChanged = defineEventa<{ line?: PhoneChatLine }>('eventa:event:phone-line:draft')

export const phoneClipOpened = defineEventa<{ id: string, delayMs: number, audio: PhoneClipAudio }>('eventa:event:phone-line:clip-opened')
/** Mono samples as signed 16-bit integers, in base64. */
export const phoneClipBlock = defineEventa<{ id: string, sampleRate: number, data: string }>('eventa:event:phone-line:clip-block')
export const phoneClipSealed = defineEventa<{ id: string }>('eventa:event:phone-line:clip-sealed')
export const phoneClipStop = defineEventa<{ id: string, fadeMs: number }>('eventa:event:phone-line:clip-stop')

export const phoneEmotion = defineEventa<{ name: string, intensity: number, withMotion: boolean, holdMs?: number }>('eventa:event:phone-line:emotion')
export const phoneBearing = defineEventa<{ mood: number }>('eventa:event:phone-line:bearing')
export const phonePlayGesture = defineInvokeEventa<boolean, PhoneGesture>('eventa:invoke:phone-line:play-gesture')
export const phoneStopGesture = defineEventa<void>('eventa:event:phone-line:stop-gesture')

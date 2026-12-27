import type { InferOutput } from 'valibot'

import {
  array,
  boolean,
  check,
  finite,
  literal,
  maxLength,
  maxValue,
  minLength,
  minValue,
  nonEmpty,
  number,
  optional,
  picklist,
  pipe,
  regex,
  safeParse,
  strictObject,
  string,
  variant,
} from 'valibot'

import { StageAvatarBoundsPayloadSchema } from '../godot-stage/view-state'

const finiteNumberSchema = pipe(number(), finite())
const positiveNumberSchema = pipe(finiteNumberSchema, minValue(Number.MIN_VALUE))
const weightSchema = pipe(finiteNumberSchema, minValue(0), maxValue(1))
const textSchema = pipe(string(), nonEmpty())

const bodyRotationSchema = strictObject({
  x: finiteNumberSchema,
  y: finiteNumberSchema,
  z: finiteNumberSchema,
})

/**
 * One bone of a gesture. The shape is `GestureRotationTrack` of `body-motion`: the frame of a VRM humanoid, and
 * quaternions `[x, y, z, w]` in a flat list. The sidecar converts each quaternion to its own frame.
 */
const rotationTrackSchema = pipe(
  strictObject({
    bone: textSchema,
    times: pipe(array(pipe(finiteNumberSchema, minValue(0))), minLength(1)),
    values: array(finiteNumberSchema),
  }),
  check(track => track.values.length === track.times.length * 4, 'A rotation track needs four values for each time.'),
)

/**
 * A clip for the sidecar to play over the idle. The `keys` form is a built-in or generated gesture, and it moves only
 * the upper body. The `vrma` form is a file that Electron main wrote to disk. A `full` clip replaces the whole idle.
 */
const characterGestureSchema = variant('kind', [
  strictObject({
    kind: literal('keys'),
    id: textSchema,
    part: literal('upper'),
    duration: positiveNumberSchema,
    tracks: pipe(array(rotationTrackSchema), minLength(1)),
  }),
  strictObject({
    kind: literal('vrma'),
    id: textSchema,
    part: picklist(['upper', 'full']),
    path: textSchema,
  }),
])

/**
 * The continuous state of one moment, 30 times each second. The renderer computes it, because the speech and the
 * procedural layer live there. `bones` and `eyes` have the shape of `BodyMotionPose` of `body-motion`.
 */
const characterFrameSchema = strictObject({
  mouth: strictObject({
    A: weightSchema,
    E: weightSchema,
    I: weightSchema,
    O: weightSchema,
    U: weightSchema,
  }),
  bones: strictObject({
    spine: bodyRotationSchema,
    chest: bodyRotationSchema,
    neck: bodyRotationSchema,
    head: bodyRotationSchema,
  }),
  eyes: strictObject({
    yaw: finiteNumberSchema,
    pitch: finiteNumberSchema,
  }),
})

/**
 * Who the character turns to. The renderer decides it, because it knows when AIRI thinks or speaks. The sidecar keeps
 * the last value until the next message.
 *
 * - `viewer`: she stops, and she turns her body, her head, and her eyes to the camera of the window.
 * - `none`: she returns to her own activity, for example a walk through the room.
 */
const characterAttentionSchema = strictObject({
  target: picklist(['viewer', 'none']),
})

/**
 * What the character does. The renderer decides it, and the sidecar decides where in its room she does it. The sidecar
 * keeps the last value until the next message.
 *
 * - `watching-screen`: a commentary runs. She goes to a screen of the room and watches it.
 * - `none`: she returns to her own activity, for example a walk through the room.
 */
const characterActivitySchema = strictObject({
  activity: picklist(['watching-screen', 'none']),
})

/**
 * Whether a cloth solver moves the clothes of an MMD model, in place of the MMD physics. The solver needs much of the
 * GPU, so the owner decides it in Settings. The sidecar keeps the last value until the next message, and a new sidecar
 * starts without the solver.
 */
const characterClothSchema = strictObject({
  enabled: boolean(),
})

/**
 * The longest frame of the room screen, in characters of base64. It holds about 1.5 MB of JPEG. A frame of 960 pixels
 * on its long side is far smaller.
 */
export const ROOM_SCREEN_MAX_LENGTH = 2_000_000

/**
 * One frame of the game for the screen of the room, during a commentary. The renderer takes it from the capture of
 * perception, so the rules of perception hold. The frame stays in memory, and the sidecar does not write it to disk.
 */
const roomScreenSchema = strictObject({
  /** A JPEG in base64, with no `data:` prefix. */
  image: pipe(string(), nonEmpty(), maxLength(ROOM_SCREEN_MAX_LENGTH), regex(/^[\d+/a-z]+={0,2}$/i)),
})

/** The limits of one chat feed. The sidecar refuses a feed over them, so the renderer cuts its feed to them. */
export const CHAT_FEED_LIMITS = {
  /** The most lines. The panel of a window shows fewer, so a longer feed has no reader. */
  entries: 8,
  /** The longest name of a speaker, in UTF-16 code units. */
  nameLength: 60,
  /** The longest text of one line, in UTF-16 code units. The renderer keeps the end of a longer text. */
  textLength: 800,
} as const

/**
 * The newest lines of the chat, for a sidecar window that shows them. The sidecar only shows the lines, and the owner
 * writes in the chat of AIRI. Each message holds the whole feed, so the sidecar keeps no chat state. The lines stay in
 * memory, and the sidecar does not log them.
 */
const chatFeedSchema = strictObject({
  /** The lines, the oldest first. An empty list clears the panel. */
  entries: pipe(
    array(strictObject({
      /** `user`: the owner said it. `assistant`: the character said it. */
      role: picklist(['user', 'assistant']),
      /** The name that the chat shows for the speaker. */
      name: pipe(textSchema, maxLength(CHAT_FEED_LIMITS.nameLength)),
      text: pipe(textSchema, maxLength(CHAT_FEED_LIMITS.textLength)),
    })),
    maxLength(CHAT_FEED_LIMITS.entries),
  ),
})

/** What Electron main sends to a display sidecar. A sidecar answers an invalid message with `character.error`. */
export const HostMessageSchema = variant('type', [
  strictObject({
    type: literal('host.scene.apply'),
    payload: strictObject({
      /** `pmx`: the textures load from paths relative to `path`, so the file stays in the folder of its package. */
      format: picklist(['vrm', 'pmx']),
      modelId: textSchema,
      name: textSchema,
      path: textSchema,
    }),
  }),
  strictObject({
    type: literal('host.character.idle'),
    payload: strictObject({
      path: textSchema,
    }),
  }),
  strictObject({
    type: literal('host.character.expression'),
    payload: strictObject({
      name: textSchema,
      intensity: weightSchema,
      /** How long the expression stays before it returns to neutral. Without a value, the sidecar uses its default. */
      holdMs: optional(positiveNumberSchema),
    }),
  }),
  strictObject({
    type: literal('host.character.gesture'),
    payload: characterGestureSchema,
  }),
  strictObject({
    type: literal('host.character.frame'),
    payload: characterFrameSchema,
  }),
  strictObject({
    type: literal('host.character.attention'),
    payload: characterAttentionSchema,
  }),
  strictObject({
    type: literal('host.character.activity'),
    payload: characterActivitySchema,
  }),
  strictObject({
    type: literal('host.character.cloth'),
    payload: characterClothSchema,
  }),
  strictObject({
    type: literal('host.room.screen'),
    payload: roomScreenSchema,
  }),
  strictObject({
    type: literal('host.chat.feed'),
    payload: chatFeedSchema,
  }),
  strictObject({
    type: literal('host.shutdown'),
  }),
])

/** Where a sidecar can show the character. `spatial-reality-display` is a Sony display, for example the ELF-MN1. */
export const STAGE_OUTPUTS = ['window', 'spatial-reality-display'] as const

const stageOutputSchema = picklist(STAGE_OUTPUTS)

/**
 * The output that the host asked for and the output that the sidecar shows. They differ when the build of the sidecar
 * cannot show the request, for example a Unity build without the Sony plugin.
 */
export const StageOutputReportSchema = strictObject({
  output: stageOutputSchema,
  requestedOutput: stageOutputSchema,
})

/** What a display sidecar sends to Electron main. */
export const SidecarMessageSchema = variant('type', [
  strictObject({
    type: literal('stage.ready'),
    /** A sidecar with one output, for example the Godot stage, sends no payload. */
    payload: optional(StageOutputReportSchema),
  }),
  strictObject({
    type: literal('stage.fatal'),
    payload: strictObject({
      message: string(),
    }),
  }),
  /**
   * The sidecar still runs its main loop. The Unity stage sends it every 2 seconds from that loop, so a loop that stops
   * also stops this message. A sidecar that never sends it gets no watch.
   */
  strictObject({
    type: literal('stage.alive'),
  }),
  strictObject({
    type: literal('scene.applied'),
    payload: strictObject({
      modelId: textSchema,
      avatarBounds: StageAvatarBoundsPayloadSchema,
    }),
  }),
  strictObject({
    type: literal('scene.error'),
    payload: strictObject({
      message: string(),
    }),
  }),
  strictObject({
    type: literal('character.error'),
    payload: strictObject({
      message: string(),
      /** The `type` of the host message that failed. */
      type: string(),
    }),
  }),
])

export type HostMessage = InferOutput<typeof HostMessageSchema>
export type SidecarMessage = InferOutput<typeof SidecarMessageSchema>
export type CharacterGesture = InferOutput<typeof characterGestureSchema>
export type CharacterFrame = InferOutput<typeof characterFrameSchema>
export type CharacterAttentionTarget = InferOutput<typeof characterAttentionSchema>['target']
export type CharacterActivity = InferOutput<typeof characterActivitySchema>['activity']
export type ChatFeedEntry = InferOutput<typeof chatFeedSchema>['entries'][number]
export type StageOutput = InferOutput<typeof stageOutputSchema>
export type StageOutputReport = InferOutput<typeof StageOutputReportSchema>

/**
 * Parses a message for a sidecar.
 *
 * Use when:
 * - Electron main receives a signal from a renderer and is about to forward it.
 */
export function parseHostMessage(value: unknown): HostMessage {
  const result = safeParse(HostMessageSchema, value)
  if (!result.success)
    throw new Error('Invalid stage sidecar host message.')

  return result.output
}

/**
 * Parses a message from a sidecar.
 *
 * Use when:
 * - Electron main reads the WebSocket of a sidecar.
 */
export function parseSidecarMessage(value: unknown): SidecarMessage {
  const result = safeParse(SidecarMessageSchema, value)
  if (!result.success)
    throw new Error('Invalid stage sidecar message.')

  return result.output
}

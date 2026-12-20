import type { ChatRequestOptions } from '@proj-airi/provider-inference'
import type {} from 'pinia-plugin-synced'
import type { InferOutput } from 'valibot'

import { defineProfileSettingFamily, getProfileSettingValue, setProfileSettingValue } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'
import { picklist, record, safeParse, string } from 'valibot'
import { shallowRef } from 'vue'

/**
 * How much the chat model reasons. `default` sends no request, so the provider or the model decides. `low`, `medium`,
 * and `high` turn reasoning on, and a provider with only on and off treats them all as on.
 */
export const REASONING_LEVELS = ['default', 'off', 'low', 'medium', 'high'] as const

export type ReasoningLevel = typeof REASONING_LEVELS[number]

/** The reasoning of autonomous speech: a level of its own, or `same` as the replies to the owner. */
export type AutonomousReasoningLevel = ReasoningLevel | 'same'

/**
 * How long a reply to the owner is. `auto` follows the owner's message, and `free` gives no instruction. A live check on
 * 2026-11-04 found replies of 4 to 6 paragraphs also to "see you later", because only autonomous lines had a length.
 */
export const REPLY_LENGTHS = ['auto', 'short', 'normal', 'long', 'free'] as const

export type ReplyLength = typeof REPLY_LENGTHS[number]

/** Which turns a request is for. Autonomous turns are small talk, commentary, and idle speech. */
export type ReasoningUse = 'reply' | 'autonomous'

/**
 * Whether a chat model reads images, as the owner set it. `catalog` follows the model list of the provider. Many lists
 * leave image input out, for example OpenAI-compatible servers, so the owner can say it.
 */
export type ImageInputChoice = 'catalog' | 'reads' | 'no-images'

/** The key of a model in the image input settings. */
function imageInputKey(provider: string, model: string) {
  return `${provider}/${model}`
}

const ImageInputSchema = record(string(), picklist(['reads', 'no-images']))

/** The request policies of the chat model, one setting for each policy, for example `consciousness.reasoning`. */
const consciousnessSettingKey = defineProfileSettingFamily('consciousness', { syncGroup: 'preferences' })

function loadImageInput(): InferOutput<typeof ImageInputSchema> {
  const parsed = safeParse(ImageInputSchema, getProfileSettingValue(consciousnessSettingKey('image-input')))
  return parsed.success ? parsed.output : {}
}

function loadEnabled(key: string) {
  const stored = getProfileSettingValue<boolean | string>(consciousnessSettingKey(key))
  return stored === true || stored === 'true'
}

function persistEnabled(key: string, value: boolean) {
  setProfileSettingValue(consciousnessSettingKey(key), value)
}

function loadLevel<T extends string>(key: string, levels: readonly T[]): T | undefined {
  const stored = getProfileSettingValue<string>(consciousnessSettingKey(key))
  return levels.find(level => level === stored)
}

function persistLevel(key: string, value: string) {
  setProfileSettingValue(consciousnessSettingKey(key), value)
}

function loadReplyLevel(): ReasoningLevel {
  const stored = loadLevel('reasoning-level', REASONING_LEVELS)
  if (stored)
    return stored
  // NOTICE:
  // The old on and off switch keeps its requests: on was a medium effort, off was disabled.
  // Source: consciousness.reasoning, written before step 5-0 of ADR 2026-10-28.
  // Removal condition: the release after the levels ship, when no device keeps the old key.
  return loadEnabled('reasoning') ? 'medium' : 'off'
}

/** The request options of a reasoning level. `default` has none, so the provider decides. */
export function chatRequestOptionsOf(level: ReasoningLevel): ChatRequestOptions | undefined {
  switch (level) {
    case 'default':
      return undefined
    case 'off':
      return { reasoning: 'disabled' }
    default:
      return { reasoning: 'enabled', effort: level }
  }
}

/**
 * Stores request policies for the consciousness module.
 *
 * Consciousness chat request preparation reads this state before inference.
 * Each provider maps the reasoning level to its own request fields.
 */
export const useConsciousnessSettingsStore = defineStore('consciousness-settings', () => {
  // Pinia owns live cross-window state. Only synchronized actions write the
  // durable value, so a follower cannot persist an uncommitted proposal.
  const reasoningLevel = shallowRef<ReasoningLevel>(loadReplyLevel())
  const autonomousReasoningLevel = shallowRef<AutonomousReasoningLevel>(loadLevel('autonomous-reasoning-level', [...REASONING_LEVELS, 'same'] as const) ?? 'same')
  const imageInput = shallowRef(loadImageInput())
  const replyLength = shallowRef<ReplyLength>(loadLevel('reply-length', REPLY_LENGTHS) ?? 'auto')
  const temperatureEnabled = shallowRef(loadEnabled('temperature-enabled'))
  const topPEnabled = shallowRef(loadEnabled('top-p-enabled'))

  async function setReasoningLevel(value: ReasoningLevel) {
    reasoningLevel.value = value
    persistLevel('reasoning-level', value)
  }

  async function setAutonomousReasoningLevel(value: AutonomousReasoningLevel) {
    autonomousReasoningLevel.value = value
    persistLevel('autonomous-reasoning-level', value)
  }

  async function setReplyLength(value: ReplyLength) {
    replyLength.value = value
    persistLevel('reply-length', value)
  }

  function persistImageInput() {
    setProfileSettingValue(consciousnessSettingKey('image-input'), { ...imageInput.value })
  }

  /** Sets whether a model reads images. `catalog` removes the choice of the owner. */
  async function setImageInput(provider: string, model: string, choice: ImageInputChoice) {
    const { [imageInputKey(provider, model)]: _old, ...rest } = imageInput.value
    imageInput.value = choice === 'catalog' ? rest : { ...rest, [imageInputKey(provider, model)]: choice }
    persistImageInput()
  }

  /** Replaces the choices for every model, for a backup file. */
  async function replaceImageInput(choices: InferOutput<typeof ImageInputSchema>) {
    imageInput.value = { ...choices }
    persistImageInput()
  }

  /** The choice of the owner for a model, or `catalog` without one. */
  function imageInputChoiceOf(provider: string, model: string): ImageInputChoice {
    return imageInput.value[imageInputKey(provider, model)] ?? 'catalog'
  }

  /**
   * Whether a model reads images: the choice of the owner, or else the model list of the provider.
   *
   * @param provider The chat provider of the model.
   * @param model The id of the model.
   * @param catalogVision What the model list says, or undefined when it says nothing.
   */
  function readsImages(provider: string, model: string, catalogVision: boolean | undefined) {
    const choice = imageInputChoiceOf(provider, model)
    return choice === 'catalog' ? catalogVision === true : choice === 'reads'
  }

  async function setTemperatureEnabled(value: boolean) {
    temperatureEnabled.value = value
    persistEnabled('temperature-enabled', value)
  }

  async function setTopPEnabled(value: boolean) {
    topPEnabled.value = value
    persistEnabled('top-p-enabled', value)
  }

  /** The reasoning level of a turn. Autonomous speech follows the replies unless it has a level of its own. */
  function levelFor(use: ReasoningUse): ReasoningLevel {
    return use === 'autonomous' && autonomousReasoningLevel.value !== 'same' ? autonomousReasoningLevel.value : reasoningLevel.value
  }

  async function resetState() {
    await setReasoningLevel('off')
    await setAutonomousReasoningLevel('same')
    await setReplyLength('auto')
    await replaceImageInput({})
    await setTemperatureEnabled(false)
    await setTopPEnabled(false)
  }

  return {
    reasoningLevel,
    autonomousReasoningLevel,
    replyLength,
    imageInput,
    temperatureEnabled,
    topPEnabled,
    setReasoningLevel,
    setAutonomousReasoningLevel,
    setReplyLength,
    setImageInput,
    replaceImageInput,
    imageInputChoiceOf,
    readsImages,
    setTemperatureEnabled,
    setTopPEnabled,
    levelFor,
    resetState,
  }
}, {
  synced: {
    actions: ['resetState', 'setReasoningLevel', 'setAutonomousReasoningLevel', 'setReplyLength', 'setImageInput', 'replaceImageInput', 'setTemperatureEnabled', 'setTopPEnabled'],
    state: true,
  },
})

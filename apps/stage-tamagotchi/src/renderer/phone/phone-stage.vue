<script setup lang="ts">
import type { GestureClipSource } from '@proj-airi/stage-shared/body-motion'

import type { PhoneCharacterModel } from '../../shared/phone'
import type { PhoneGesture } from '../../shared/phone/live'
import type { LineContext } from './line'

import { defineInvokeHandler } from '@moeru/eventa'
import { decodeBase64 } from '@moeru/std/base64'
import { MMD as MMDScene } from '@proj-airi/stage-ui-mmd/components/scenes'
import { animations } from '@proj-airi/stage-ui-three/assets/vrm'
import { onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { phoneBearing, phoneEmotion, phonePlayGesture, phoneStopGesture } from '../../shared/phone/live'
import { modelAddress } from './api'

const props = defineProps<{
  model: PhoneCharacterModel
  paused: boolean
  thinking: boolean
  /** The line that moves her now. */
  line?: LineContext
  audioContext: AudioContext
  connectSpeech: (node: AudioNode) => () => void
}>()

const emit = defineEmits<{
  error: [error: unknown]
}>()

/** The model stands and can move. */
const ready = defineModel<boolean>('ready', { default: false })

/** The video memory for the textures of a model. Most models fit without a change. A heavy one alone needs a gigabyte. */
const textureBudget = 192 * 1024 * 1024

const { t } = useI18n()
const scene = useTemplateRef<InstanceType<typeof MMDScene>>('scene')
const sceneState = ref<'pending' | 'loading' | 'mounted'>('pending')
const mood = ref(0)
watch(sceneState, (state) => {
  ready.value = state === 'mounted'
}, { immediate: true })
onScopeDispose(() => {
  ready.value = false
})

/** The motion files that AIRI sent already. It sends each one once. */
const files = new Map<string, ArrayBuffer>()

function gestureSource(gesture: PhoneGesture): GestureClipSource | undefined {
  if (gesture.kind === 'keys')
    return gesture as GestureClipSource
  if (gesture.data !== undefined)
    files.set(gesture.id, new Uint8Array(decodeBase64(gesture.data)).buffer)
  const vrma = files.get(gesture.id)
  return vrma && { kind: 'vrma', id: gesture.id, part: gesture.part, vrma }
}

watch(() => props.line, (line, _, onCleanup) => {
  if (!line)
    return
  const stops = [
    line.on(phoneEmotion, ({ body }) => {
      if (body)
        scene.value?.setEmotion(body.name, body.intensity, body.withMotion, body.holdMs)
    }),
    line.on(phoneStopGesture, () => scene.value?.stopGesture()),
    line.on(phoneBearing, ({ body }) => {
      mood.value = body?.mood ?? 0
    }),
    defineInvokeHandler(line, phonePlayGesture, async (gesture) => {
      const source = gestureSource(gesture)
      return source ? await scene.value?.playGesture(source) ?? false : false
    }),
  ]
  onCleanup(() => stops.forEach(stop => stop()))
}, { immediate: true })
</script>

<template>
  <div :class="['relative h-full w-full']">
    <MMDScene
      ref="scene"
      v-model:state="sceneState"
      :class="['h-full w-full']"
      :model-src="modelAddress(props.model.id)"
      :model-id="props.model.id"
      :default-idle-animation-url="animations.idleLoop.toString()"
      :texture-budget="textureBudget"
      :paused="props.paused"
      :thinking="props.thinking"
      :mood="mood"
      :audio-context="props.audioContext"
      :connect-speech="props.connectSpeech"
      @error="emit('error', $event)"
    />
    <p v-if="sceneState !== 'mounted'" role="status" :class="['absolute inset-x-0 top-1/3 m-0 px-6', 'text-center text-sm text-neutral-700 dark:text-neutral-100']">
      {{ t('tamagotchi.stage.phone.loading', { name: props.model.name }) }}
    </p>
  </div>
</template>

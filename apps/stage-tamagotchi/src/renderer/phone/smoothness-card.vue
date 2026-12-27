<script setup lang="ts">
import type { Smoothness } from './smoothness'

import { sleep } from '@moeru/std'
import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { Button } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { measureFrames, summarizeFrames } from './smoothness'

/** The ways to show her that the owner compares. */
const trials = [
  { id: 'standard', sway: true, renderScale: 1 },
  { id: 'without-sway', sway: false, renderScale: 1 },
  { id: 'lower-resolution', sway: true, renderScale: 0.6 },
] as const
type TrialId = typeof trials[number]['id']

/** The hair settles and the canvas gets its new size in this time. */
const settleMs = 2_000
const trialMs = 10_000

const { t } = useI18n()
const KEY = 'tamagotchi.stage.phone.smoothness'
const { physicsEnabled, renderScale } = storeToRefs(useMMD())

const running = ref<TrialId>()
const interrupted = ref(false)
const results = shallowRef<Partial<Record<TrialId, Smoothness>>>({})

const stop = new AbortController()
onScopeDispose(() => stop.abort())

async function measure() {
  const before = { sway: physicsEnabled.value, renderScale: renderScale.value }
  results.value = {}
  interrupted.value = false
  try {
    for (const trial of trials) {
      running.value = trial.id
      physicsEnabled.value = trial.sway
      renderScale.value = trial.renderScale
      await sleep(settleMs)
      results.value = { ...results.value, [trial.id]: summarizeFrames(await measureFrames(trialMs, stop.signal)) }
    }
  }
  catch {
    // The owner left the page, so the numbers so far do not compare.
    interrupted.value = true
  }
  finally {
    running.value = undefined
    physicsEnabled.value = before.sway
    renderScale.value = before.renderScale
  }
}

/** A warm phone slows down after some minutes. The latest frame rate beside the first one shows it. */
const first = ref<number>()
const latest = ref<number>()
const minutes = ref(0)
async function watchHeat() {
  const start = Date.now()
  while (!stop.signal.aborted) {
    try {
      const { framesPerSecond } = summarizeFrames(await measureFrames(trialMs, stop.signal))
      // The trials change how much work a frame is.
      if (!running.value) {
        first.value ??= framesPerSecond
        latest.value = framesPerSecond
        minutes.value = Math.floor((Date.now() - start) / 60_000)
      }
    }
    catch {
      await sleep(1_000)
    }
  }
}
void watchHeat()

/** Names the graphics chip, because the numbers mean little without it. */
const device = computed(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const chip = info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return [chip, `${screen.width}×${screen.height} @${window.devicePixelRatio.toFixed(1)}`].filter(Boolean).join(' · ')
})
</script>

<template>
  <section
    :class="[
      'rounded-2xl p-4',
      'flex flex-col gap-3',
      'bg-white/80 backdrop-blur-md dark:bg-neutral-900/80',
      'text-sm text-neutral-800 dark:text-neutral-100',
    ]"
  >
    <header :class="['flex items-center justify-between gap-3']">
      <h1 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.title`) }}
      </h1>
      <Button size="sm" :disabled="running !== undefined" @click="measure">
        {{ t(running ? `${KEY}.measuring` : `${KEY}.measure`) }}
      </Button>
    </header>

    <p v-if="interrupted" role="alert" :class="['m-0', 'text-xs text-red-600 dark:text-red-400']">
      {{ t(`${KEY}.interrupted`) }}
    </p>

    <dl :class="['m-0', 'flex flex-col gap-1.5']">
      <div v-for="trial in trials" :key="trial.id" :data-testid="`trial-${trial.id}`" :class="['flex items-baseline justify-between gap-3']">
        <dt :class="[running === trial.id ? 'font-medium' : '']">
          {{ t(`${KEY}.trials.${trial.id}`) }}
        </dt>
        <dd :class="['m-0', 'text-right tabular-nums']">
          {{ results[trial.id] ? t(`${KEY}.result`, { fps: results[trial.id]!.framesPerSecond, slowest: results[trial.id]!.slowest }) : '–' }}
        </dd>
      </div>
      <div :class="['flex items-baseline justify-between gap-3']">
        <dt>{{ t(`${KEY}.heat`, { minutes }) }}</dt>
        <dd :class="['m-0', 'text-right tabular-nums']">
          {{ latest === undefined ? '–' : t(`${KEY}.heat-result`, { first, latest }) }}
        </dd>
      </div>
    </dl>

    <p :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
      {{ device }}
    </p>
  </section>
</template>

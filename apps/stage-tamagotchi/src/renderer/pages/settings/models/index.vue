<script setup lang="ts">
import type {
  StageViewErrorPayload,
  StageViewPatch,
  StageViewSnapshotPayload,
} from '@proj-airi/stage-shared/godot-stage'
import type { StageOutput } from '@proj-airi/stage-shared/stage-sidecar'
import type { DisplayModel } from '@proj-airi/stage-ui/stores/display-models'
import type { SelectOptionItem } from '@proj-airi/ui'

import type {
  ElectronGodotStageSceneInputPayload,
  ElectronGodotStageStatus,
} from '../../../../shared/eventa'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { ModelSettingsPanel } from '@proj-airi/stage-ui/components/scenarios/settings/model-settings'
import { useAnalytics } from '@proj-airi/stage-ui/composables'
import { useSettings } from '@proj-airi/stage-ui/stores/settings'
import { Alert, FieldCheckbox, GhostButton, Select } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  electronGodotStageApplySceneInput,
  electronGodotStageApplyViewPatch,
  electronGodotStageGetStatus,
  electronGodotStageGetViewSnapshot,
  electronGodotStageRequestViewSnapshot,
  electronGodotStageStart,
  electronGodotStageStatusChanged,
  electronGodotStageStop,
  electronGodotStageViewSnapshotChanged,
  electronGodotStageViewStateError,
} from '../../../../shared/eventa'
import { readDisplayModelFile } from '../../../composables/display-model-file'
import { useModelSettingsRuntimeSnapshot } from '../../../composables/model-settings-runtime-snapshot'
import { useUnityStageSwitch } from '../../../composables/unity-stage'
import { assertGodotSceneInputSupportedDisplayModel } from './godot-scene-input'
import { createGodotViewPatchQueue } from './godot-view-patch-queue'
import {
  resolveGodotViewSessionTransition,
  shouldAcceptGodotViewSessionEvent,
} from './godot-view-session'

const settingsStore = useSettings()
const { stageModelRenderer, stageModelSelectedDisplayModel } = storeToRefs(settingsStore)
const context = useElectronEventaContext()
const applyGodotStageSceneInput = useElectronEventaInvoke(electronGodotStageApplySceneInput)
const applyGodotStageViewPatch = useElectronEventaInvoke(electronGodotStageApplyViewPatch)
const getGodotStageStatus = useElectronEventaInvoke(electronGodotStageGetStatus)
const getGodotStageViewSnapshot = useElectronEventaInvoke(electronGodotStageGetViewSnapshot)
const requestGodotStageViewSnapshot = useElectronEventaInvoke(electronGodotStageRequestViewSnapshot)
const startGodotStage = useElectronEventaInvoke(electronGodotStageStart)
const stopGodotStage = useElectronEventaInvoke(electronGodotStageStop)

const palette = ref<string[]>([])
const godotStageError = ref<string>()
const godotStageStatus = ref<ElectronGodotStageStatus>({
  state: 'stopped',
  pid: null,
  updatedAt: 0,
})
const switchingGodotStage = ref(false)
const godotViewError = ref<StageViewErrorPayload>()
const godotViewSnapshot = ref<StageViewSnapshotPayload | null>(null)
const { runtimeSnapshot } = useModelSettingsRuntimeSnapshot()

let sceneSyncGeneration = 0
let godotSessionEpoch = 0
let disposeGodotStageStatusListener: (() => void) | undefined
let disposeGodotViewSnapshotListener: (() => void) | undefined
let disposeGodotViewErrorListener: (() => void) | undefined

const usesGodotStage = computed(() => stageModelRenderer.value === 'godot')
const godotToggleLabel = computed(() => usesGodotStage.value
  ? 'Back to Built-in Stage'
  : 'Switch to Godot Stage (Experimental)')
const godotStatusMessage = computed(() => {
  if (godotStageError.value)
    return godotStageError.value

  if (godotStageStatus.value.state === 'error')
    return godotStageStatus.value.lastError

  return undefined
})
const godotViewControlsLocked = computed(() => {
  return godotStageStatus.value.state !== 'running' || !godotViewSnapshot.value
})

function createStoppedGodotStageStatus(): ElectronGodotStageStatus {
  return {
    state: 'stopped',
    pid: null,
    updatedAt: Date.now(),
  }
}

async function createSceneInputPayload(model: DisplayModel): Promise<ElectronGodotStageSceneInputPayload> {
  assertGodotSceneInputSupportedDisplayModel(model)

  return {
    modelId: model.id,
    format: 'vrm',
    name: model.name,
    ...await readDisplayModelFile(model),
  }
}

function nextGodotSessionEpoch() {
  godotSessionEpoch += 1
  return godotSessionEpoch
}

function isCurrentGodotSession(epoch: number) {
  return epoch === godotSessionEpoch
}

function setGodotViewError(error: unknown, fallbackMessage: string) {
  godotViewError.value = {
    code: 'invalid-payload',
    message: errorMessageFrom(error) ?? fallbackMessage,
  }
}

async function refreshGodotStageStatus() {
  try {
    applyGodotStageStatus(await getGodotStageStatus())
  }
  catch (error) {
    applyGodotStageStatus(createStoppedGodotStageStatus())
    godotStageError.value = errorMessageFrom(error) ?? 'Failed to query Godot stage status.'
  }
}

async function refreshGodotViewSnapshot(epoch = godotSessionEpoch) {
  try {
    const snapshot = await getGodotStageViewSnapshot()
    if (!isCurrentGodotSession(epoch))
      return

    godotViewSnapshot.value = snapshot
    godotViewError.value = undefined
  }
  catch (error) {
    if (!isCurrentGodotSession(epoch))
      return

    setGodotViewError(error, 'Failed to query Godot stage view state.')
  }
}

async function applyGodotViewPatchNow(patch: StageViewPatch) {
  const epoch = godotSessionEpoch

  try {
    await applyGodotStageViewPatch(patch)
    if (!isCurrentGodotSession(epoch))
      return

    godotViewError.value = undefined
  }
  catch (error) {
    if (!isCurrentGodotSession(epoch))
      return

    setGodotViewError(error, 'Failed to apply Godot stage view patch.')
  }
}

const godotViewPatchQueue = createGodotViewPatchQueue({
  applyPatch: applyGodotViewPatchNow,
  intervalMs: 50,
})

function endGodotViewSession() {
  nextGodotSessionEpoch()
  sceneSyncGeneration += 1
  godotViewSnapshot.value = null
  godotViewError.value = undefined
  godotViewPatchQueue.reset()
}

function beginGodotViewSession() {
  const epoch = nextGodotSessionEpoch()
  godotViewSnapshot.value = null
  godotViewError.value = undefined
  godotViewPatchQueue.reset()
  void refreshGodotViewSnapshot(epoch)
  void handleGodotViewSnapshotRequest(epoch)
}

function applyGodotStageStatus(next: ElectronGodotStageStatus) {
  const previousState = godotStageStatus.value.state
  godotStageStatus.value = next

  const transition = resolveGodotViewSessionTransition(previousState, next.state)
  if (transition.end) {
    endGodotViewSession()
    return
  }

  if (transition.begin)
    beginGodotViewSession()
}

function handleGodotViewPatch(patch: StageViewPatch) {
  godotViewPatchQueue.enqueue(patch)
}

async function handleGodotViewSnapshotRequest(epoch = godotSessionEpoch) {
  try {
    await requestGodotStageViewSnapshot()
    if (!isCurrentGodotSession(epoch))
      return

    godotViewError.value = undefined
  }
  catch (error) {
    if (!isCurrentGodotSession(epoch))
      return

    setGodotViewError(error, 'Failed to request Godot stage view snapshot.')
  }
}

async function syncGodotSceneInput(model: DisplayModel) {
  const syncGeneration = ++sceneSyncGeneration
  const epoch = godotSessionEpoch

  try {
    const payload = await createSceneInputPayload(model)
    if (syncGeneration !== sceneSyncGeneration || !isCurrentGodotSession(epoch))
      return

    await applyGodotStageSceneInput(payload)
    if (syncGeneration !== sceneSyncGeneration || !isCurrentGodotSession(epoch))
      return

    void handleGodotViewSnapshotRequest(epoch)
    godotStageError.value = undefined
  }
  catch (error) {
    if (syncGeneration !== sceneSyncGeneration || !isCurrentGodotSession(epoch))
      return

    godotStageError.value = errorMessageFrom(error) ?? 'Failed to apply model input to Godot stage.'
  }
}

const { t } = useI18n()
const { trackFeatureUsed } = useAnalytics()

// One sidecar draws at a time, so each switch stops the other sidecar before it starts its own.
const unityStage = useUnityStageSwitch(async () => {
  if (usesGodotStage.value)
    applyGodotStageStatus(await stopGodotStage())
})
const unityOutputOptions = computed<SelectOptionItem<StageOutput>[]>(() => [
  {
    label: t('tamagotchi.settings.pages.models.unity-stage.output.window'),
    value: 'window',
    description: t('tamagotchi.settings.pages.models.unity-stage.output.window-description'),
  },
  {
    label: t('tamagotchi.settings.pages.models.unity-stage.output.spatial-reality-display'),
    value: 'spatial-reality-display',
    description: t('tamagotchi.settings.pages.models.unity-stage.output.spatial-reality-display-description'),
  },
])
const unityToggleLabel = computed(() => {
  if (unityStage.waiting.value)
    return t('tamagotchi.settings.pages.models.unity-stage.cancel-waiting')

  return unityStage.active.value
    ? t('tamagotchi.settings.pages.models.unity-stage.back')
    : t('tamagotchi.settings.pages.models.unity-stage.switch')
})

async function handleGodotStageToggle() {
  switchingGodotStage.value = true
  godotStageError.value = undefined
  const enablingGodot = !usesGodotStage.value

  try {
    if (usesGodotStage.value) {
      applyGodotStageStatus(await stopGodotStage())
      settingsStore.restoreBuiltInStageModelRenderer()
      return
    }

    await unityStage.stopIfActive()
    applyGodotStageStatus(await startGodotStage())
    settingsStore.setStageModelRenderer('godot')
  }
  catch (error) {
    godotStageError.value = errorMessageFrom(error) ?? 'Failed to switch Godot stage mode.'
    await refreshGodotStageStatus()
  }
  finally {
    trackFeatureUsed({
      feature_name: enablingGodot ? 'godot_stage_enabled' : 'godot_stage_disabled',
      business_domain: 'stage_rendering',
      entry: 'settings',
      success: godotStageError.value === undefined,
    })
    switchingGodotStage.value = false
  }
}

watch(
  [stageModelRenderer, stageModelSelectedDisplayModel, () => godotStageStatus.value.state],
  ([renderer, model, stageState]) => {
    if (renderer !== 'godot' || stageState !== 'running' || !model)
      return

    void syncGodotSceneInput(model)
  },
  { immediate: true },
)

onMounted(async () => {
  disposeGodotStageStatusListener = context.value.on(electronGodotStageStatusChanged, (event) => {
    if (!event.body)
      return

    applyGodotStageStatus(event.body)
  })

  disposeGodotViewSnapshotListener = context.value.on(electronGodotStageViewSnapshotChanged, (event) => {
    if (!event.body)
      return

    if (!shouldAcceptGodotViewSessionEvent(godotStageStatus.value.state))
      return

    godotViewSnapshot.value = event.body
    godotViewError.value = undefined
  })

  disposeGodotViewErrorListener = context.value.on(electronGodotStageViewStateError, (event) => {
    if (!event.body)
      return

    if (!shouldAcceptGodotViewSessionEvent(godotStageStatus.value.state))
      return

    godotViewError.value = event.body
  })

  await refreshGodotStageStatus()
})

onUnmounted(() => {
  disposeGodotStageStatusListener?.()
  disposeGodotStageStatusListener = undefined
  disposeGodotViewSnapshotListener?.()
  disposeGodotViewSnapshotListener = undefined
  disposeGodotViewErrorListener?.()
  disposeGodotViewErrorListener = undefined
  godotViewPatchQueue.dispose()
})
</script>

<template>
  <div :class="['relative', 'h-full', 'flex flex-col items-center gap-3']">
    <Alert
      v-if="godotStatusMessage"
      :class="['w-full max-w-6xl']"
      tone="danger"
      :title="t('tamagotchi.settings.pages.models.godot-stage-error.title')"
    >
      {{ godotStatusMessage }}
    </Alert>

    <Alert
      v-if="unityStage.errorMessage.value"
      :class="['w-full max-w-6xl']"
      tone="danger"
      :title="t('tamagotchi.settings.pages.models.unity-stage.error-title')"
    >
      {{ unityStage.errorMessage.value }}
    </Alert>

    <Alert
      v-if="unityStage.outputFallback.value"
      :class="['w-full max-w-6xl']"
      tone="warning"
      :title="t('tamagotchi.settings.pages.models.unity-stage.output.fallback-title')"
    >
      {{ t('tamagotchi.settings.pages.models.unity-stage.output.fallback-description') }}
    </Alert>

    <div :class="['relative', 'h-full', 'flex justify-center', 'w-full']">
      <ModelSettingsPanel
        :allow-extract-colors="false"
        :godot-view-error="godotViewError"
        :godot-view-controls-locked="godotViewControlsLocked"
        :godot-view-snapshot="godotViewSnapshot"
        :palette="palette"
        :runtime-snapshot="runtimeSnapshot"
        :settings-class="[
          'w-full',
          'max-w-6xl',
          'h-fit',
          'sm:max-h-[80dvh]',
          'relative',
        ]"
        @patch-godot-view-state="handleGodotViewPatch"
      >
        <template #actions>
          <GhostButton

            :loading="switchingGodotStage"
            :active="usesGodotStage"
            :aria-pressed="usesGodotStage"
            @click="handleGodotStageToggle"
          >
            {{ godotToggleLabel }}
          </GhostButton>
          <GhostButton
            :loading="unityStage.switching.value"
            :active="unityStage.active.value"
            :aria-pressed="unityStage.active.value"
            @click="unityStage.toggle"
          >
            {{ unityToggleLabel }}
          </GhostButton>
          <!-- The output applies when the Unity stage starts, so the choice waits while the stage is active. -->
          <div :class="['w-80 max-w-full']">
            <Select
              v-model="unityStage.output.value"
              :options="unityOutputOptions"
              :disabled="unityStage.active.value || unityStage.switching.value"
              :content-min-width="420"
            />
          </div>
          <FieldCheckbox
            v-model="unityStage.cloth.value"
            :class="['w-full']"
            :label="t('tamagotchi.settings.pages.models.unity-stage.cloth.title')"
            :description="t('tamagotchi.settings.pages.models.unity-stage.cloth.description')"
          />
        </template>
      </ModelSettingsPanel>
    </div>
  </div>

  <div
    v-motion
    :class="[
      'fixed',
      'right--5 top-[calc(100dvh-15rem)] bottom-0 z--1',
      'pointer-events-none flex size-60 items-center justify-center',
      'text-neutral-200/50 dark:text-neutral-600/20',
    ]"
    :initial="{ scale: 0.9, opacity: 0, y: 15 }"
    :enter="{ scale: 1, opacity: 1, y: 0 }"
    :duration="500"
  >
    <div class="i-solar:people-nearby-bold-duotone text-60" />
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.models.title
  subtitleKey: settings.pages.card.title
  descriptionKey: settings.pages.models.description
  icon: i-solar:people-nearby-bold-duotone
  settingsEntry: false
  order: 4
  stageTransition:
    name: slide
    pageSpecificAvailable: true
</route>

<script setup lang="ts">
import { DockButton } from '@proj-airi/ui'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSpatialDisplaySwitch } from '../../../composables/spatial-display-switch'

const { t } = useI18n()
const { onDisplay, press, switching, waiting } = useSpatialDisplaySwitch()

const label = computed(() => {
  if (switching.value)
    return t('tamagotchi.stage.controls-island.spatial-display-switching')
  if (!onDisplay.value)
    return t('tamagotchi.stage.controls-island.show-on-spatial-display')

  // An attached Unity Editor has no time limit, so a press ends the wait.
  return waiting.value
    ? t('tamagotchi.stage.controls-island.cancel-spatial-display')
    : t('tamagotchi.stage.controls-island.leave-spatial-display')
})
</script>

<template>
  <DockButton
    data-testid="controls-island-display"
    icon="i-mingcute:cube-3d-line"
    :label="label"
    :pressed="onDisplay"
    :loading="switching"
    @click="press"
  />
</template>

<script setup lang="ts">
import { useAutomaticResponseStore } from '@proj-airi/stage-ui/stores/automatic-response'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ControlButtonTooltip from './control-button-tooltip.vue'
import ControlButton from './control-button.vue'

defineProps<{
  buttonStyle: string
  iconClass: string
}>()

const { t } = useI18n()
const automaticResponse = useAutomaticResponseStore()
const { enabled } = storeToRefs(automaticResponse)

const label = computed(() => enabled.value
  ? t('tamagotchi.stage.controls-island.pause-automatic-responses')
  : t('tamagotchi.stage.controls-island.resume-automatic-responses'))
</script>

<template>
  <ControlButtonTooltip side="inward" as-child>
    <ControlButton
      data-testid="controls-island-response"
      :button-style
      :aria-label="label"
      :aria-pressed="enabled"
      @click="automaticResponse.toggle()"
    >
      <!-- The face sleeps while the character starts nothing on its own. -->
      <div
        :class="[
          iconClass,
          enabled
            ? 'i-solar:smile-circle-outline text-primary-600 dark:text-primary-300'
            : 'i-solar:sleeping-circle-outline text-neutral-800 dark:text-neutral-300',
        ]"
      />
    </ControlButton>
    <template #tooltip>
      {{ label }}
    </template>
  </ControlButtonTooltip>
</template>

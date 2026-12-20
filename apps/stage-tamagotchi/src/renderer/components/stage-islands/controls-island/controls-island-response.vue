<script setup lang="ts">
import { useAutomaticResponseStore } from '@proj-airi/stage-ui/stores/automatic-response'
import { DockButton } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{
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
  <DockButton
    data-testid="controls-island-response"
    :label="label"
    :pressed="enabled"
    @click="automaticResponse.toggle()"
  >
    <!-- The moon shows while the character starts nothing on its own. -->
    <span :class="[enabled ? 'i-mingcute:emoji-line' : 'i-mingcute:sleep-line', iconClass]" />
  </DockButton>
</template>

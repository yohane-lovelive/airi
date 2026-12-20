<script setup lang="ts">
import { usePerceptionIndicator } from '@proj-airi/stage-ui/composables/use-perception-indicator'
import { DockButton } from '@proj-airi/ui'

defineProps<{
  iconClass: string
}>()

// The button always shows, so the owner sees whether the character sees the screen, and changes it with one click.
const { supported, active, recording, icon, label, press } = usePerceptionIndicator()
</script>

<template>
  <DockButton
    v-if="supported"
    data-testid="controls-island-perception"
    :label="label"
    :pressed="active"
    @click="press"
  >
    <span :class="[iconClass, icon, recording ? 'text-red-500 dark:text-red-400' : '']" />
  </DockButton>
</template>

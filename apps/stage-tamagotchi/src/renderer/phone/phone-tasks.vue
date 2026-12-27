<script setup lang="ts">
import type { PhoneTask } from '../../shared/phone/live'

import { errorMessageFrom } from '@moeru/std'
import { DoubleCheckButton } from '@proj-airi/ui'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { runningTaskStatuses } from './tasks'

const props = defineProps<{
  tasks: PhoneTask[]
  stop: (id: string) => Promise<void>
}>()

const { t, locale } = useI18n()
const KEY = 'settings.pages.modules.hermes-agent.tasks'
const stopping = ref<string>()
const failure = ref<string>()

const shown = computed(() => props.tasks.map(task => ({
  ...task,
  running: runningTaskStatuses.includes(task.status),
  startedLabel: new Date(task.startedAt).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' }),
})))

async function stopTask(id: string) {
  stopping.value = id
  failure.value = undefined
  try {
    await props.stop(id)
  }
  catch (error) {
    failure.value = errorMessageFrom(error) ?? ''
  }
  finally {
    stopping.value = undefined
  }
}
</script>

<template>
  <div :class="['flex flex-col gap-3', 'text-sm text-neutral-800 dark:text-neutral-100']">
    <p v-if="failure !== undefined" role="alert" :class="['m-0', 'break-words text-red-600 dark:text-red-400']">
      {{ t(`${KEY}.stop-failed`, { message: failure }) }}
    </p>
    <p v-if="shown.length === 0" :class="['m-0', 'text-neutral-500 dark:text-neutral-400']">
      {{ t(`${KEY}.empty`) }}
    </p>
    <ul v-else :class="['m-0 list-none p-0', 'flex flex-col gap-2']">
      <li v-for="task in shown" :key="task.id" :class="['rounded-xl p-3', 'flex flex-col gap-1.5', 'bg-neutral-100 dark:bg-neutral-800']">
        <p :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
          {{ t(`${KEY}.status.${task.status}`) }} · {{ task.startedLabel }}
        </p>
        <p :class="['m-0', 'break-words']">
          {{ task.request }}
        </p>
        <p v-if="task.running && task.step" :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
          {{ t('tamagotchi.stage.phone.tasks.step', { step: task.step }) }}
        </p>
        <details v-if="task.output" :class="['text-neutral-600 dark:text-neutral-300']">
          <summary :class="['cursor-pointer py-1.5']">
            {{ t(`${KEY}.report`) }}
          </summary>
          <p :class="['m-0', 'whitespace-pre-wrap break-words']">
            {{ task.output }}
          </p>
        </details>
        <DoubleCheckButton v-if="task.running" variant="secondary" :loading="stopping === task.id" @confirm="stopTask(task.id)">
          {{ t(`${KEY}.stop`) }}
          <template #confirm>
            {{ t('tamagotchi.stage.phone.tasks.confirm-stop') }}
          </template>
          <template #cancel>
            {{ t('tamagotchi.stage.phone.tasks.keep') }}
          </template>
        </DoubleCheckButton>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { HermesTask } from '../../../../shared/eventa/hermes-agent'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useHermesAgentStore } from '@proj-airi/stage-ui/stores/modules/hermes-agent'
import { Button, FieldCheckbox, FieldInput, SettingsCard } from '@proj-airi/ui'
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { hermesAgentCheck, hermesAgentGetConfig, hermesAgentSetConfig, hermesTaskList, hermesTaskStop } from '../../../../shared/eventa/hermes-agent'
import { useTamagotchiHermesAgentStore } from '../../../stores/tools/hermes-agent'

const { t, locale } = useI18n()
const KEY = 'settings.pages.modules.hermes-agent'

const settings = useHermesAgentStore()
const toolsStore = useTamagotchiHermesAgentStore()
const getConfig = useElectronEventaInvoke(hermesAgentGetConfig)
const setConfig = useElectronEventaInvoke(hermesAgentSetConfig)
const checkConnection = useElectronEventaInvoke(hermesAgentCheck)
const listTasks = useElectronEventaInvoke(hermesTaskList)
const stopTask = useElectronEventaInvoke(hermesTaskStop)

const baseUrl = ref('')
const key = ref('')
const hasKey = ref(false)
const keyPreview = ref('')
const busy = ref(false)
/** The line under the buttons. The template translates it, so it follows a change of the language. */
const status = ref<{ key: 'saved' | 'testing' | 'reachable' | 'failed', message?: string }>()

const tasks = ref<HermesTask[]>([])
const stopError = ref<string>()

async function readConfig() {
  const config = await getConfig()
  baseUrl.value = config.baseUrl
  hasKey.value = config.hasKey
  keyPreview.value = config.keyPreview
}

/** Stores the form. An empty key field keeps the stored key, so the owner can change the port alone. */
async function save() {
  const saved = await setConfig({ baseUrl: baseUrl.value, ...(key.value.trim() ? { key: key.value } : {}) })
  baseUrl.value = saved.baseUrl
  key.value = ''
  hasKey.value = saved.hasKey
  keyPreview.value = saved.keyPreview
  await toolsStore.refresh()
}

async function run(done: 'saved' | 'reachable', action: () => Promise<unknown>) {
  busy.value = true
  try {
    await action()
    status.value = { key: done }
  }
  catch (error) {
    status.value = { key: 'failed', message: errorMessageFrom(error) ?? '' }
  }
  finally {
    busy.value = false
  }
}

async function test() {
  status.value = { key: 'testing' }
  await run('reachable', async () => {
    await save()
    await checkConnection()
  })
}

async function readTasks() {
  tasks.value = await listTasks()
}

async function stop(id: string) {
  stopError.value = undefined
  try {
    await stopTask({ id })
    await readTasks()
  }
  catch (error) {
    stopError.value = errorMessageFrom(error) ?? ''
  }
}

const runningStatuses: HermesTask['status'][] = ['running', 'approval', 'question']
const shownTasks = computed(() => tasks.value.map(task => ({
  ...task,
  running: runningStatuses.includes(task.status),
  startedLabel: new Date(task.startedAt).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' }),
})))

onMounted(async () => {
  try {
    await readConfig()
    await readTasks()
  }
  catch (error) {
    status.value = { key: 'failed', message: errorMessageFrom(error) ?? '' }
  }
})
useIntervalFn(() => {
  void readTasks().catch(error => console.warn('[hermes agent] Failed to read the tasks:', error))
}, 3_000)
</script>

<template>
  <div :class="['flex flex-col gap-4']">
    <SettingsCard>
      <FieldCheckbox v-model="settings.enabled" :label="t(`${KEY}.enable`)" :description="t(`${KEY}.enable-description`)" />
      <p :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.safety`) }}
      </p>

      <FieldInput
        v-model="baseUrl"
        :label="t(`${KEY}.base-url.label`)"
        :description="t(`${KEY}.base-url.description`)"
        placeholder="http://127.0.0.1:8642"
        autocomplete="off"
      />
      <FieldInput
        v-model="key"
        type="password"
        :label="t(`${KEY}.key.label`)"
        :description="t(hasKey ? `${KEY}.key.saved` : `${KEY}.key.description`)"
        :placeholder="hasKey ? keyPreview : t(`${KEY}.key.placeholder`)"
        autocomplete="off"
      />

      <div :class="['flex flex-wrap items-center gap-3']">
        <Button :disabled="busy" @click="run('saved', save)">
          {{ t(`${KEY}.actions.save`) }}
        </Button>
        <Button :disabled="busy" variant="secondary" @click="test">
          {{ t(`${KEY}.actions.test`) }}
        </Button>
        <span
          v-if="status"
          :role="status.key === 'failed' ? 'alert' : 'status'"
          :class="['min-w-0 flex-1 break-words text-sm', status.key === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-neutral-500 dark:text-neutral-400']"
        >
          {{ t(`${KEY}.status.${status.key}`, { message: status.message ?? '' }) }}
        </span>
      </div>
    </SettingsCard>

    <SettingsCard>
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.tasks.title`) }}
      </h2>
      <p v-if="stopError !== undefined" role="alert" :class="['m-0', 'text-xs text-red-600 dark:text-red-400']">
        {{ t(`${KEY}.tasks.stop-failed`, { message: stopError }) }}
      </p>
      <ul v-if="shownTasks.length" :class="['m-0 list-none p-0', 'flex flex-col gap-2']">
        <li
          v-for="task in shownTasks"
          :key="task.id"
          :class="['flex items-start gap-3', 'rounded-lg px-3 py-2.5', 'bg-white dark:bg-neutral-900/60']"
        >
          <article :class="['min-w-0 flex-1', 'flex flex-col gap-1']">
            <header :class="['text-xs text-neutral-500 dark:text-neutral-400']">
              {{ t(`${KEY}.tasks.status.${task.status}`) }} · {{ task.startedLabel }}
            </header>
            <p :class="['m-0', 'whitespace-pre-wrap break-words text-sm']">
              {{ task.request }}
            </p>
            <details v-if="task.output" :class="['text-xs text-neutral-600 dark:text-neutral-300']">
              <summary :class="['cursor-pointer']">
                {{ t(`${KEY}.tasks.report`) }}
              </summary>
              <p :class="['mb-0 mt-1', 'whitespace-pre-wrap break-words']">
                {{ task.output }}
              </p>
            </details>
          </article>
          <Button v-if="task.running" size="sm" variant="secondary" @click="stop(task.id)">
            {{ t(`${KEY}.tasks.stop`) }}
          </Button>
        </li>
      </ul>
      <p v-else :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.tasks.empty`) }}
      </p>
    </SettingsCard>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.hermes-agent.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
    pageSpecificAvailable: true
</route>

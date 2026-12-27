<script setup lang="ts">
import { useDiaryStore } from '@proj-airi/stage-ui/stores/diary'
import { useDiaryWorkStore } from '@proj-airi/stage-ui/stores/diary-work'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { Button, FieldCheckbox, GhostButton } from '@proj-airi/ui'
import { parseISO } from 'date-fns'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t, locale } = useI18n()
const diary = useDiaryStore()
const work = useDiaryWorkStore()
const cards = useAiriCardStore()
/** The owner asked for an entry, and there was nothing to write about. */
const nothingToWrite = ref(false)

const KEY = 'settings.pages.modules.diary'

async function writeToday() {
  nothingToWrite.value = false
  nothingToWrite.value = !await work.writeToday() && !work.lastError
}

function dayLabel(day: string) {
  return parseISO(day).toLocaleDateString(locale.value, { dateStyle: 'full' })
}
</script>

<template>
  <div :class="['flex flex-col', 'gap-4']">
    <div :class="['flex flex-col', 'gap-4', 'rounded-xl', 'bg-neutral-100 dark:bg-neutral-900', 'p-4']">
      <FieldCheckbox v-model="diary.enabled" :label="t(`${KEY}.enable`)" :description="t(`${KEY}.enable-description`)" />
      <div v-if="diary.enabled" :class="['flex flex-wrap items-center justify-between', 'gap-3']">
        <span :class="['min-w-0 flex-1', 'text-xs', 'text-neutral-500 dark:text-neutral-400']">{{ t(`${KEY}.write-description`) }}</span>
        <Button size="sm" variant="secondary" :disabled="work.writing" @click="writeToday">
          {{ t(work.writing ? `${KEY}.writing` : `${KEY}.write`) }}
        </Button>
      </div>
      <p v-if="work.lastError" role="alert" :class="['text-xs', 'text-red-600 dark:text-red-400']">
        {{ t(`${KEY}.failed`, { error: work.lastError }) }}
      </p>
      <p v-else-if="nothingToWrite" role="status" :class="['text-xs', 'text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.nothing`) }}
      </p>
    </div>

    <section :class="['flex flex-col', 'gap-2', 'rounded-xl', 'bg-neutral-50 dark:bg-neutral-800/60', 'p-4']">
      <h2 :class="['flex items-center', 'gap-2', 'text-sm font-medium']">
        <span :class="['i-solar:notebook-bold-duotone', 'text-lg', 'text-primary-500 dark:text-primary-400']" aria-hidden="true" />
        <span :class="['min-w-0 flex-1']">{{ t(`${KEY}.entries`) }}</span>
        <span :class="['text-xs', 'text-neutral-400 dark:text-neutral-500']">{{ diary.entries.length }}</span>
      </h2>
      <ul v-if="diary.entries.length" :class="['flex flex-col', 'gap-2']">
        <li
          v-for="entry in diary.entries"
          :key="`${entry.characterId}:${entry.day}`"
          :class="['flex items-start', 'gap-3', 'rounded-lg', 'bg-white dark:bg-neutral-900/60', 'px-3 py-2.5']"
        >
          <article :class="['min-w-0 flex-1', 'flex flex-col', 'gap-1']">
            <header :class="['text-xs', 'text-neutral-500 dark:text-neutral-400']">
              {{ dayLabel(entry.day) }} · {{ cards.getCard(entry.characterId)?.name ?? entry.characterId }}
            </header>
            <p :class="['text-sm', 'whitespace-pre-wrap break-words']">
              {{ entry.text }}
            </p>
            <p v-if="entry.topic" :class="['text-xs', 'text-neutral-500 dark:text-neutral-400']">
              {{ t(`${KEY}.topic`, { topic: entry.topic }) }}
            </p>
          </article>
          <GhostButton
            size="sm"
            icon="i-solar:trash-bin-minimalistic-linear"
            :aria-label="t(`${KEY}.remove`, { day: dayLabel(entry.day) })"
            :title="t(`${KEY}.remove`, { day: dayLabel(entry.day) })"
            @click="diary.remove(entry)"
          />
        </li>
      </ul>
      <p v-else :class="['text-xs', 'text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.empty`) }}
      </p>
    </section>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.diary.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>

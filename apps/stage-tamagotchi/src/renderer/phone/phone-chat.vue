<script setup lang="ts">
import type { PhoneChatLine } from '../../shared/phone/live'

import { errorMessageFrom } from '@moeru/std'
import { BasicTextarea, Button } from '@proj-airi/ui'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  lines: PhoneChatLine[]
  characterName: string
  /** AIRI can take a message now. */
  ready: boolean
  /** A reply runs or plays. */
  replying: boolean
  thinking: boolean
  /** Sends the message. It rejects when AIRI did not take it. */
  send: (text: string) => Promise<void>
}>()

const emit = defineEmits<{
  stop: []
  typing: []
}>()

const { t } = useI18n()
const KEY = 'tamagotchi.stage.phone.chat'
const text = ref('')
const failure = ref<string>()
const canSend = computed(() => props.ready && text.value.trim().length > 0)
/** The reply did not bring a word yet. */
const waiting = computed(() => props.thinking && props.lines.at(-1)?.role !== 'assistant')

async function submit() {
  if (!canSend.value)
    return
  const message = text.value
  text.value = ''
  failure.value = undefined
  try {
    await props.send(message.trim())
  }
  catch (error) {
    // The owner can have started another message already. It comes after the one that did not go.
    text.value = [message, text.value].filter(Boolean).join('\n')
    failure.value = errorMessageFrom(error) ?? ''
  }
}
</script>

<template>
  <section :class="['min-h-0', 'flex flex-col gap-2']">
    <!-- The reversed column keeps the newest line in view, and it holds its place while the owner reads an older one. -->
    <div :class="['min-h-0 flex-1 overflow-y-auto overscroll-contain px-3', 'flex flex-col-reverse', '[mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)]']" tabindex="0" :aria-label="t(`${KEY}.history`)">
      <ol :class="['m-0 list-none p-0 pt-4', 'flex flex-col gap-2']" aria-live="polite">
        <li v-if="lines.length === 0 && !waiting" :class="['py-4 text-center text-sm text-neutral-600 dark:text-neutral-300']">
          {{ t(`${KEY}.empty`, { name: characterName }) }}
        </li>
        <li
          v-for="line in lines"
          :key="line.id"
          :data-role="line.role"
          :class="[
            'max-w-[85%] w-fit rounded-2xl px-3.5 py-2',
            'whitespace-pre-wrap break-words text-[15px] leading-relaxed',
            'backdrop-blur-md',
            {
              user: 'self-end bg-primary-500/90 text-white',
              assistant: 'self-start bg-white/85 text-neutral-800 dark:bg-neutral-900/85 dark:text-neutral-100',
              error: 'self-start bg-red-100/90 text-red-700 dark:bg-red-950/90 dark:text-red-300',
            }[line.role],
          ]"
        >
          {{ line.text }}
        </li>
        <li v-if="waiting" role="status" :class="['w-fit self-start rounded-2xl px-3.5 py-2', 'bg-white/85 backdrop-blur-md dark:bg-neutral-900/85', 'text-sm text-neutral-500 dark:text-neutral-400']">
          {{ t(`${KEY}.thinking`) }}
        </li>
      </ol>
    </div>

    <p v-if="failure !== undefined" role="alert" :class="['m-0 px-4', 'break-words text-xs text-red-600 dark:text-red-400']">
      {{ t(`${KEY}.failed`, { message: failure }) }}
    </p>

    <form :class="['px-3', 'flex items-end gap-2']" @submit.prevent="submit">
      <BasicTextarea
        v-model="text"
        :submit-on-enter="false"
        default-height="2.75rem"
        :placeholder="t(`${KEY}.placeholder`)"
        :aria-label="t(`${KEY}.placeholder`)"
        :class="[
          'max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-[22px] px-4 py-2.5',
          'bg-white/90 backdrop-blur-md dark:bg-neutral-900/90',
          'text-base leading-6 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500',
          'outline-none focus-visible:ring-2 focus-visible:ring-primary-400/60',
        ]"
        @input="emit('typing')"
      />
      <Button
        v-if="replying && !text.trim()"
        type="button"
        shape="circle"
        size="unset"
        icon="i-solar:stop-bold"
        :class="['size-11 shrink-0 text-lg']"
        :aria-label="t(`${KEY}.stop`)"
        @click="emit('stop')"
      />
      <Button
        v-else
        type="submit"
        shape="circle"
        size="unset"
        color="primary"
        variant="primary"
        icon="i-solar:arrow-up-outline"
        :class="['size-11 shrink-0 text-xl']"
        :disabled="!canSend"
        :aria-label="t(`${KEY}.send`)"
      />
    </form>
  </section>
</template>

<script setup lang="ts">
import type { PhoneApproval, PhoneTask } from '../../shared/phone/live'

import { errorMessageFrom } from '@moeru/std'
import { Button, Input } from '@proj-airi/ui'
import { reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

/** What waits for the owner: actions that need a permission, and questions of hermes. */
const props = defineProps<{
  approvals: PhoneApproval[]
  /** The tasks of hermes that ask something. */
  questions: PhoneTask[]
  decide: (id: string, approved: boolean) => Promise<void>
  answer: (id: string, answer: string) => Promise<void>
}>()

const { t } = useI18n()
const KEY = 'tamagotchi.stage.phone.requests'
const sending = ref<string>()
const failure = ref<{ id: string, message: string }>()
const answers = reactive<Record<string, string>>({})

async function run(id: string, action: () => Promise<void>) {
  sending.value = id
  failure.value = undefined
  try {
    await action()
  }
  catch (error) {
    failure.value = { id, message: errorMessageFrom(error) ?? '' }
  }
  finally {
    sending.value = undefined
  }
}

function reply(id: string, text: string) {
  if (text.trim())
    void run(id, () => props.answer(id, text.trim()))
}

const cardClass = ['rounded-2xl p-3.5', 'flex flex-col gap-2', 'bg-white dark:bg-neutral-900', 'text-sm text-neutral-800 dark:text-neutral-100']
</script>

<template>
  <div v-if="approvals.length + questions.length > 0" :class="['max-h-[45dvh] overflow-y-auto overscroll-contain px-3', 'flex flex-col gap-2']">
    <section v-for="approval in approvals" :key="approval.id" :data-testid="`approval-${approval.kind}`" :class="cardClass">
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.${approval.kind}`) }}
      </h2>
      <p v-if="approval.request" :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.task`, { request: approval.request }) }}
      </p>
      <pre :class="['m-0 max-h-32 overflow-auto rounded-lg p-2.5', 'whitespace-pre-wrap break-words font-mono text-xs', 'bg-neutral-100 dark:bg-neutral-800']">{{ approval.action }}</pre>
      <p v-if="approval.reason" :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
        {{ approval.reason }}
      </p>
      <p v-if="approval.kind !== 'hermes'" :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.only-on-pc`) }}
      </p>
      <p v-if="failure?.id === approval.id" role="alert" :class="['m-0', 'break-words text-xs text-red-600 dark:text-red-400']">
        {{ t(`${KEY}.failed`, { message: failure.message }) }}
      </p>
      <div :class="['flex justify-end gap-2']">
        <Button :disabled="sending === approval.id" @click="run(approval.id, () => decide(approval.id, false))">
          {{ t(`${KEY}.refuse`) }}
        </Button>
        <Button v-if="approval.kind === 'hermes'" color="primary" variant="primary" :disabled="sending === approval.id" @click="run(approval.id, () => decide(approval.id, true))">
          {{ t(`${KEY}.allow`) }}
        </Button>
      </div>
    </section>

    <section v-for="task in questions" :key="task.id" data-testid="question" :class="cardClass">
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.question`) }}
      </h2>
      <p :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.task`, { request: task.request }) }}
      </p>
      <p :class="['m-0', 'whitespace-pre-wrap break-words']">
        {{ task.question?.text }}
      </p>
      <div v-if="task.question?.choices.length" :class="['flex flex-wrap gap-2']">
        <Button v-for="choice in task.question.choices" :key="choice" :disabled="sending === task.id" @click="reply(task.id, choice)">
          {{ choice }}
        </Button>
      </div>
      <p v-if="failure?.id === task.id" role="alert" :class="['m-0', 'break-words text-xs text-red-600 dark:text-red-400']">
        {{ t(`${KEY}.failed`, { message: failure.message }) }}
      </p>
      <form :class="['flex items-center gap-2']" @submit.prevent="reply(task.id, answers[task.id] ?? '')">
        <Input v-model="answers[task.id]" type="text" :placeholder="t(`${KEY}.answer`)" :aria-label="t(`${KEY}.answer`)" :class="['min-w-0 flex-1 text-base!']" />
        <Button type="submit" color="primary" variant="primary" :disabled="sending === task.id || !answers[task.id]?.trim()">
          {{ t(`${KEY}.send-answer`) }}
        </Button>
      </form>
    </section>
  </div>
</template>

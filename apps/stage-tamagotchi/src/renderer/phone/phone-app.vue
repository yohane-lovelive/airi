<script setup lang="ts">
import type { PhoneCharacterSource } from '../../shared/eventa/phone'
import type { LineContext } from './line'
import type { PhoneLook } from './look'

import { errorMessageFrom } from '@moeru/std'
import { setActiveDisplayModelForSettings } from '@proj-airi/stage-shared/storage'
import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { OPFSCache } from '@proj-airi/stage-ui-mmd/utils/opfs-loader'
import { BottomDrawer, Button, useTheme } from '@proj-airi/ui'
import { useDocumentVisibility, useWakeLock } from '@vueuse/core'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PhoneChat from './phone-chat.vue'
import PhoneRequests from './phone-requests.vue'
import PhoneStage from './phone-stage.vue'
import PhoneTasks from './phone-tasks.vue'
import PhoneTheme from './phone-theme.vue'
import SmoothnessCard from './smoothness-card.vue'

import { PHONE_REGISTER_HASH } from '../../shared/phone'
import { phoneAnswerTask, phoneCallCharacter, phoneDecideApproval, phoneSendMessage, phoneStopReply, phoneStopTask } from '../../shared/phone/live'
import { fetchCharacter, registerPhone, UnregisteredPhoneError } from './api'
import { usePhoneLine } from './line'
import { applyLook } from './look'
import { usePhoneMicrophone } from './microphone'
import { runningTaskStatuses } from './tasks'
import { usePhoneThemeColor } from './theme'
import { usePhoneVoice } from './voice'

const mmdFormats = ['pmx-zip', 'pmx-directory', 'pmd']

const { t } = useI18n()
const KEY = 'tamagotchi.stage.phone'
const mmd = useMMD()
// The page has the light or dark colors of the phone until the owner chooses one.
const { themeMode } = useTheme()
const themeColor = usePhoneThemeColor()
const themeOpen = ref(false)
const visibility = useDocumentVisibility()

type State
  = | { name: 'connecting' | 'unregistered' | 'code-expired' }
    | { name: 'failed', message: string }
    | { name: 'ready', character: PhoneCharacterSource }
const state = shallowRef<State>({ name: 'connecting' })
/** Why the phone does not draw her. The chat goes on without the 3D view. */
const stageFailure = ref<string>()

// --- The live line

const voice = usePhoneVoice()
const lineContext = shallowRef<LineContext>()
const microphone = usePhoneMicrophone(lineContext)
const stageReady = ref(false)
const { status, screen, lines, connect, ask, typing } = usePhoneLine({
  presence: () => ({ sound: voice.unlocked.value, scene: stageReady.value }),
  onConnect: (line) => {
    voice.connect(line)
    lineContext.value = line
  },
  onDisconnect: () => {
    voice.stopAll()
    lineContext.value = undefined
    microphone.cancel()
  },
})

async function forgetPhone(name: 'unregistered' | 'code-expired') {
  // The owner can have removed this phone, so the model does not stay on it.
  await OPFSCache.clearAll()
  state.value = { name }
}
watch(status, (now) => {
  if (now === 'removed')
    void forgetPhone('unregistered')
})

// --- Registration and the character

async function loadCharacter() {
  const character = await fetchCharacter()
  if (character.model && mmdFormats.includes(character.model.format)) {
    setActiveDisplayModelForSettings('mmd', character.model.id)
    applyLook(mmd, character.look as PhoneLook)
    // A phone has no pointer to follow.
    mmd.gazeMode = 'camera'
  }
  stageFailure.value = undefined
  state.value = { name: 'ready', character }
}

async function open() {
  state.value = { name: 'connecting' }
  // The code works once. Without it in the address, a reload does not send it again.
  const code = location.hash.startsWith(PHONE_REGISTER_HASH) ? location.hash.slice(PHONE_REGISTER_HASH.length) : undefined
  if (code)
    history.replaceState(null, '', location.pathname)
  let codeExpired = false
  try {
    if (code) {
      await registerPhone(code).catch((error: unknown) => {
        // A registered phone can open an old code again, and it still works then.
        if (!(error instanceof UnregisteredPhoneError))
          throw error
        codeExpired = true
      })
    }
    await loadCharacter()
    connect()
  }
  catch (error) {
    if (error instanceof UnregisteredPhoneError)
      await forgetPhone(codeExpired ? 'code-expired' : 'unregistered')
    else
      state.value = { name: 'failed', message: errorMessageFrom(error) ?? '' }
  }
}
onMounted(open)

const character = computed(() => state.value.name === 'ready' ? state.value.character : undefined)
const model = computed(() => character.value?.model && mmdFormats.includes(character.value.model.format) ? character.value.model : undefined)
function failStage(error: unknown) {
  stageFailure.value = errorMessageFrom(error) ?? ''
}
// The owner can choose another model on the PC while this page is open.
watch(() => screen.value?.modelId, (id) => {
  if (character.value && id !== character.value.model?.id)
    void loadCharacter().catch(failStage)
})

const standsHere = computed(() => screen.value?.place === 'phone')
const showsStage = computed(() => standsHere.value && model.value !== undefined && stageFailure.value === undefined)
const characterName = computed(() => screen.value?.characterName || 'AIRI')

// --- What the owner asks

const calling = ref(false)
const callFailure = ref<string>()
async function callCharacter() {
  calling.value = true
  callFailure.value = undefined
  try {
    await ask(phoneCallCharacter, undefined)
  }
  catch (error) {
    callFailure.value = errorMessageFrom(error) ?? ''
  }
  finally {
    calling.value = false
  }
}

function listen() {
  // Her voice ends at once, so the microphone does not hear it.
  voice.stopAll()
  return microphone.listen()
}

function stopReply() {
  void ask(phoneStopReply, undefined).catch(error => console.warn('[phone] The reply did not stop:', error))
}

const tasksOpen = ref(false)
const tasks = computed(() => screen.value?.tasks ?? [])
const runningTasks = computed(() => tasks.value.filter(task => runningTaskStatuses.includes(task.status)).length)
const questions = computed(() => tasks.value.filter(task => task.status === 'question' && task.question))

/** One short line under the bar. The most urgent one shows. */
const notice = computed(() => {
  if (status.value === 'connecting')
    return t(`${KEY}.notices.reconnecting`)
  if (callFailure.value !== undefined)
    return t(`${KEY}.notices.call-failed`, { message: callFailure.value })
  if (!voice.unlocked.value)
    return t(`${KEY}.notices.tap-for-sound`)
  if (standsHere.value && character.value && !model.value)
    return t(`${KEY}.notices.no-model`)
  return undefined
})

// The screen stays on while the owner looks at her.
const wakeLock = useWakeLock()
watch([stageReady, visibility], ([shown, visible]) => {
  if (shown && visible === 'visible' && wakeLock.isSupported.value)
    void wakeLock.request('screen').catch(error => console.warn('[phone] The screen can turn off:', error))
}, { immediate: true })
</script>

<template>
  <main :class="['relative h-dvh w-full overflow-hidden', 'backdrop']">
    <section v-if="!character || status === 'taken'" :class="['mx-auto h-full max-w-sm px-6', 'flex flex-col items-center justify-center gap-4', 'text-center text-neutral-800 dark:text-neutral-100']">
      <p role="status" :class="['m-0', 'text-base font-medium']">
        {{ t(`${KEY}.states.${character ? 'taken' : state.name}.title`) }}
      </p>
      <p v-if="character || state.name !== 'connecting'" :class="['m-0', 'text-sm text-neutral-700 dark:text-neutral-200']">
        {{ t(`${KEY}.states.${character ? 'taken' : state.name}.description`) }}
      </p>
      <p v-if="state.name === 'failed' && state.message" :class="['m-0', 'break-words text-xs text-neutral-700 dark:text-neutral-200']">
        {{ state.message }}
      </p>
      <Button v-if="character" color="primary" variant="primary" @click="connect">
        {{ t(`${KEY}.use-here`) }}
      </Button>
      <Button v-else-if="state.name !== 'connecting'" @click="open">
        {{ t(`${KEY}.retry`) }}
      </Button>
    </section>

    <template v-else>
      <!-- The scene fits the spread arms of a model in its width. The screen shows less of the sides, so she stands closer, above the chat. -->
      <div v-if="showsStage" :class="['absolute -inset-x-[17.5%] -top-[6%] bottom-[6%]']">
        <PhoneStage
          :key="model!.id"
          v-model:ready="stageReady"
          :model="model!"
          :line="lineContext"
          :paused="visibility === 'hidden'"
          :thinking="screen?.thinking ?? false"
          :audio-context="voice.context"
          :connect-speech="voice.connectSpeech"
          @error="failStage"
        />
      </div>

      <!-- The column lies over her. Only its parts take a touch, so the owner can still turn her. -->
      <div :class="['pointer-events-none absolute inset-0 mx-auto max-w-2xl', 'flex flex-col', 'pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]']">
        <header :class="['pointer-events-auto shrink-0 px-3', 'flex items-center gap-2']">
          <h1 :class="['m-0 min-w-0 flex-1 truncate', 'text-base font-medium text-neutral-800 dark:text-neutral-100']">
            {{ characterName }}
          </h1>
          <Button v-if="screen?.place === 'pc'" color="primary" variant="primary" icon="i-solar:smartphone-outline" :class="['min-h-11']" :loading="calling" :disabled="status !== 'open'" @click="callCharacter">
            {{ t(`${KEY}.call`) }}
          </Button>
          <Button icon="i-solar:checklist-minimalistic-outline" :class="['min-h-11']" :aria-label="t(`${KEY}.tasks.open`, { count: runningTasks })" @click="tasksOpen = true">
            <span v-if="runningTasks > 0" :class="['tabular-nums']">{{ runningTasks }}</span>
          </Button>
          <Button icon="i-solar:palette-2-outline" :class="['min-h-11']" :aria-label="t(`${KEY}.theme.open`)" @click="themeOpen = true" />
        </header>
        <p v-if="notice" role="status" :class="['mx-3 mt-2 mb-0 w-fit self-center rounded-full px-4 py-1.5', 'bg-white/85 backdrop-blur-md dark:bg-neutral-900/85', 'text-center text-xs text-neutral-700 dark:text-neutral-200']">
          {{ notice }}
        </p>
        <div v-if="standsHere && stageFailure !== undefined" role="alert" :class="['pointer-events-auto mx-3 mt-4', 'flex flex-col items-center gap-3', 'text-center text-sm text-neutral-600 dark:text-neutral-300']">
          <p :class="['m-0', 'break-words']">
            {{ t(`${KEY}.stage-failed`, { message: stageFailure }) }}
          </p>
          <Button @click="stageFailure = undefined">
            {{ t(`${KEY}.retry`) }}
          </Button>
        </div>

        <div v-if="showsStage" :class="['flex-1']" />
        <PhoneRequests
          :class="['pointer-events-auto mb-2 shrink-0']"
          :approvals="screen?.approvals ?? []"
          :questions="questions"
          :decide="(id, approved) => ask(phoneDecideApproval, { id, approved })"
          :answer="(id, answer) => ask(phoneAnswerTask, { id, answer })"
        />
        <PhoneChat
          :class="['pointer-events-auto', showsStage ? 'max-h-[38dvh]' : 'flex-1']"
          :lines="lines"
          :character-name="characterName"
          :ready="status === 'open' && (screen?.chatReady ?? false)"
          :replying="screen?.replying ?? false"
          :thinking="screen?.thinking ?? false"
          :hears="screen?.hears ?? false"
          :microphone="microphone"
          :listen="listen"
          :send="text => ask(phoneSendMessage, { text })"
          @stop="stopReply"
          @typing="typing"
        />
      </div>

      <BottomDrawer v-model="tasksOpen" :title="t(`${KEY}.tasks.title`)" minimum-height="half">
        <div :class="['flex flex-col gap-6']">
          <PhoneTasks :tasks="tasks" :stop="id => ask(phoneStopTask, { id })" />
          <SmoothnessCard v-if="stageReady" />
        </div>
      </BottomDrawer>
      <!-- The page stays undimmed, so the owner sees the real colors while choosing. -->
      <BottomDrawer v-model="themeOpen" :title="t(`${KEY}.theme.title`)" :overlay-dim="false">
        <PhoneTheme v-model:color="themeColor" v-model:brightness="themeMode" />
      </BottomDrawer>
    </template>
  </main>
</template>

<style scoped>
/* A light spot behind her keeps black clothes and dark hair apart from a dark page. The palette has no color that calm. */
.backdrop {
  --backdrop-near: oklch(0.97 calc(0.02 * var(--chromatic-sat, 1)) var(--chromatic-hue));
  --backdrop-far: oklch(0.86 calc(0.05 * var(--chromatic-sat, 1)) var(--chromatic-hue));
  background: radial-gradient(120% 70% at 50% 35%, var(--backdrop-near), var(--backdrop-far));
}

.dark .backdrop {
  --backdrop-near: oklch(0.5 calc(0.07 * var(--chromatic-sat, 1)) var(--chromatic-hue));
  --backdrop-far: oklch(0.24 calc(0.04 * var(--chromatic-sat, 1)) var(--chromatic-hue));
}
</style>

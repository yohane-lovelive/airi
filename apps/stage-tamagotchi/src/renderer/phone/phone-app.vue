<script setup lang="ts">
import type { PhoneCharacterModel } from '../../shared/phone'
import type { PhoneLook } from './look'

import { errorMessageFrom } from '@moeru/std'
import { setActiveDisplayModelForSettings } from '@proj-airi/stage-shared/storage'
import { MMD as MMDScene } from '@proj-airi/stage-ui-mmd/components/scenes'
import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { OPFSCache } from '@proj-airi/stage-ui-mmd/utils/opfs-loader'
import { animations } from '@proj-airi/stage-ui-three/assets/vrm'
import { Button, useTheme } from '@proj-airi/ui'
import { useDocumentVisibility, useWakeLock } from '@vueuse/core'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SmoothnessCard from './smoothness-card.vue'

import { PHONE_REGISTER_HASH } from '../../shared/phone'
import { fetchCharacter, modelAddress, registerPhone, UnregisteredPhoneError } from './api'
import { applyLook } from './look'

/** The video memory for the textures of a model. Most models fit without a change. A heavy one alone needs a gigabyte. */
const textureBudget = 192 * 1024 * 1024
const mmdFormats = ['pmx-zip', 'pmx-directory', 'pmd']

const { t } = useI18n()
const mmd = useMMD()
// It gives the page the light or dark colors of the phone.
useTheme()

type State
  = | { name: 'connecting' | 'unregistered' | 'code-expired' | 'no-model' }
    | { name: 'failed', message: string }
    | { name: 'ready', model: PhoneCharacterModel }
const state = shallowRef<State>({ name: 'connecting' })
const model = computed(() => state.value.name === 'ready' ? state.value.model : undefined)
const sceneState = ref<'pending' | 'loading' | 'mounted'>('pending')

function fail(error: unknown) {
  state.value = { name: 'failed', message: errorMessageFrom(error) ?? '' }
}

async function connect() {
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
    const character = await fetchCharacter()
    if (!character.model || !mmdFormats.includes(character.model.format)) {
      state.value = { name: 'no-model' }
      return
    }
    setActiveDisplayModelForSettings('mmd', character.model.id)
    applyLook(mmd, character.look as PhoneLook)
    // A phone has no pointer to follow.
    mmd.gazeMode = 'camera'
    state.value = { name: 'ready', model: character.model }
  }
  catch (error) {
    if (!(error instanceof UnregisteredPhoneError)) {
      fail(error)
      return
    }
    // The owner can have removed this phone, so the model does not stay on it.
    await OPFSCache.clearAll()
    state.value = { name: codeExpired ? 'code-expired' : 'unregistered' }
  }
}

onMounted(connect)

// The screen stays on while the owner looks at her.
const wakeLock = useWakeLock()
const visibility = useDocumentVisibility()
watch([model, visibility], ([shown, visible]) => {
  if (shown && visible === 'visible' && wakeLock.isSupported.value)
    void wakeLock.request('screen').catch(error => console.warn('[phone] The screen can turn off:', error))
}, { immediate: true })
</script>

<template>
  <main :class="['relative h-dvh w-full overflow-hidden', 'bg-neutral-100 dark:bg-neutral-950']">
    <template v-if="model">
      <MMDScene
        v-model:state="sceneState"
        :class="['h-full w-full']"
        :model-src="modelAddress(model.id)"
        :model-id="model.id"
        :default-idle-animation-url="animations.idleLoop.toString()"
        :texture-budget="textureBudget"
        :paused="visibility === 'hidden'"
        @error="fail"
      />
      <p v-if="sceneState !== 'mounted'" role="status" :class="['absolute inset-x-0 top-1/2 m-0 px-6', 'text-center text-sm text-neutral-500 dark:text-neutral-400']">
        {{ t('tamagotchi.stage.phone.loading', { name: model.name }) }}
      </p>
      <SmoothnessCard v-else :class="['absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))]']" />
    </template>

    <section v-else :class="['mx-auto h-full max-w-sm px-6', 'flex flex-col items-center justify-center gap-4', 'text-center text-neutral-800 dark:text-neutral-100']">
      <p role="status" :class="['m-0', 'text-base font-medium']">
        {{ t(`tamagotchi.stage.phone.states.${state.name}.title`) }}
      </p>
      <p v-if="state.name !== 'connecting'" :class="['m-0', 'text-sm text-neutral-500 dark:text-neutral-400']">
        {{ t(`tamagotchi.stage.phone.states.${state.name}.description`) }}
      </p>
      <p v-if="state.name === 'failed' && state.message" :class="['m-0', 'break-words text-xs text-neutral-500 dark:text-neutral-400']">
        {{ state.message }}
      </p>
      <Button v-if="state.name !== 'connecting'" @click="connect">
        {{ t('tamagotchi.stage.phone.retry') }}
      </Button>
    </section>
  </main>
</template>

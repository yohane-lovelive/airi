<script setup lang="ts">
import type { PhonePairing, PhoneStatus } from '../../../../shared/eventa/phone'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { usePhoneStore } from '@proj-airi/stage-ui/stores/modules/phone'
import { Alert, Button, DoubleCheckButton, FieldCheckbox, SettingsCard } from '@proj-airi/ui'
import { useIntervalFn, useNow } from '@vueuse/core'
import { renderSVG } from 'uqr'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { phoneGetStatus, phoneRemoveDevice, phoneSetEnabled, phoneStartPairing } from '../../../../shared/eventa/phone'

const { t, locale } = useI18n()
const KEY = 'settings.pages.modules.phone'

const getStatus = useElectronEventaInvoke(phoneGetStatus)
const setEnabled = useElectronEventaInvoke(phoneSetEnabled)
const startPairing = useElectronEventaInvoke(phoneStartPairing)
const removeDevice = useElectronEventaInvoke(phoneRemoveDevice)

const store = usePhoneStore()
const status = shallowRef<PhoneStatus>()
watch(status, (current) => {
  if (current)
    store.enabled = current.enabled
})
const busy = ref(false)
const errorMessage = ref<string>()
/** The code on the screen, and the phones before it. A new phone means that the code was used. */
const pairing = shallowRef<PhonePairing & { known: number }>()

async function run(action: () => Promise<PhoneStatus>) {
  busy.value = true
  errorMessage.value = undefined
  try {
    status.value = await action()
  }
  catch (error) {
    errorMessage.value = errorMessageFrom(error) ?? ''
  }
  finally {
    busy.value = false
  }
}

const enabled = computed({
  get: () => status.value?.enabled ?? false,
  set: (value) => {
    pairing.value = undefined
    void run(() => setEnabled({ enabled: value }))
  },
})
const connection = computed(() => status.value?.connection)

async function showCode() {
  errorMessage.value = undefined
  try {
    pairing.value = { ...await startPairing(), known: status.value?.devices.length ?? 0 }
  }
  catch (error) {
    errorMessage.value = errorMessageFrom(error) ?? ''
  }
}

/** The cameras of some phones cannot read a light code on a dark ground, so the colors do not follow the theme. */
const code = computed(() => pairing.value && `data:image/svg+xml;utf8,${encodeURIComponent(
  renderSVG(pairing.value.url, { border: 2, ecc: 'M', pixelSize: 8, whiteColor: '#FFFFFF', blackColor: '#121212' }),
)}`)
const now = useNow({ interval: 1_000 })
const remaining = computed(() => {
  const seconds = Math.max(0, Math.ceil(((pairing.value?.expiresAt ?? 0) - now.value.getTime()) / 1_000))
  return { seconds, label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` }
})

function formatTime(time: number) {
  return new Date(time).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
}

onMounted(() => run(getStatus))
// A phone registers itself while this page is open.
useIntervalFn(async () => {
  if (busy.value)
    return
  const latest = await getStatus().catch(error => console.warn('[phone] Failed to read the state:', errorMessageFrom(error)))
  if (!latest || busy.value)
    return
  status.value = latest
  if (pairing.value && latest.devices.length > pairing.value.known)
    pairing.value = undefined
}, 2_000)
</script>

<template>
  <div :class="['flex flex-col gap-4']">
    <SettingsCard>
      <FieldCheckbox v-model="enabled" :disabled="busy || !status" :label="t(`${KEY}.enable`)" :description="t(`${KEY}.enable-description`)" />
      <p :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.safety`) }}
      </p>

      <Alert v-if="errorMessage !== undefined" tone="danger" live="assertive">
        {{ t(`${KEY}.failed`, { message: errorMessage }) }}
      </Alert>
      <Alert v-else-if="busy" loading live="polite">
        {{ t(`${KEY}.connection.checking`) }}
      </Alert>
      <Alert v-else-if="connection?.state === 'ready'" tone="success" live="polite" :title="t(`${KEY}.connection.ready`)">
        {{ connection.address }}
      </Alert>
      <Alert
        v-else-if="connection && connection.state !== 'off'"
        tone="warning"
        live="polite"
        :title="t(`${KEY}.connection.${connection.state}.title`)"
      >
        <p :class="['whitespace-pre-line']">
          {{ connection.state === 'failed' ? connection.message : t(`${KEY}.connection.${connection.state}.steps`) }}
        </p>
        <template #actions>
          <Button size="sm" @click="run(() => setEnabled({ enabled: true }))">
            {{ t(`${KEY}.connection.retry`) }}
          </Button>
        </template>
      </Alert>
    </SettingsCard>

    <SettingsCard v-if="connection?.state === 'ready'">
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.pairing.title`) }}
      </h2>
      <p :class="['m-0', 'whitespace-pre-line text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.pairing.description`) }}
      </p>
      <div v-if="pairing && remaining.seconds > 0" :class="['flex flex-wrap items-center gap-4']">
        <img :src="code" :alt="t(`${KEY}.pairing.image`)" :class="['size-56 rounded-lg']">
        <p :class="['m-0 min-w-40 flex-1', 'text-sm']">
          {{ t(`${KEY}.pairing.remaining`, { time: remaining.label }) }}
        </p>
      </div>
      <div>
        <Button :variant="pairing ? 'secondary' : 'primary'" @click="showCode">
          {{ t(pairing ? `${KEY}.pairing.renew` : `${KEY}.pairing.show`) }}
        </Button>
      </div>
    </SettingsCard>

    <SettingsCard>
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.devices.title`) }}
      </h2>
      <ul v-if="status?.devices.length" :class="['m-0 list-none p-0', 'flex flex-col gap-2']">
        <li
          v-for="device in status.devices"
          :key="device.id"
          :class="['flex items-center gap-3', 'rounded-lg px-3 py-2.5', 'bg-white dark:bg-neutral-900/60']"
        >
          <div :class="['min-w-0 flex-1', 'flex flex-col gap-1']">
            <span :class="['break-words text-sm']">{{ device.name }}</span>
            <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">
              {{ t(`${KEY}.devices.times`, { registered: formatTime(device.registeredAt), seen: formatTime(device.seenAt) }) }}
            </span>
          </div>
          <DoubleCheckButton @confirm="run(() => removeDevice({ id: device.id }))">
            {{ t(`${KEY}.devices.remove`) }}
            <template #confirm>
              {{ t(`${KEY}.devices.remove-confirm`) }}
            </template>
            <template #cancel>
              {{ t(`${KEY}.devices.cancel`) }}
            </template>
          </DoubleCheckButton>
        </li>
      </ul>
      <p v-else :class="['m-0', 'text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t(`${KEY}.devices.empty`) }}
      </p>
    </SettingsCard>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.phone.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
    pageSpecificAvailable: true
</route>

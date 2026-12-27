<script setup lang="ts">
import SettingsGeneralFields from '@proj-airi/stage-pages/components/settings-general-fields.vue'

import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { FieldCheckbox } from '@proj-airi/ui'
import { onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { electron, electronAppIconGet, electronAppIconSet, electronLaunchAtLoginGet, electronLaunchAtLoginSet } from '../../../../shared/eventa'

const { t } = useI18n()
const getHidden = useElectronEventaInvoke(electronAppIconGet)
const setHidden = useElectronEventaInvoke(electronAppIconSet)
const isLinux = useElectronEventaInvoke(electron.app.isLinux)
// The value stays undefined on Linux, and the field does not show there.
const hideAppIcon = shallowRef<boolean>()
const getLaunchAtLogin = useElectronEventaInvoke(electronLaunchAtLoginGet)
const setLaunchAtLogin = useElectronEventaInvoke(electronLaunchAtLoginSet)
// The value stays undefined where this app cannot start at a sign-in, and the field does not show there.
const launchAtLogin = shallowRef<boolean>()

onMounted(async () => {
  try {
    if (!await isLinux())
      hideAppIcon.value = await getHidden()
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.general.hide-app-icon.load-error'))
  }
})

onMounted(async () => {
  try {
    launchAtLogin.value = await getLaunchAtLogin()
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.general.launch-at-login.load-error'))
  }
})

async function updateLaunchAtLogin(enabled: boolean) {
  try {
    launchAtLogin.value = await setLaunchAtLogin(enabled)
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.general.launch-at-login.save-error'))
  }
}

async function updateHidden(hidden: boolean) {
  try {
    hideAppIcon.value = await setHidden(hidden)
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.general.hide-app-icon.save-error'))
  }
}
</script>

<template>
  <SettingsGeneralFields>
    <template #additional-fields>
      <FieldCheckbox
        v-if="launchAtLogin !== undefined"
        :model-value="launchAtLogin"
        :label="t('tamagotchi.settings.pages.system.general.launch-at-login.title')"
        :description="t('tamagotchi.settings.pages.system.general.launch-at-login.description')"
        @update:model-value="updateLaunchAtLogin"
      />
      <FieldCheckbox
        v-if="hideAppIcon !== undefined"
        :model-value="hideAppIcon"
        :label="t('tamagotchi.settings.pages.system.general.hide-app-icon.title')"
        :description="t('tamagotchi.settings.pages.system.general.hide-app-icon.description')"
        @update:model-value="updateHidden"
      />
    </template>
  </SettingsGeneralFields>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.system.general.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>

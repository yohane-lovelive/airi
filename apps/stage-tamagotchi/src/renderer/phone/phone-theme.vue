<script setup lang="ts">
import type { PhoneThemeColor } from './theme'

import { SelectTab } from '@proj-airi/ui'
import { RadioGroupIndicator, RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { phoneThemeColors, phoneThemeSample } from './theme'

const color = defineModel<PhoneThemeColor>('color', { required: true })
const brightness = defineModel<'auto' | 'light' | 'dark'>('brightness', { required: true })

const { t } = useI18n()
const KEY = 'tamagotchi.stage.phone.theme'
const colors = Object.keys(phoneThemeColors) as PhoneThemeColor[]
const brightnessOptions = computed(() => (['auto', 'light', 'dark'] as const).map(value => ({ value, label: t(`${KEY}.brightness-options.${value}`) })))
</script>

<template>
  <div :class="['flex flex-col gap-6', 'text-sm text-neutral-800 dark:text-neutral-100']">
    <section :class="['flex flex-col gap-3']">
      <h2 id="phone-theme-color" :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.color`) }}
      </h2>
      <RadioGroupRoot v-model="color" aria-labelledby="phone-theme-color" :class="['grid grid-cols-4 gap-2']">
        <RadioGroupItem
          v-for="id in colors"
          :key="id"
          :value="id"
          :aria-label="t(`${KEY}.colors.${id}`)"
          :class="[
            'group rounded-xl px-1 py-2.5',
            'flex flex-col cursor-pointer items-center gap-1.5',
            'bg-transparent data-[state=checked]:bg-primary-500/10 dark:data-[state=checked]:bg-primary-400/15',
            'outline-none focus-visible:ring-2 focus-visible:ring-primary-400/60',
            'transition-colors duration-200',
          ]"
        >
          <span :style="{ backgroundColor: phoneThemeSample(id) }" :class="['size-10 rounded-full', 'flex items-center justify-center', 'text-white']">
            <RadioGroupIndicator :class="['i-solar:check-circle-outline text-2xl']" />
          </span>
          <span :class="['text-xs']">{{ t(`${KEY}.colors.${id}`) }}</span>
        </RadioGroupItem>
      </RadioGroupRoot>
    </section>

    <section :class="['flex flex-col gap-3']">
      <h2 :class="['m-0', 'text-sm font-medium']">
        {{ t(`${KEY}.brightness`) }}
      </h2>
      <SelectTab v-model="brightness" :options="brightnessOptions" tab-space="compact" :aria-label="t(`${KEY}.brightness`)" />
    </section>
  </div>
</template>

import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { watch } from 'vue'

const COLOR_SETTING = defineDeviceSetting('phone', 'theme-color')

/** The theme colors that the owner can choose, as a hue and a saturation of the `primary` palette. */
export const phoneThemeColors = {
  gray: { hue: 220.44, saturation: 0 },
  blue: { hue: 220.44, saturation: 1 },
  purple: { hue: 295, saturation: 1 },
  pink: { hue: 350, saturation: 1 },
  red: { hue: 22, saturation: 1 },
  orange: { hue: 60, saturation: 1 },
  green: { hue: 150, saturation: 1 },
  teal: { hue: 185, saturation: 1 },
} as const satisfies Record<string, { hue: number, saturation: number }>

export type PhoneThemeColor = keyof typeof phoneThemeColors

/**
 * The color of a sample, close to the middle shade of the `primary` palette. The palette takes its chroma from the hue
 * of the whole page, so a sample from the palette changes with the chosen color.
 */
export function phoneThemeSample(color: PhoneThemeColor): string {
  const { hue, saturation } = phoneThemeColors[color]
  return `oklch(0.65 ${0.16 * saturation} ${hue})`
}

/** The theme color of this phone. The phone keeps it, and the whole page follows it, with the drawers. */
export function usePhoneThemeColor() {
  const color = useDeviceSetting<PhoneThemeColor>(COLOR_SETTING, 'blue')
  watch(color, (chosen) => {
    const { hue, saturation } = phoneThemeColors[chosen]
    document.documentElement.style.setProperty('--chromatic-hue', String(hue))
    document.documentElement.style.setProperty('--chromatic-sat', String(saturation))
  }, { immediate: true })
  return color
}

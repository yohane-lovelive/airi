import type { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'

import { cloneDeep, pick } from 'es-toolkit'

type MMDStore = ReturnType<typeof useMMD>

/**
 * The settings of an MMD model that the phone takes from the PC, so she looks the same there.
 *
 * The rest belongs to one screen: her place and size, the resolution, and the post-processing. The phone keeps the
 * post-processing off, so it uses only the lights in `graphicsAdjustments`. A motion file of the owner stays on the PC,
 * so the phone plays the built-in idle.
 */
const lookSettings = [
  'physicsEnabled',
  'ikEnabled',
  'grantEnabled',
  'physicsGravity',
  'bodyMotionEnabled',
  'cameraFov',
  'ambientColor',
  'ambientIntensity',
  'directionalColor',
  'directionalIntensity',
  'directionalPosition',
  'albedoGlow',
  'renderMode',
  'materialSurfaces',
  'graphicsAdjustments',
  'materialOpacity',
  'morphOverrides',
] as const satisfies (keyof MMDStore)[]

export type PhoneLook = Pick<MMDStore, typeof lookSettings[number]>

/** Reads the settings as plain values, which can leave this window. */
export function readLook(store: MMDStore): PhoneLook {
  return cloneDeep(pick(store, [...lookSettings]))
}

export function applyLook(store: MMDStore, look: PhoneLook): void {
  Object.assign(store, look)
}

export enum StageEnvironment {
  Web = 'web',
  Capacitor = 'capacitor',
  Tamagotchi = 'tamagotchi',
}

/**
 * Build-time dev flag, replaced by Vite as a literal `true`/`false` so the
 * unused branch is tree-shaken in production bundles.
 */
export const IS_DEV: boolean = import.meta.env.DEV

/**
 * Whether this build runs only on the machine that made it: the dev server, or the normal mode of
 * `apps/stage-tamagotchi/scripts/start-local.ts`. It decides two things:
 *
 * - The app sends no product events and no error reports to the AIRI team.
 * - The app shows the features that need files of the checkout, for example the Unity stage.
 */
export function isLocalBuild(): boolean {
  return import.meta.env.DEV || import.meta.env.VITE_LOCAL_BUILD === 'true'
}

export function isStageWeb(): boolean {
  return !import.meta.env.RUNTIME_ENVIRONMENT || import.meta.env.RUNTIME_ENVIRONMENT === 'browser'
}

export function isStageCapacitor(): boolean {
  return import.meta.env.RUNTIME_ENVIRONMENT === 'capacitor'
}

export function isStageTamagotchi(): boolean {
  return import.meta.env.RUNTIME_ENVIRONMENT === 'electron'
}

export function getStage() {
  if (isStageTamagotchi())
    return StageEnvironment.Tamagotchi

  if (isStageCapacitor())
    return StageEnvironment.Capacitor

  return StageEnvironment.Web
}

export function isUrlMode(mode: 'file' | 'server'): boolean {
  if (!import.meta.env.URL_MODE) {
    return mode === 'server'
  }

  return import.meta.env.URL_MODE === mode
}

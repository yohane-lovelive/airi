import type { ShortcutAccelerator, ShortcutModifier } from '@proj-airi/stage-shared/global-shortcut'

/** The main process registers this binding at the start. While the shortcut list does not have it, the keys do not work. */
export const SPOTLIGHT_SHORTCUT_ID = 'spotlight'

const safeModifiers = new Set<ShortcutModifier>(['cmd', 'ctrl', 'alt', 'super'])

export function isSafeSpotlightAccelerator(accelerator: ShortcutAccelerator): boolean {
  return accelerator.modifiers.some(modifier => safeModifiers.has(modifier))
}

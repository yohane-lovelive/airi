import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'
import type { OwnerPresenceSource } from '@proj-airi/stage-ui/libs/initiative/presence'

import { defineInvoke } from '@moeru/eventa'
import { electronEvents } from '@proj-airi/electron-eventa'

import { electronSystemIdleSeconds } from '../../shared/eventa'

/**
 * Tells autonomous speech whether the owner is at the computer.
 *
 * The idle time counts input in every app, not only in AIRI, so the owner who works in another app is present.
 * A screen lock or sleep means that the owner left at once.
 *
 * @param phone The phone of the owner. The owner who talks there is present too.
 */
export function createElectronOwnerPresenceSource(context: ReturnType<typeof useElectronEventaContext>['value'], phone?: { idleMs: () => number }): OwnerPresenceSource {
  const systemIdleSeconds = defineInvoke(context, electronSystemIdleSeconds)
  return {
    idleMs: async () => Math.min(await systemIdleSeconds() * 1_000, phone?.idleMs() ?? Number.POSITIVE_INFINITY),
    onAway: (listener) => {
      const stops = [
        context.on(electronEvents.powerMonitor.lockScreen, () => listener()),
        context.on(electronEvents.powerMonitor.suspended, () => listener()),
      ]
      return () => {
        for (const stop of stops)
          stop()
      }
    },
  }
}

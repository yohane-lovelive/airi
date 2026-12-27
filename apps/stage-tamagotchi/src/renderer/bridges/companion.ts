import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'

import { defineInvoke } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { useCompanionStore } from '@proj-airi/stage-ui/stores/companion'

import { electronCompanionGetShown, electronCompanionShownChanged } from '../../shared/eventa/companion'

/**
 * Tells this window whether the character is on the desktop. Only the main window can ask, because it hosts the stage.
 */
export function initializeCompanionBridge(context: ReturnType<typeof useElectronEventaContext>['value']) {
  const companion = useCompanionStore()
  // The answer of the main process takes a moment. After a start in the background, no model must load until then.
  companion.shown = new URLSearchParams(location.search).get('start-hidden') !== 'true'

  context.on(electronCompanionShownChanged, (event) => {
    if (event.body !== undefined)
      companion.shown = event.body
  })
  // A reload keeps the address, and the owner can have changed the state since the start.
  void defineInvoke(context, electronCompanionGetShown)()
    .then(shown => companion.shown = shown)
    .catch(error => console.warn('[companion] Failed to read whether the character is shown:', errorMessageFrom(error)))
}

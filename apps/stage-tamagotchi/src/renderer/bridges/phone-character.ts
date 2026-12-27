import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'

import { defineInvokeHandler } from '@moeru/eventa'
import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { useSettings } from '@proj-airi/stage-ui/stores/settings'

import { phoneCharacterGet, phoneCharacterRead } from '../../shared/eventa/phone'
import { readDisplayModelFile } from '../composables/display-model-file'
import { readLook } from '../phone/look'

/** Gives the character to the phones of the owner. Only the main window can answer, because it hosts the character. */
export function initializePhoneCharacterBridge(context: ReturnType<typeof useElectronEventaContext>['value']) {
  const settings = useSettings()
  const mmd = useMMD()

  defineInvokeHandler(context, phoneCharacterGet, () => {
    const model = settings.stageModelSelectedDisplayModel
    return {
      language: settings.language,
      model: model && { id: model.id, name: model.name, format: model.format },
      look: readLook(mmd),
    }
  })
  defineInvokeHandler(context, phoneCharacterRead, async ({ id }) => {
    const model = settings.stageModelSelectedDisplayModel
    return model?.id === id ? { data: (await readDisplayModelFile(model)).data } : undefined
  })
}

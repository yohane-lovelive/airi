import { defineEventa, defineInvokeEventa } from '@moeru/eventa'

/**
 * Whether the character stands on the desktop. The owner can put her away, and AIRI goes on in the background: the
 * chat, the memory, and the tasks of the owner. The page of the main window stops what needs her there: the drawing,
 * the voice, the microphone, the view of the screen, and the talks that she starts.
 */
export const electronCompanionGetShown = defineInvokeEventa<boolean>('eventa:invoke:electron:companion:get-shown')
/** The main process sends each change to the page of the main window. */
export const electronCompanionShownChanged = defineEventa<boolean>('eventa:event:electron:companion:shown-changed')
export const electronCompanionShow = defineInvokeEventa<void>('eventa:invoke:electron:companion:show')
export const electronCompanionPutAway = defineInvokeEventa<void>('eventa:invoke:electron:companion:put-away')

/** Whether AIRI starts in the background at a sign-in to the system, or `undefined` where the app cannot set it. */
export const electronLaunchAtLoginGet = defineInvokeEventa<boolean | undefined>('eventa:invoke:electron:launch-at-login:get')
export const electronLaunchAtLoginSet = defineInvokeEventa<boolean | undefined, boolean>('eventa:invoke:electron:launch-at-login:set')

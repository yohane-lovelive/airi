import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'
import { computed } from 'vue'

// The settings that this module reads and writes.
defineDeviceSetting('hermes-agent', 'enabled')
defineDeviceSetting('hermes-agent', 'has-key')

/**
 * Settings of the hermes agent, which does work on this PC that the owner asks for in the chat.
 *
 * The switch belongs to the owner and stays in the renderer, like every other module. The address and the key belong to
 * the Electron main process, which sends the requests. This store holds only {@link hasKey}, a flag that the desktop app
 * writes after it reads the main process, so the module card needs no IPC call.
 *
 * hermes can run commands, so the switch is off by default.
 */
export const useHermesAgentStore = defineStore('hermes-agent', () => {
  const enabled = useDeviceSetting<boolean>('hermes-agent.enabled', false)
  const hasKey = useDeviceSetting<boolean>('hermes-agent.has-key', false)
  const configured = computed(() => enabled.value && hasKey.value)

  function resetState() {
    enabled.reset()
    hasKey.reset()
  }

  return { enabled, hasKey, configured, resetState }
})

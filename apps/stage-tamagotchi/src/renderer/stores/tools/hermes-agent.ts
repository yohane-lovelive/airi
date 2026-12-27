import type { ExecutableTool } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'

import { defineInvokeHandler } from '@moeru/eventa'
import { useElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useLlmToolsStore } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useChatSessionStore } from '@proj-airi/stage-ui/stores/chat/session-store'
import { useHermesAgentStore } from '@proj-airi/stage-ui/stores/modules/hermes-agent'
import { TOOL_ICONS } from '@proj-airi/stage-ui/tools/icons'
import { defineStore } from 'pinia'
import { onScopeDispose, watch } from 'vue'

import { hermesAgentGetConfig, hermesTaskAnswer, hermesTaskList, hermesTaskNotify, hermesTaskStart, hermesTaskStop } from '../../../shared/eventa/hermes-agent'
import { createHermesAgentTools, hermesNoticeText } from './builtin/hermes-agent'

/**
 * Connects the chat to the tasks of hermes, which the main process owns.
 *
 * - The model gets the tools while the owner has hermes on and a key is stored. {@link refresh} runs in the leader, so
 *   another window can ask for it after a change of the settings.
 * - The main process sends the news of a task to the window that runs the chat. This store gives it to the conversation
 *   that asked for the task.
 */
export const useTamagotchiHermesAgentStore = defineStore('tamagotchi-hermes-agent-tools', () => {
  const llmToolsStore = useLlmToolsStore()
  const settings = useHermesAgentStore()
  const chat = useChatStore()
  const chatSession = useChatSessionStore()
  const getConfig = useElectronEventaInvoke(hermesAgentGetConfig)
  const startTask = useElectronEventaInvoke(hermesTaskStart)
  const listTasks = useElectronEventaInvoke(hermesTaskList)
  const stopTask = useElectronEventaInvoke(hermesTaskStop)
  const answerTask = useElectronEventaInvoke(hermesTaskAnswer)
  const toolIdPrefix = 'hermes-agent:'
  /** The number of the refresh in flight, so an earlier one cannot add its tools back. */
  let refreshGeneration = 0

  onScopeDispose(defineInvokeHandler(useElectronEventaContext().value, hermesTaskNotify, async (notice, options) => {
    if (!chatSession.isReady)
      throw new Error('The chat is not ready yet.')
    const { sessionId } = notice.task
    if (!chatSession.sessionMetas[sessionId])
      return { status: 'missing' }
    const receipt = await chat.notifyConversation(sessionId, {
      source: 'hermes-agent',
      messageId: notice.messageId,
      text: hermesNoticeText(notice),
    }, { waitForCompletion: false, signal: options?.abortController?.signal })
    if (!receipt)
      throw new Error('The conversation did not take the news of hermes.')
    return { status: 'stored' }
  }))

  async function refresh() {
    const generation = ++refreshGeneration
    const config = await getConfig()
    if (generation !== refreshGeneration)
      return
    settings.hasKey = config.hasKey

    const tools = settings.configured
      ? await createHermesAgentTools({
          enabled: () => settings.enabled,
          answersOwner: chat.answersOwnerRequest,
          start: input => startTask(input),
          list: () => listTasks(),
          stop: id => stopTask({ id }),
          answer: (id, answer) => answerTask({ id, answer }),
        })
      : []
    if (generation !== refreshGeneration)
      return

    llmToolsStore.removeToolsByIds(...llmToolsStore.tools.map(tool => tool.id).filter(id => id.startsWith(toolIdPrefix)))
    if (tools.length)
      llmToolsStore.addTools(...tools.map(tool => ({ ...tool, icon: TOOL_ICONS.hermesAgent, id: `${toolIdPrefix}${tool.name}` } satisfies ExecutableTool)))
  }

  watch(() => settings.configured, () => {
    void refresh().catch(error => console.warn('[hermes agent] Failed to refresh the tools:', error))
  })

  return { refresh }
}, {
  synced: {
    actions: ['refresh'],
    state: false,
  },
})

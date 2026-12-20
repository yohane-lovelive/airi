import type { Conversation, StreamOptions } from '@proj-airi/core-agent'
import type { GenerationProvider } from '@proj-airi/provider-inference'
import type { Tool } from '@xsai/text'

import type { RecorderRequestStart } from '../../../libs/perception/recorder'
import type { UsagePurpose } from '../../../libs/usage'
import type { DescribeToolImage } from './tool-images'

import { streamFrom as coreStreamFrom, isContentArrayRelatedError, isToolRelatedError, modelKey } from '@proj-airi/core-agent'
import { models as createModelCatalog, listModels } from '@xsai/model'
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

import { countRequestImages } from '../../../libs/usage'
import { useUsageStore } from '../../usage'
import { resolveLlmTools } from './tool-resolver'

export type { StreamEvent, StreamOptions } from '@proj-airi/core-agent'
export { isContentArrayRelatedError, isToolRelatedError } from '@proj-airi/core-agent'

/** Core stream options plus the stage-ui reader of images in tool results. */
export interface LlmStreamOptions extends StreamOptions {
  /** Reads the images in tool results as text. See {@link resolveLlmTools}. */
  describeToolImage?: DescribeToolImage
  /**
   * The only tools of a task beside the chat, for example the icon search of a tool card. The request gets them in
   * place of the tools of the chat, and without the tools of the provider, so a task runs nothing else.
   */
  taskTools?: Tool[]
  /** Why the call runs. The usage records sum the tokens of each purpose. */
  purpose?: UsagePurpose
}

/**
 * The purposes of the turns of the owner's own conversation. Their requests carry the system prompt and the tools of
 * the chat. A task or a scene has a prompt and tools of its own.
 */
const CHAT_PURPOSES: readonly UsagePurpose[] = ['owner-reply', 'initiative', 'commentary', 'mission']

export const useLLM = defineStore('llm', () => {
  const toolsCompatibility = ref<Map<string, boolean>>(new Map())
  const contentArrayCompatibility = ref<Map<string, boolean>>(new Map())
  const usage = useUsageStore()
  /**
   * The start of the newest chat request of this window: its system prompt and its tool definitions. The screen
   * recorder keeps it with a recording, so replay evaluation sends requests of the size that the app sends.
   */
  const lastChatRequestStart = shallowRef<RecorderRequestStart>()

  async function stream(model: string, chatProvider: GenerationProvider, context: Conversation, options?: LlmStreamOptions) {
    // Compatibility belongs to the model that received the failing request.
    let key = modelKey(model, chatProvider.generation(model))
    let toolExecutionStarted = false
    const { tools: customTools, describeToolImage, taskTools, purpose = 'other', ...streamOptions } = options ?? {}
    const correlation = streamOptions.requestCorrelation
    const attribution = correlation?.conversationId
      ? {
          sessionId: correlation.conversationId,
          turnId: correlation.turnId,
        }
      : undefined
    const resolveTools = async () => taskTools ?? await resolveLlmTools({
      customTools,
      describeImage: describeToolImage,
      attribution,
    })
    const builtinToolsResolver = resolveTools
    const resolveStep = streamOptions.resolveStep

    // Each attempt is recorded on its own, so a failed attempt counts as a call without tokens.
    const runStream = async () => {
      let requestModel = model
      let images = 0
      let rounds = 0
      let tokens: { input: number, output: number, total: number } | undefined
      try {
        await coreStreamFrom({
          model,
          chatProvider,
          conversation: context,
          options: {
            ...streamOptions,
            ...(taskTools ? { providerTools: false } : {}),
            // Core uses only the tools of a resolved step, so each step carries the complete tool list.
            resolveStep: resolveStep
              ? async () => {
                const step = await resolveStep()
                const tools = await resolveTools()
                const request = step.chatProvider.generation(step.model)
                // SDK setup can fail before the request projection runs.
                key = modelKey(step.model, request)
                if (CHAT_PURPOSES.includes(purpose)) {
                  lastChatRequestStart.value = {
                    model: step.model,
                    purpose,
                    systemPrompt: step.systemPrompt,
                    // The definition only. The code that runs a tool stays in the app.
                    tools: tools.map(tool => ({
                      type: 'function',
                      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema.schema, strict: tool.strict },
                    })),
                  }
                }
                return { ...step, chatProvider: { generation: () => request }, tools }
              }
              : undefined,
            prepareConversation: async (conversation, target) => {
              key = modelKey(target.model, target.request)
              requestModel = target.model
              const prepared = await streamOptions.prepareConversation?.(conversation, target) ?? conversation
              images += countRequestImages(prepared)
              return prepared
            },
            onStreamEvent: async (event) => {
              if (event.type === 'tool-call')
                toolExecutionStarted = true
              await streamOptions.onStreamEvent?.(event)
            },
            onGeneratedTurn: async (turn) => {
              rounds = turn.rounds.filter(round => round.modelCall).length
              await streamOptions.onGeneratedTurn?.(turn)
            },
            onUsage: async (reported) => {
              if (reported.source === 'reported')
                tokens = { input: reported.inputTokens ?? 0, output: reported.outputTokens ?? 0, total: reported.totalTokens ?? 0 }
              await streamOptions.onUsage?.(reported)
            },
            toolsCompatibility: toolsCompatibility.value,
            contentArrayCompatibility: contentArrayCompatibility.value,
          },
          builtinToolsResolver,
        })
      }
      finally {
        void usage.record({ purpose, model: requestModel, at: Date.now(), calls: Math.max(1, rounds), tokens, images })
      }
    }

    try {
      await runStream()
    }
    catch (err) {
      if (isToolRelatedError(err)) {
        console.warn(`[llm] Auto-disabling tools for "${key}" due to tool-related error`)
        toolsCompatibility.value.set(key, false)
      }
      // NOTICE:
      // Auto-degrade content-part arrays to plain strings on the next attempt
      // when the provider returned the Rust/serde-style "expected a string"
      // 400. We retry once inline so the user's failing turn recovers without
      // requiring them to resend; subsequent calls reuse the cached degrade.
      // See: https://github.com/moeru-ai/airi/issues/1500
      if (isContentArrayRelatedError(err) && contentArrayCompatibility.value.get(key) !== false) {
        console.warn(`[llm] Auto-disabling content-part arrays for "${key}" and retrying once`)
        contentArrayCompatibility.value.set(key, false)
        // A completed tool can have external effects. A full retry must not repeat it.
        if (toolExecutionStarted)
          throw err
        await runStream()
        return
      }
      throw err
    }
  }

  async function models(apiUrl: string, apiKey: string) {
    if (apiUrl === '')
      return []

    try {
      return await listModels(createModelCatalog({
        baseURL: (apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`) as `${string}/`,
        apiKey,
      }))
    }
    catch (err) {
      if (String(err).includes(`Failed to construct 'URL': Invalid URL`))
        return []
      throw err
    }
  }

  return {
    models,
    stream,
    lastChatRequestStart,
  }
})

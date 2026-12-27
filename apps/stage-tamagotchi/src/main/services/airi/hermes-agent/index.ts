import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { WebContents } from 'electron'

import type { HermesTaskNotice } from '../../../../shared/eventa/hermes-agent'
import type { HermesApprovalView } from '../../../../shared/eventa/terminal-approval'

import { useLogg } from '@guiiai/logg'
import { defineInvoke, defineInvokeHandler } from '@moeru/eventa'
import { minutesToMilliseconds } from 'date-fns'
import { BrowserWindow } from 'electron'
import { array, object, string } from 'valibot'

import { hermesAgentCheck, hermesAgentGetConfig, hermesAgentSetConfig, hermesTaskAnswer, hermesTaskList, hermesTaskNotify, hermesTaskStart, hermesTaskStop } from '../../../../shared/eventa/hermes-agent'
import { createConfig } from '../../../libs/electron/persistence'
import { createWindowContext, requireMainFrameSender } from '../../../libs/electron/window-context'
import { toTokenPreview } from '../home-assistant/request'
import { defaultBaseUrl, HermesClient, normalizeBaseUrl } from './client'
import { HermesTasks, storedTaskSchema } from './tasks'

/**
 * How long the chat can take to store a notice. The chat takes it after the reply that runs now. A window that still
 * loads has no handler, so its call never ends without a limit.
 */
const notifyTimeoutMs = minutesToMilliseconds(1)

/**
 * Registers the service that gives tasks of the owner to the hermes agent on this PC.
 *
 * The main process owns the key, the tasks, and the approval cards. The window that runs the chat starts a task and
 * stores its news as notices.
 *
 * Returns:
 * - `dispose` stops reading the tasks. The work in hermes goes on, and the next start of AIRI reads it again.
 */
export function setupHermesAgent(context: ReturnType<typeof createContext>['context'], options: {
  /** The window that runs the chat. */
  getRuntime: () => WebContents | undefined
  /** Shows an approval card in the chat. It resolves `false` when `signal` aborts first. */
  askOwner: (view: HermesApprovalView, signal: AbortSignal) => Promise<boolean>
}) {
  const log = useLogg('main/hermes-agent').useGlobalConfig()
  const config = createConfig('hermes-agent', 'v1.json', object({ baseUrl: string(), key: string() }), {
    default: { baseUrl: defaultBaseUrl, key: '' },
    autoHeal: true,
  })
  config.setup()
  const stored = createConfig('hermes-agent-tasks', 'v1.json', object({ tasks: array(storedTaskSchema) }), {
    default: { tasks: [] },
    autoHeal: true,
  })
  stored.setup()

  function read() {
    return config.get() ?? { baseUrl: defaultBaseUrl, key: '' }
  }

  function client() {
    const { baseUrl, key } = read()
    if (!key)
      throw new Error('AIRI has no key for hermes yet. The owner can enter it in Settings > Modules > Hermes agent.')
    // The file can hold an address that the settings page did not check.
    return new HermesClient(normalizeBaseUrl(baseUrl), key)
  }

  function toPublic({ baseUrl, key }: { baseUrl: string, key: string }) {
    return { baseUrl, hasKey: Boolean(key), keyPreview: toTokenPreview(key) }
  }

  async function notify(notice: HermesTaskNotice, signal: AbortSignal) {
    const runtime = options.getRuntime()
    const window = runtime && !runtime.isDestroyed() ? BrowserWindow.fromWebContents(runtime) : null
    if (!window || window.isDestroyed())
      throw new Error('The window that runs the chat is not open.')
    const { context: windowContext, dispose } = createWindowContext(window)
    try {
      const { status } = await defineInvoke(windowContext, hermesTaskNotify)(notice, { signal: AbortSignal.any([signal, AbortSignal.timeout(notifyTimeoutMs)]) })
      return status
    }
    finally {
      await dispose()
    }
  }

  const tasks = new HermesTasks({
    client,
    load: () => stored.get()?.tasks.map(task => ({ ...task })) ?? [],
    save: tasks => stored.update({ tasks }),
    askOwner: (task, prompt, signal) => options.askOwner({
      kind: 'hermes-agent',
      actionId: `hermes:${prompt.prompt_id}`,
      request: task.request,
      command: prompt.command,
      description: prompt.description,
      sessionId: task.sessionId,
      turnId: task.turnId,
      ...(task.toolCallId ? { toolCallId: task.toolCallId } : {}),
    }, signal),
    notify,
    log: (message, error) => log.withError(error).warn(message),
  })

  defineInvokeHandler(context, hermesAgentGetConfig, () => toPublic(read()))
  defineInvokeHandler(context, hermesAgentSetConfig, (update, invocation) => {
    requireMainFrameSender(invocation)
    const current = read()
    const next = {
      baseUrl: update.baseUrl === undefined ? current.baseUrl : normalizeBaseUrl(update.baseUrl),
      key: update.key === undefined ? current.key : update.key.trim(),
    }
    config.update(next)
    return toPublic(next)
  })
  defineInvokeHandler(context, hermesAgentCheck, async () => {
    await client().check()
    return true as const
  })

  defineInvokeHandler(context, hermesTaskStart, async (input, invocation) => {
    // hermes can run commands on this PC. Only the window that runs the chat knows that the owner asked for the task.
    if (requireMainFrameSender(invocation) !== options.getRuntime())
      throw new Error('Only the chat can start a hermes task.')
    return await tasks.start(input)
  })
  defineInvokeHandler(context, hermesTaskList, () => tasks.list())
  defineInvokeHandler(context, hermesTaskStop, async ({ id }, invocation) => {
    requireMainFrameSender(invocation)
    return await tasks.stop(id)
  })
  defineInvokeHandler(context, hermesTaskAnswer, async ({ id, answer }, invocation) => {
    if (requireMainFrameSender(invocation) !== options.getRuntime())
      throw new Error('Only the chat can answer a hermes task.')
    return await tasks.answer(id, answer)
  })

  return { dispose: () => tasks.dispose() }
}

import type { EventContext } from '@moeru/eventa'

import type { HermesTask, HermesTaskNotice } from '../../../../shared/eventa/hermes-agent'

import messages from '@proj-airi/i18n/locales'

import { defineInvoke, defineInvokeHandler } from '@moeru/eventa'
import { seedDeviceSetting } from '@proj-airi/stage-shared/storage'
import { useLlmToolsStore } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useChatSessionStore } from '@proj-airi/stage-ui/stores/chat/session-store'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import HermesAgentPage from './hermes-agent.vue'

import { hermesAgentCheck, hermesAgentGetConfig, hermesAgentSetConfig, hermesTaskList, hermesTaskNotify, hermesTaskStop } from '../../../../shared/eventa/hermes-agent'

const bridge = vi.hoisted(() => ({ context: undefined as unknown }))

// One context stands for the IPC between the window and the main process.
vi.mock('@proj-airi/electron-vueuse', async (importOriginal) => {
  const { createContext, defineInvoke } = await import('@moeru/eventa')
  const { shallowRef } = await import('vue')
  const context = createContext()
  bridge.context = context
  return {
    ...await importOriginal<typeof import('@proj-airi/electron-vueuse')>(),
    useElectronEventaContext: () => shallowRef(context),
    useElectronEventaInvoke: (event: Parameters<typeof defineInvoke>[1]) => defineInvoke(context, event),
  }
})

const finished: HermesTask = { id: 'ab12', sessionId: 'chat_1', request: 'Sort the downloads.', status: 'finished', startedAt: Date.now(), endedAt: Date.now(), output: 'Moved 12 files.' }
const running: HermesTask = { id: 'cd34', sessionId: 'chat_1', request: 'Write the report.', status: 'running', startedAt: Date.now() }

function mainProcess() {
  const context = bridge.context as EventContext<unknown, { raw?: unknown }>
  const state = { baseUrl: 'http://127.0.0.1:8642', key: '', tasks: [] as HermesTask[] }
  const toPublic = () => ({ baseUrl: state.baseUrl, hasKey: Boolean(state.key), keyPreview: state.key ? '…cdef' : '' })
  const setConfig = vi.fn((update: { baseUrl?: string, key?: string }) => {
    Object.assign(state, update)
    return toPublic()
  })
  const check = vi.fn(async () => true as const)
  const stop = vi.fn(({ id }: { id: string }) => {
    const task = state.tasks.find(task => task.id === id)!
    task.status = 'stopped'
    return task
  })
  const stops = [
    defineInvokeHandler(context, hermesAgentGetConfig, toPublic),
    defineInvokeHandler(context, hermesAgentSetConfig, setConfig),
    defineInvokeHandler(context, hermesAgentCheck, check),
    // IPC copies every value.
    defineInvokeHandler(context, hermesTaskList, () => structuredClone(state.tasks)),
    defineInvokeHandler(context, hermesTaskStop, stop),
  ]
  onTestFinished(() => stops.forEach(stop => stop()))
  return { state, setConfig, check, stop, notify: (notice: HermesTaskNotice) => defineInvoke(context, hermesTaskNotify)(notice) }
}

async function openPage() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const screen = await render(HermesAgentPage, { global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: messages as never })] } })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return screen
}

function toolNames() {
  return useLlmToolsStore().tools.map(tool => tool.name)
}

describe('hermes agent page', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('gives the model the tools after the owner stored a key and turned hermes on', async () => {
    const main = mainProcess()
    const screen = await openPage()
    await expect.element(screen.getByLabelText('Address')).toHaveValue('http://127.0.0.1:8642')

    await screen.getByLabelText('Key').fill('0123456789abcdef')
    await screen.getByRole('button', { name: 'Save and test' }).click()
    await expect.element(screen.getByText('Connected. hermes takes tasks.')).toBeVisible()
    expect(main.setConfig).toHaveBeenCalledWith({ baseUrl: 'http://127.0.0.1:8642', key: '0123456789abcdef' }, expect.anything())
    expect(main.check).toHaveBeenCalledTimes(1)
    // The switch is off by default, so a stored key alone gives the model nothing.
    expect(toolNames()).toEqual([])
    await expect.element(screen.getByLabelText('Key')).toHaveValue('')

    await screen.getByText('Give work to hermes').click()
    await expect.poll(toolNames).toEqual(['hermes_start_task', 'hermes_list_tasks', 'hermes_stop_task', 'hermes_answer_question'])

    await screen.getByText('Give work to hermes').click()
    await expect.poll(toolNames).toEqual([])
  })

  it('shows why the connection failed', async () => {
    const main = mainProcess()
    main.check.mockRejectedValue(new Error('hermes refused the key.'))
    const screen = await openPage()
    await screen.getByRole('button', { name: 'Save and test' }).click()
    await expect.element(screen.getByRole('alert')).toHaveTextContent('That did not work. hermes refused the key.')
  })

  it('lists the tasks, and stops one that runs', async () => {
    const main = mainProcess()
    main.state.tasks = [structuredClone(running), structuredClone(finished)]
    const screen = await openPage()

    await expect.element(screen.getByText('Sort the downloads.')).toBeVisible()
    await screen.getByText('Report', { exact: true }).click()
    await expect.element(screen.getByText('Moved 12 files.')).toBeVisible()
    await screen.getByRole('button', { name: 'Stop' }).click()

    expect(main.stop).toHaveBeenCalledWith({ id: 'cd34' }, expect.anything())
    await expect.element(screen.getByText(/^Stopped/)).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Stop' })).not.toBeInTheDocument()
  })

  it('tells the conversation that asked for the task about the result', async () => {
    seedDeviceSetting('hermes-agent.enabled', true)
    const main = mainProcess()
    await openPage()
    const chat = useChatStore()
    const sessions = useChatSessionStore()
    const notice: HermesTaskNotice = { kind: 'ended', messageId: 'hermes:ab12:ended', task: finished }

    await sessions.initialize()
    await expect(main.notify(notice)).resolves.toEqual({ status: 'missing' })

    const sessionId = await sessions.createSession('airi')
    const notifyConversation = vi.spyOn(chat, 'notifyConversation').mockResolvedValue({ sessionId, messageId: notice.messageId })
    await expect(main.notify({ ...notice, task: { ...finished, sessionId } })).resolves.toEqual({ status: 'stored' })
    expect(notifyConversation).toHaveBeenCalledWith(sessionId, expect.objectContaining({ source: 'hermes-agent', messageId: 'hermes:ab12:ended', text: expect.stringContaining('Moved 12 files.') }), expect.objectContaining({ waitForCompletion: false }))

    // The main process tries again later when the chat did not take the notice.
    notifyConversation.mockResolvedValue(undefined)
    await expect(main.notify({ ...notice, task: { ...finished, sessionId } })).rejects.toThrow('did not take the news')
  })
})

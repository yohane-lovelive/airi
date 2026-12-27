import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { HermesTaskNotice, HermesTaskStart } from '../../../../shared/eventa/hermes-agent'

import { createServer } from 'node:http'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { HermesClient } from './client'
import { HermesTasks } from './tasks'

type TasksOptions = ConstructorParameters<typeof HermesTasks>[0]
type StoredTasks = ReturnType<TasksOptions['load']>

/**
 * A hermes on this PC that a test drives. It follows the runs API: a run has a state that a client reads, and a prompt
 * leaves `pending_controls` when it gets its answer.
 */
class StandInHermes {
  readonly runs = new Map<string, Record<string, unknown> & { pending_controls: Array<Record<string, unknown>> }>()
  readonly requests: Array<{ path: string, body: Record<string, unknown> }> = []
  private server: Server | undefined
  private port = 0

  async listen() {
    const server = createServer((request, response) => {
      let text = ''
      request.on('data', chunk => text += chunk)
      request.on('end', () => {
        const [status, body] = this.answer(request.method ?? '', request.url ?? '', text ? JSON.parse(text) : {})
        response.writeHead(status, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify(body))
      })
    })
    this.server = server
    await new Promise<void>(resolve => server.listen(this.port, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
  }

  async close() {
    const server = this.server
    this.server = undefined
    server?.closeAllConnections()
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
  }

  client() {
    return new HermesClient(`http://127.0.0.1:${this.port}`, 'the-key')
  }

  sent(suffix: string) {
    return this.requests.filter(request => request.path.endsWith(suffix)).map(request => request.body)
  }

  private answer(method: string, path: string, body: Record<string, unknown>): [number, unknown] {
    if (method === 'POST')
      this.requests.push({ path, body })
    if (path === '/v1/runs') {
      const id = `run_${this.runs.size + 1}`
      this.runs.set(id, { status: 'running', session_id: body.session_id ?? `session_${id}`, pending_controls: [] })
      return [202, { run_id: id, status: 'started' }]
    }
    const [, , , id, action] = path.split('/')
    const run = this.runs.get(id)
    if (!run)
      return [404, { error: { message: `Run not found: ${id}`, code: 'run_not_found' } }]
    if (action === 'stop')
      run.status = 'cancelled'
    if (action === 'approval' || action === 'clarify')
      Object.assign(run, { status: 'running', pending_controls: run.pending_controls.filter(prompt => prompt.prompt_id !== body.request_id) })
    return [200, action ? {} : run]
  }
}

const start: HermesTaskStart = { request: 'Sort the downloads.', sessionId: 'chat_1', turnId: 'turn_1', toolCallId: 'call_1' }
const approval = { kind: 'approval', prompt_id: 'prompt_1', execution_generation: 1, command: 'del a.txt', description: 'Deletes a file' }
const question = { kind: 'clarify', prompt_id: 'prompt_2', execution_generation: 1, question: 'Which folder?', choices: ['A', 'B'] }

const cleanups: Array<() => Promise<void> | void> = []

async function open(overrides: Partial<TasksOptions> = {}) {
  const hermes = new StandInHermes()
  await hermes.listen()
  const disk: { tasks: StoredTasks } = { tasks: [] }
  const notices: HermesTaskNotice[] = []
  const create = (more: Partial<TasksOptions> = {}) => {
    const tasks = new HermesTasks({
      client: () => hermes.client(),
      load: () => structuredClone(disk.tasks),
      save: (tasks) => { disk.tasks = structuredClone(tasks) },
      askOwner: (_task, _prompt, signal) => new Promise(resolve => signal.addEventListener('abort', () => resolve(false))),
      notify: async (notice) => {
        notices.push(notice)
        return 'stored'
      },
      log: () => {},
      ...overrides,
      ...more,
      limits: { pollIntervalMs: 5, ...overrides.limits, ...more.limits },
    })
    cleanups.push(() => tasks.dispose())
    return tasks
  }
  cleanups.push(() => hermes.close())
  return { hermes, disk, notices, create, tasks: create() }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0))
    await cleanup()
})

describe('hermesTasks', () => {
  it('tells the chat the report of a finished task one time', async () => {
    const { hermes, notices, tasks } = await open()
    const task = await tasks.start(start)
    hermes.runs.get('run_1')!.tool = 'terminal'
    await vi.waitFor(() => expect(tasks.list()[0].step).toBe('terminal'))

    Object.assign(hermes.runs.get('run_1')!, { status: 'completed', output: 'Moved 12 files.' })

    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].kind).toBe('ended')
    expect(notices[0].messageId).toBe(`hermes:${task.id}:ended`)
    expect(notices[0].task).toMatchObject({ id: task.id, sessionId: 'chat_1', status: 'finished', output: 'Moved 12 files.' })
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(notices).toHaveLength(1)
  })

  it('sends the decision of the owner for one action', async () => {
    const askOwner = vi.fn<TasksOptions['askOwner']>(async () => true)
    const { hermes, tasks } = await open({ askOwner })
    await tasks.start(start)

    Object.assign(hermes.runs.get('run_1')!, { status: 'waiting_for_approval', pending_controls: [approval] })

    await vi.waitFor(() => expect(hermes.sent('/approval')).toEqual([{ request_id: 'prompt_1', execution_generation: 1, choice: 'once' }]))
    await vi.waitFor(() => expect(tasks.list()[0].status).toBe('running'))
    expect(askOwner).toHaveBeenCalledTimes(1)
  })

  it('refuses the action when the owner refuses it', async () => {
    const { hermes, tasks } = await open({ askOwner: async () => false })
    await tasks.start(start)
    hermes.runs.get('run_1')!.pending_controls = [approval]
    await vi.waitFor(() => expect(hermes.sent('/approval')).toEqual([{ request_id: 'prompt_1', execution_generation: 1, choice: 'deny' }]))
  })

  it('closes the card without a decision when hermes stops waiting for it', async () => {
    let signal: AbortSignal | undefined
    const { hermes, notices, tasks } = await open({
      askOwner: (_task, _prompt, given) => {
        signal = given
        return new Promise(resolve => given.addEventListener('abort', () => resolve(false)))
      },
    })
    await tasks.start(start)
    hermes.runs.get('run_1')!.pending_controls = [approval]
    await vi.waitFor(() => expect(notices.map(notice => notice.kind)).toEqual(['approval']))
    expect(notices[0].task.status).toBe('approval')

    hermes.runs.get('run_1')!.pending_controls = []

    await vi.waitFor(() => expect(signal?.aborted).toBe(true))
    await vi.waitFor(() => expect(tasks.list()[0].status).toBe('running'))
    expect(hermes.sent('/approval')).toEqual([])
  })

  it('brings a question to the chat and its answer to hermes', async () => {
    const { hermes, notices, tasks } = await open()
    const { id } = await tasks.start(start)
    hermes.runs.get('run_1')!.pending_controls = [question]
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0]).toMatchObject({ kind: 'question', messageId: 'hermes:prompt_2', task: { status: 'question', question: { text: 'Which folder?', choices: ['A', 'B'] } } })

    await tasks.answer(id, 'B')

    expect(hermes.sent('/clarify')).toEqual([{ request_id: 'prompt_2', execution_generation: 1, answer: 'B' }])
    await expect(tasks.answer(id, 'A')).rejects.toThrow('has no open question')
  })

  it('tells no news about a task that the owner stopped', async () => {
    const { hermes, notices, tasks } = await open()
    const { id } = await tasks.start(start)

    await tasks.stop(id)

    await vi.waitFor(() => expect(tasks.list()[0].status).toBe('stopped'))
    expect(hermes.sent('/stop')).toHaveLength(1)
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(notices).toEqual([])
  })

  it('goes on in the conversation of an earlier task', async () => {
    const { hermes, notices, tasks } = await open()
    const first = await tasks.start(start)
    await expect(tasks.start({ ...start, continues: first.id })).rejects.toThrow('still runs')
    Object.assign(hermes.runs.get('run_1')!, { status: 'completed', output: 'Done.' })
    await vi.waitFor(() => expect(notices).toHaveLength(1))

    await tasks.start({ ...start, request: 'Undo it.', continues: first.id })

    expect(hermes.sent('/v1/runs')[1]).toMatchObject({ input: 'Undo it.', session_id: 'session_run_1' })
    await expect(tasks.start({ ...start, continues: 'nothing' })).rejects.toThrow('There is no hermes task')
  })

  it('takes no more than three tasks at a time', async () => {
    const { tasks } = await open()
    await tasks.start(start)
    await tasks.start(start)
    await tasks.start(start)
    await expect(tasks.start(start)).rejects.toThrow('already works on 3 tasks')
  })

  it('delivers a result again until the chat stores it', async () => {
    const notify = vi.fn<TasksOptions['notify']>()
      .mockRejectedValueOnce(new Error('The window is not open.'))
      .mockResolvedValue('stored')
    const { hermes, disk, tasks } = await open({ notify })
    await tasks.start(start)
    Object.assign(hermes.runs.get('run_1')!, { status: 'failed', error: 'No model.' })

    await vi.waitFor(() => expect(disk.tasks[0].settled).toBe(true))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify.mock.calls[1][0].messageId).toBe(notify.mock.calls[0][0].messageId)
    expect(notify.mock.calls[1][0].task).toMatchObject({ status: 'failed', output: 'No model.' })
  })

  it('takes back news that is out of date before the chat stored it', async () => {
    const signals: AbortSignal[] = []
    let decide = (_approved: boolean) => {}
    const { hermes, tasks } = await open({
      askOwner: () => new Promise(resolve => decide = resolve),
      // The chat is busy, so the notice waits.
      notify: (_notice, signal) => {
        signals.push(signal)
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
      },
    })
    await tasks.start(start)
    hermes.runs.get('run_1')!.pending_controls = [approval]
    await vi.waitFor(() => expect(signals).toHaveLength(1))

    decide(true)

    await vi.waitFor(() => expect(signals[0].aborted).toBe(true))
    await vi.waitFor(() => expect(hermes.sent('/approval')).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(signals).toHaveLength(1)
  })

  it('goes on after a restart of AIRI', async () => {
    const { hermes, disk, notices, create, tasks } = await open()
    await tasks.start(start)
    tasks.dispose()
    Object.assign(hermes.runs.get('run_1')!, { status: 'completed', output: 'Done while AIRI was closed.' })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(notices).toEqual([])
    expect(disk.tasks[0].status).toBe('running')

    create()

    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].task.output).toBe('Done while AIRI was closed.')
  })

  it('waits while hermes restarts', async () => {
    const { hermes, notices, tasks } = await open()
    await tasks.start(start)
    await hermes.close()
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(tasks.list()[0].status).toBe('running')

    Object.assign(hermes.runs.get('run_1')!, { status: 'completed', output: 'Done.' })
    await hermes.listen()

    await vi.waitFor(() => expect(notices[0]?.task.status).toBe('finished'))
  })

  it('gives a task up when hermes stays away or does not know it', async () => {
    const { hermes, notices, tasks } = await open({ limits: { unreachableLimitMs: 20 } })
    await tasks.start(start)
    hermes.runs.clear()
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].task).toMatchObject({ status: 'lost', output: 'hermes no longer knows this task.' })

    await tasks.start(start)
    await hermes.close()
    await vi.waitFor(() => expect(notices).toHaveLength(2))
    expect(notices[1].task.status).toBe('lost')
    expect(notices[1].task.output).toContain('could not reach hermes for a long time')
  })

  it('keeps the latest ended tasks only', async () => {
    const { hermes, disk, tasks } = await open({ limits: { maxEnded: 2 } })
    for (const request of ['one', 'two', 'three']) {
      await tasks.start({ ...start, request })
      Object.assign([...hermes.runs.values()].at(-1)!, { status: 'completed', output: request })
      await vi.waitFor(() => expect(disk.tasks.at(-1)?.settled).toBe(true))
    }
    expect(tasks.list().map(task => task.request)).toEqual(['three', 'two'])
  })
})

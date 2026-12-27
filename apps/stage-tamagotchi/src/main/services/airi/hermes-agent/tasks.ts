import type { HermesTask, HermesTaskNotice, HermesTaskStart } from '../../../../shared/eventa/hermes-agent'
import type { ApprovalPrompt, HermesClient, HermesRun, QuestionPrompt } from './client'

import { randomUUID } from 'node:crypto'

import { errorMessageFrom } from '@moeru/std'
import { minutesToMilliseconds } from 'date-fns'

import * as v from 'valibot'

import { hermesTaskStatusSchema } from '../../../../shared/eventa/hermes-agent'
import { HermesRefusal } from './client'

export const storedTaskSchema = v.object({
  id: v.string(),
  runId: v.string(),
  /** The conversation of the task in hermes. A later task can go on there. */
  hermesSessionId: v.optional(v.string()),
  sessionId: v.string(),
  turnId: v.string(),
  toolCallId: v.optional(v.string()),
  request: v.string(),
  status: hermesTaskStatusSchema,
  startedAt: v.number(),
  endedAt: v.optional(v.number()),
  step: v.optional(v.string()),
  output: v.optional(v.string()),
  /** Whether the chat stored the result, or the owner stopped the task and needs no result. */
  settled: v.boolean(),
})
type StoredTask = v.InferOutput<typeof storedTaskSchema>

const defaults = {
  /** How often AIRI reads the state of its tasks. Each read is one small request on this PC. */
  pollIntervalMs: 2_000,
  /** An update of hermes takes several minutes, and a run survives it, so a shorter silence means nothing. */
  unreachableLimitMs: minutesToMilliseconds(15),
  maxRunning: 3,
  /** The tasks that ended and stay in the list, so the owner can ask about them or go on with one. */
  maxEnded: 20,
  maxOutputLength: 20_000,
}

function isRunning(task: StoredTask) {
  return task.status === 'running' || task.status === 'approval' || task.status === 'question'
}

/**
 * The tasks that the owner gave to hermes.
 *
 * State:
 * - `tasks` is on the disk, so a task goes on, and its result arrives, after a restart of AIRI.
 * - `approvals` and `questions` hold what hermes waits for now. They are in memory only, because each read of a run
 *   returns them again.
 * - `outbox` holds what the chat did not store yet. A failed delivery stays there for the next round. News that is
 *   out of date leaves the outbox, and its `controller` aborts a delivery that still waits.
 *
 * A round reads every running task, then starts the deliveries. It does not wait for them, because the chat takes a
 * notice only after its running reply. Rounds run one after the other while a task runs or the outbox holds something,
 * and stop otherwise. {@link dispose} stops the rounds and closes the cards. It does not stop the work in hermes.
 */
export class HermesTasks {
  private tasks: StoredTask[]
  private readonly approvals = new Map<string, { taskId: string, controller: AbortController }>()
  private readonly questions = new Map<string, QuestionPrompt>()
  private readonly outbox = new Map<string, { kind: HermesTaskNotice['kind'], taskId: string, controller: AbortController, delivering: boolean }>()
  private readonly unreachableSince = new Map<string, number>()
  /** The tasks that the owner stopped here. Their end is no news. */
  private readonly stopping = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private round: Promise<void> | undefined
  private disposed = false
  private readonly limits: typeof defaults

  constructor(private readonly options: {
    client: () => HermesClient
    load: () => StoredTask[]
    save: (tasks: StoredTask[]) => void
    /** Shows a card for one action. It resolves `false` when `signal` aborts first. */
    askOwner: (task: StoredTask, prompt: ApprovalPrompt, signal: AbortSignal) => Promise<boolean>
    /** Stores a notice in the chat. It throws when the chat cannot take it now, and when `signal` aborts first. */
    notify: (notice: HermesTaskNotice, signal: AbortSignal) => Promise<'stored' | 'missing'>
    log: (message: string, error: unknown) => void
    limits?: Partial<typeof defaults>
  }) {
    this.limits = { ...defaults, ...options.limits }
    this.tasks = options.load()
    for (const task of this.tasks) {
      if (!isRunning(task) && !task.settled)
        this.tell(task, 'ended', `${task.id}:ended`)
    }
    this.schedule()
  }

  list(): HermesTask[] {
    return this.tasks.map(task => this.viewOf(task)).reverse()
  }

  async start(input: HermesTaskStart): Promise<HermesTask> {
    if (this.tasks.filter(isRunning).length >= this.limits.maxRunning)
      throw new Error(`hermes already works on ${this.limits.maxRunning} tasks of AIRI. Wait for one to end, or stop one.`)

    const earlier = input.continues ? this.find(input.continues) : undefined
    if (earlier && isRunning(earlier))
      throw new Error(`The task ${earlier.id} still runs. Wait for its result before you go on with it.`)
    // hermes holds later work in a conversation back while the outcome of a run there is unknown.
    if (earlier && (earlier.status === 'lost' || !earlier.hermesSessionId))
      throw new Error(`hermes cannot go on with the task ${earlier.id}. Start a new task with everything that it needs.`)

    const id = randomUUID().slice(0, 8)
    const runId = await this.options.client().start(input.request, `airi-${randomUUID()}`, earlier?.hermesSessionId)
    const task: StoredTask = {
      id,
      runId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
      request: input.request,
      status: 'running',
      startedAt: Date.now(),
      settled: false,
    }
    this.tasks.push(task)
    this.save()
    this.schedule()
    return this.viewOf(task)
  }

  async stop(id: string): Promise<HermesTask> {
    const task = this.find(id)
    if (!isRunning(task))
      return this.viewOf(task)
    await this.options.client().stop(task.runId)
    this.stopping.add(id)
    return this.viewOf(task)
  }

  async answer(id: string, answer: string): Promise<HermesTask> {
    const task = this.find(id)
    const question = this.questions.get(id)
    if (!question)
      throw new Error(`The task ${id} has no open question.`)
    await this.options.client().answer(task.runId, question, answer)
    // The next round reads what hermes does with the answer. A second answer has no question before that.
    this.questions.delete(id)
    this.dropNews(question.prompt_id)
    task.status = 'running'
    this.save()
    return this.viewOf(task)
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.timer)
    for (const { controller } of this.approvals.values())
      controller.abort()
    this.approvals.clear()
    for (const { controller } of this.outbox.values())
      controller.abort()
  }

  private find(id: string): StoredTask {
    const task = this.tasks.find(task => task.id === id)
    if (!task)
      throw new Error(`There is no hermes task with the id "${id}".`)
    return task
  }

  private viewOf(task: StoredTask): HermesTask {
    const question = this.questions.get(task.id)
    return {
      id: task.id,
      sessionId: task.sessionId,
      request: task.request,
      status: task.status,
      startedAt: task.startedAt,
      ...(task.endedAt === undefined ? {} : { endedAt: task.endedAt }),
      ...(task.step ? { step: task.step } : {}),
      ...(question ? { question: { text: question.question, choices: question.choices } } : {}),
      ...(task.output ? { output: task.output } : {}),
    }
  }

  private save() {
    const ended = this.tasks.filter(task => !isRunning(task) && task.settled)
    const dropped = new Set(ended.slice(0, Math.max(0, ended.length - this.limits.maxEnded)))
    this.tasks = this.tasks.filter(task => !dropped.has(task))
    this.options.save(this.tasks.map(task => ({ ...task })))
  }

  /** Queues news for the chat. `key` names the news, so the chat stores it one time. */
  private tell(task: StoredTask, kind: HermesTaskNotice['kind'], key: string) {
    this.outbox.set(key, { kind, taskId: task.id, controller: new AbortController(), delivering: false })
  }

  private dropNews(key: string) {
    this.outbox.get(key)?.controller.abort()
    this.outbox.delete(key)
  }

  private schedule() {
    if (this.disposed || this.round || this.timer !== undefined)
      return
    if (!this.tasks.some(isRunning) && !this.outbox.size)
      return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.round = this.runRound().finally(() => {
        this.round = undefined
        this.schedule()
      })
    }, this.limits.pollIntervalMs)
  }

  private async runRound() {
    await Promise.all(this.tasks.filter(isRunning).map(task => this.read(task)))
    for (const key of this.outbox.keys())
      void this.deliver(key)
  }

  private async read(task: StoredTask) {
    let run: HermesRun
    try {
      run = await this.options.client().read(task.runId)
      this.unreachableSince.delete(task.id)
    }
    catch (error) {
      if (error instanceof HermesRefusal && error.status === 404)
        this.end(task, 'lost', 'hermes no longer knows this task.')
      else
        this.waitForHermes(task, error)
      return
    }
    // The app can close while the request runs. The next start reads the run again.
    if (this.disposed)
      return

    task.hermesSessionId = run.session_id ?? task.hermesSessionId
    switch (run.status) {
      case 'completed':
        return this.end(task, 'finished', run.output || 'hermes ended the task without a report.')
      case 'failed':
        return this.end(task, 'failed', run.error || run.output || 'hermes gave no reason.')
      case 'interrupted':
        return this.end(task, 'failed', run.error || 'hermes closed before the task ended.')
      case 'cancelled':
        return this.end(task, 'stopped', run.output || 'The task was stopped.')
      // hermes lost the process that worked on the run, so nobody knows how far the work came.
      case 'unknown':
        return this.end(task, 'lost', 'hermes restarted during this task, so its outcome is unknown.')
      default:
        return this.follow(task, run)
    }
  }

  private waitForHermes(task: StoredTask, error: unknown) {
    const since = this.unreachableSince.get(task.id) ?? Date.now()
    if (!this.unreachableSince.has(task.id)) {
      this.unreachableSince.set(task.id, since)
      this.options.log(`Could not read the hermes task ${task.id}`, error)
    }
    if (Date.now() - since >= this.limits.unreachableLimitMs)
      this.end(task, 'lost', `AIRI could not reach hermes for a long time. ${errorMessageFrom(error) ?? ''}`.trim())
  }

  private follow(task: StoredTask, run: HermesRun) {
    const prompts = run.pending_controls.filter(prompt => prompt !== undefined)
    const approvals = prompts.filter(prompt => prompt.kind === 'approval')
    const question = prompts.find(prompt => prompt.kind === 'clarify')

    // An action that hermes no longer waits for was decided in hermes, or ran out of time.
    for (const [promptId, open] of this.approvals) {
      if (open.taskId === task.id && !approvals.some(prompt => prompt.prompt_id === promptId))
        this.closeApproval(promptId)
    }
    for (const prompt of approvals) {
      if (!this.approvals.has(prompt.prompt_id))
        this.openApproval(task, prompt)
    }

    const known = this.questions.get(task.id)
    if (known && known.prompt_id !== question?.prompt_id) {
      this.questions.delete(task.id)
      this.dropNews(known.prompt_id)
    }
    if (question && question.prompt_id !== known?.prompt_id) {
      this.questions.set(task.id, question)
      this.tell(task, 'question', question.prompt_id)
    }

    const status = approvals.length ? 'approval' : question ? 'question' : 'running'
    const changed = task.status !== status
    task.status = status
    task.step = run.tool ?? undefined
    if (changed)
      this.save()
  }

  private openApproval(task: StoredTask, prompt: ApprovalPrompt) {
    const controller = new AbortController()
    this.approvals.set(prompt.prompt_id, { taskId: task.id, controller })
    this.tell(task, 'approval', prompt.prompt_id)
    void this.options.askOwner(task, prompt, controller.signal).then(async (approved) => {
      this.dropNews(prompt.prompt_id)
      // The card closed without a decision of the owner, so there is nothing to tell hermes.
      if (controller.signal.aborted)
        return
      await this.options.client().decide(task.runId, prompt, approved)
    }).catch((error) => {
      this.options.log(`Could not send the decision for the hermes task ${task.id}`, error)
      // hermes still waits when the decision did not arrive. Forgetting the prompt shows the card again.
      if (!(error instanceof HermesRefusal) || error.status >= 500)
        this.approvals.delete(prompt.prompt_id)
    })
  }

  private closeApproval(promptId: string) {
    this.approvals.get(promptId)?.controller.abort()
    this.approvals.delete(promptId)
    this.dropNews(promptId)
  }

  private end(task: StoredTask, status: 'finished' | 'failed' | 'stopped' | 'lost', output: string) {
    for (const [promptId, open] of this.approvals) {
      if (open.taskId === task.id)
        this.closeApproval(promptId)
    }
    const question = this.questions.get(task.id)
    if (question)
      this.dropNews(question.prompt_id)
    this.questions.delete(task.id)
    this.unreachableSince.delete(task.id)

    task.status = status
    task.endedAt = Date.now()
    task.step = undefined
    task.output = output.trim().slice(0, this.limits.maxOutputLength)
    // The owner stopped it here and heard so in the reply. A task that ended before the stop still has news.
    if (this.stopping.delete(task.id) && status === 'stopped')
      task.settled = true
    else
      this.tell(task, 'ended', `${task.id}:ended`)
    this.save()
  }

  private async deliver(key: string) {
    const news = this.outbox.get(key)
    const task = news && this.tasks.find(task => task.id === news.taskId)
    if (!news || !task || news.delivering || this.disposed)
      return
    news.delivering = true
    try {
      await this.options.notify({ kind: news.kind, messageId: `hermes:${key}`, task: this.viewOf(task) }, news.controller.signal)
    }
    catch (error) {
      // The next round tries again. News that left the outbox needs no other try.
      news.delivering = false
      if (!news.controller.signal.aborted)
        this.options.log(`Could not tell the chat about the hermes task ${task.id}`, error)
      return
    }
    this.outbox.delete(key)
    if (news.kind === 'ended') {
      task.settled = true
      this.save()
    }
  }
}

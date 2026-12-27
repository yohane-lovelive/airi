import { errorMessageFrom } from '@moeru/std'

import * as v from 'valibot'

/** The address that the API of hermes uses by default. */
export const defaultBaseUrl = 'http://127.0.0.1:8642'

/** hermes answers each request at once, because a task runs apart from the request that starts it. */
const requestTimeoutMs = 15_000

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Tells hermes who asks. hermes adds it to its own prompt for the task, and does not store it. */
const taskInstructions = [
  'This task comes from AIRI, a voice companion on this PC. AIRI gives it to you for the owner of the PC.',
  'Work on your own until the task is done. Ask a question only when you cannot go on without the answer.',
  'At the end, report in the language of the task what you did, what you found, and the full path of each file that you made or changed.',
  'Keep the report short, because AIRI reads it to the owner. If a part failed or was not allowed, say so.',
].join('\n')

const approvalPromptSchema = v.object({
  kind: v.literal('approval'),
  prompt_id: v.string(),
  execution_generation: v.number(),
  command: v.optional(v.string(), ''),
  description: v.optional(v.string(), ''),
})
const questionPromptSchema = v.object({
  kind: v.literal('clarify'),
  prompt_id: v.string(),
  execution_generation: v.number(),
  question: v.string(),
  choices: v.optional(v.array(v.string()), []),
})

/** An action of a run that waits for the owner. */
export type ApprovalPrompt = v.InferOutput<typeof approvalPromptSchema>
/** A question of a run to the owner. */
export type QuestionPrompt = v.InferOutput<typeof questionPromptSchema>

const runSchema = v.object({
  /** See `TERMINAL_STATUSES` in `api_server_runs.py` of hermes for the statuses that end a run. */
  status: v.string(),
  /** The conversation of the run in hermes. */
  session_id: v.nullish(v.string()),
  tool: v.nullish(v.string()),
  output: v.nullish(v.string()),
  error: v.nullish(v.string()),
  // hermes can add kinds of prompts. An unknown kind must not make the state of the whole run unreadable.
  pending_controls: v.optional(v.array(v.union([approvalPromptSchema, questionPromptSchema, v.pipe(v.unknown(), v.transform(() => undefined))])), []),
})

export type HermesRun = v.InferOutput<typeof runSchema>

const errorBodySchema = v.object({ error: v.object({ message: v.optional(v.string()), code: v.nullish(v.string()) }) })

/** hermes answered, and refused the request. */
export class HermesRefusal extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message)
    this.name = 'HermesRefusal'
  }
}

/**
 * Normalizes an address that the owner typed, and accepts only an address of this PC.
 *
 * hermes runs commands for everyone who has the key, so the key must not go to another host.
 *
 * @example
 * normalizeBaseUrl(' http://127.0.0.1:8642/ ')
 * // => 'http://127.0.0.1:8642'
 */
export function normalizeBaseUrl(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value.trim())
  }
  catch {
    throw new Error(`"${value}" is not a valid URL.`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new Error('The hermes address must start with http:// or https://.')
  if (!loopbackHosts.has(parsed.hostname))
    throw new Error('hermes must run on this PC: use 127.0.0.1, localhost, or [::1].')
  if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password)
    throw new Error(`Enter only the address and the port, for example ${defaultBaseUrl}.`)

  return parsed.origin
}

/**
 * The part of the hermes API that AIRI uses: runs, which are tasks with a state that a client can read.
 *
 * Source: `apps/docs/content/en/user-guide/features/api-server.md` in the hermes-agent repository.
 */
export class HermesClient {
  constructor(private readonly baseUrl: string, private readonly key: string) {}

  /** Throws when hermes does not answer, refuses the key, or has no runs. */
  async check(): Promise<void> {
    const body = await this.request('GET', '/v1/capabilities')
    const parsed = v.safeParse(v.object({ features: v.object({ run_submission: v.literal(true) }) }), body)
    if (!parsed.success)
      throw new Error('This hermes does not take tasks through its API. Update hermes.')
  }

  /**
   * Starts a run and returns its id.
   *
   * @param idempotencyKey - With a key, hermes keeps the state of the run on the disk, so it survives a restart of hermes.
   * @param sessionId - The conversation of an earlier run, so hermes knows what it did there.
   */
  async start(input: string, idempotencyKey: string, sessionId?: string): Promise<string> {
    const body = await this.request('POST', '/v1/runs', {
      input,
      instructions: taskInstructions,
      ...(sessionId ? { session_id: sessionId } : {}),
    }, { 'Idempotency-Key': idempotencyKey })
    return v.parse(v.object({ run_id: v.string() }), body).run_id
  }

  async read(runId: string): Promise<HermesRun> {
    return v.parse(runSchema, await this.request('GET', `/v1/runs/${encodeURIComponent(runId)}`))
  }

  async stop(runId: string): Promise<void> {
    await this.request('POST', `/v1/runs/${encodeURIComponent(runId)}/stop`, {})
  }

  /** Allows one action once, or refuses it. AIRI never gives a lasting permission. */
  async decide(runId: string, prompt: ApprovalPrompt, approved: boolean): Promise<void> {
    await this.request('POST', `/v1/runs/${encodeURIComponent(runId)}/approval`, {
      request_id: prompt.prompt_id,
      execution_generation: prompt.execution_generation,
      choice: approved ? 'once' : 'deny',
    })
  }

  async answer(runId: string, prompt: QuestionPrompt, answer: string): Promise<void> {
    await this.request('POST', `/v1/runs/${encodeURIComponent(runId)}/clarify`, {
      request_id: prompt.prompt_id,
      execution_generation: prompt.execution_generation,
      answer,
    })
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.key}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // A redirect can lead to another host, and the request carries the key and the task.
        redirect: 'error',
        signal: AbortSignal.timeout(requestTimeoutMs),
      })
    }
    catch (error) {
      // Node reports every connection failure as `fetch failed`. The reason is in `cause`.
      const cause = error instanceof Error ? errorMessageFrom(error.cause) : undefined
      throw new Error(`Could not reach hermes at ${this.baseUrl}: ${cause || (errorMessageFrom(error) ?? 'unknown network error')}`, { cause: error })
    }

    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    }
    catch {
      parsed = undefined
    }
    if (!response.ok)
      throw refusalOf(response.status, parsed)
    if (parsed === undefined)
      throw new Error(`The program at ${this.baseUrl} did not answer like hermes.`)
    return parsed
  }
}

function refusalOf(status: number, body: unknown): HermesRefusal {
  const parsed = v.safeParse(errorBodySchema, body)
  const code = parsed.success ? parsed.output.error.code ?? undefined : undefined
  if (status === 401)
    return new HermesRefusal(status, code, 'hermes refused the key. Enter the API_SERVER_KEY of hermes again.')
  const message = parsed.success ? parsed.output.error.message : undefined
  return new HermesRefusal(status, code, `hermes answered ${status}${message ? `: ${message.slice(0, 300)}` : ''}`)
}

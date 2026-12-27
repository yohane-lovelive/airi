import { defineInvokeEventa } from '@moeru/eventa'

import * as v from 'valibot'

/** The settings that a window can read back. The key of the API never leaves the main process. */
export interface HermesAgentPublicConfig {
  /** The address of the hermes API on this PC, without a trailing slash. */
  baseUrl: string
  hasKey: boolean
  /** The stored key with its start removed, for the settings placeholder. */
  keyPreview: string
}

/** The settings that a window writes. An absent field keeps the stored value, and an empty key clears the key. */
export interface HermesAgentConfigUpdate {
  baseUrl?: string
  key?: string
}

/**
 * The state of one task.
 * - `running`: hermes works on it, or the task waits in the queue of hermes.
 * - `approval`: hermes waits for the owner to allow one action. The chat shows the card.
 * - `question`: hermes waits for an answer of the owner.
 * - `finished`: `output` holds the report.
 * - `failed`: `output` holds the reason.
 * - `stopped`: the owner stopped it.
 * - `lost`: AIRI cannot learn the outcome. The work can be done, or partly done.
 */
export const hermesTaskStatusSchema = v.picklist(['running', 'approval', 'question', 'finished', 'failed', 'stopped', 'lost'])
export type HermesTaskStatus = v.InferOutput<typeof hermesTaskStatusSchema>

/** One task that the owner gave to hermes through the chat. */
export interface HermesTask {
  id: string
  /** The chat session that asked for the task and gets its result. */
  sessionId: string
  request: string
  status: HermesTaskStatus
  startedAt: number
  endedAt?: number
  /** The tool that hermes uses now. */
  step?: string
  question?: { text: string, choices: string[] }
  output?: string
}

export interface HermesTaskStart {
  /** The work, in words that hermes understands without the chat. */
  request: string
  /** The id of an earlier task whose conversation in hermes goes on. */
  continues?: string
  sessionId: string
  turnId: string
  toolCallId?: string
}

/**
 * Something about a task that the owner has to hear.
 * - `ended`: the task has a result, or no longer runs.
 * - `approval`: a card waits in the chat.
 * - `question`: hermes asks something.
 */
export interface HermesTaskNotice {
  kind: 'ended' | 'approval' | 'question'
  /** The id of the chat message. A repeated delivery stores one message. */
  messageId: string
  task: HermesTask
}

export const hermesAgentGetConfig = defineInvokeEventa<HermesAgentPublicConfig>('eventa:invoke:hermes-agent:get-config')
export const hermesAgentSetConfig = defineInvokeEventa<HermesAgentPublicConfig, HermesAgentConfigUpdate>('eventa:invoke:hermes-agent:set-config')
/** Asks hermes whether it answers and takes tasks. It throws with the reason when it does not. */
export const hermesAgentCheck = defineInvokeEventa<true>('eventa:invoke:hermes-agent:check')
/** Starts a task. Only the window that runs the chat can start one. */
export const hermesTaskStart = defineInvokeEventa<HermesTask, HermesTaskStart>('eventa:invoke:hermes-agent:task-start')
/** The tasks that run now and the latest tasks that ended, newest first. */
export const hermesTaskList = defineInvokeEventa<HermesTask[]>('eventa:invoke:hermes-agent:task-list')
export const hermesTaskStop = defineInvokeEventa<HermesTask, { id: string }>('eventa:invoke:hermes-agent:task-stop')
/** Answers the question of a task. */
export const hermesTaskAnswer = defineInvokeEventa<HermesTask, { id: string, answer: string }>('eventa:invoke:hermes-agent:task-answer')
/** Main tells the window that runs the chat about a task. `missing` means that the conversation is gone. */
export const hermesTaskNotify = defineInvokeEventa<{ status: 'stored' | 'missing' }, HermesTaskNotice>('eventa:invoke:hermes-agent:task-notify')

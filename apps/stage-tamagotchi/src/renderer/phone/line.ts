import type { MaybeRefOrGetter } from 'vue'

import type { PhoneChatLine, PhonePresence, PhoneScreen } from '../../shared/phone/live'

import { defineInvoke } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/websocket/native'
import { useDocumentVisibility, useEventListener, useIntervalFn, useThrottleFn } from '@vueuse/core'
import { secondsToMilliseconds } from 'date-fns'
import { computed, onScopeDispose, readonly, ref, shallowRef, toValue, watch } from 'vue'

import { PHONE_LINE_CLOSED, PHONE_LINE_PATH, phoneChatChanged, phoneDraftChanged, phonePresence, phoneScreenChanged } from '../../shared/phone/live'
import { fetchCharacter, UnregisteredPhoneError } from './api'

export type LineContext = ReturnType<typeof createContext>['context']

/** The waits before each new try. The last one repeats. */
const retryDelaysMs = [500, 1_000, 2_000, 5_000]
const heartbeatMs = secondsToMilliseconds(10)
/** The socket of a phone that changed its network stays open without an end. A heartbeat without an answer closes it. */
const answerTimeoutMs = secondsToMilliseconds(8)
const typingGapMs = 2_000

/**
 * The live line to AIRI, while the scope of the caller lives.
 *
 * It connects again after a loss, except when another page took the line or the owner removed this phone. While the page
 * is hidden it waits, because nobody looks.
 */
export function usePhoneLine(options: {
  /** What this page can do now. Each change goes to AIRI at once. */
  presence: MaybeRefOrGetter<Pick<PhonePresence, 'sound' | 'scene'>>
  /** Runs for each new connection, before the first event of AIRI arrives. */
  onConnect: (line: LineContext) => void
  onDisconnect: () => void
}) {
  /**
   * - `idle`: `connect` did not run yet.
   * - `taken`: another page has the line.
   * - `removed`: this phone is not registered now.
   */
  const status = ref<'idle' | 'connecting' | 'open' | 'taken' | 'removed'>('idle')
  const screen = shallowRef<PhoneScreen>()
  const lines = shallowRef<PhoneChatLine[]>([])
  const draft = shallowRef<PhoneChatLine>()
  const visibility = useDocumentVisibility()

  let socket: WebSocket | undefined
  let context: LineContext | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let tries = 0
  let touchedAt = Date.now()
  useEventListener(window, ['pointerdown', 'keydown'], () => {
    touchedAt = Date.now()
  }, { passive: true })

  async function report(typing = false) {
    const line = context
    if (!line)
      return
    try {
      await defineInvoke(line, phonePresence)({ ...toValue(options.presence), visible: visibility.value === 'visible', idleMs: Date.now() - touchedAt, typing }, { signal: AbortSignal.timeout(answerTimeoutMs) })
    }
    catch {
      if (line === context)
        socket?.close()
    }
  }

  function connect() {
    clearTimeout(retry)
    if (socket)
      return
    status.value = 'connecting'
    const current = socket = new WebSocket(new URL(PHONE_LINE_PATH, location.href.replace(/^http/, 'ws')))
    const { context: line } = createContext(current)
    let opened = false

    line.on(phoneScreenChanged, ({ body }) => {
      screen.value = body
    })
    line.on(phoneChatChanged, ({ body }) => {
      lines.value = body?.lines ?? []
    })
    line.on(phoneDraftChanged, ({ body }) => {
      draft.value = body?.line
    })
    options.onConnect(line)

    current.addEventListener('open', () => {
      opened = true
      tries = 0
      context = line
      status.value = 'open'
      void report()
    })
    current.addEventListener('close', ({ code }) => {
      if (socket !== current)
        return
      socket = undefined
      context = undefined
      options.onDisconnect()
      if (code === PHONE_LINE_CLOSED.taken)
        status.value = 'taken'
      else if (code === PHONE_LINE_CLOSED.removed)
        status.value = 'removed'
      else
        void waitAndRetry(opened)
    })
  }

  async function waitAndRetry(opened: boolean) {
    status.value = 'connecting'
    // A browser does not tell why a socket did not open. The usual request tells whether the phone is still registered.
    if (!opened && await fetchCharacter().then(() => false, error => error instanceof UnregisteredPhoneError)) {
      status.value = 'removed'
      return
    }
    if (visibility.value === 'visible')
      retry = setTimeout(connect, retryDelaysMs[Math.min(tries++, retryDelaysMs.length - 1)])
  }

  watch(visibility, (visible) => {
    if (visible === 'visible' && status.value === 'connecting' && !socket)
      connect()
    else
      void report()
  })
  watch(() => toValue(options.presence), () => void report(), { deep: true })
  useIntervalFn(() => void report(), heartbeatMs)

  onScopeDispose(() => {
    clearTimeout(retry)
    const last = socket
    socket = undefined
    context = undefined
    last?.close()
  })

  /** Asks AIRI for something. It throws while no line is open. */
  function ask<Response, Request>(event: Parameters<typeof defineInvoke<Response, Request>>[1], request: Request): Promise<Response> {
    if (!context)
      return Promise.reject(new Error('The phone is not connected to AIRI.'))
    return defineInvoke(context, event)(request as never) as Promise<Response>
  }

  return {
    status: readonly(status),
    screen,
    /** The conversation, with the reply that she writes now at its end. */
    lines: computed(() => draft.value ? [...lines.value.filter(line => line.id !== draft.value?.id), draft.value] : lines.value),
    connect,
    ask,
    /** Tells AIRI that the owner writes, so she waits. */
    typing: useThrottleFn(() => report(true), typingGapMs),
  }
}

export type PhoneLineClient = ReturnType<typeof usePhoneLine>

import type { IdleLifeAction, IdleLifePace, IdleLifeSituation, IdleLifeState } from '@proj-airi/core-agent'
import type { MaybeRefOrGetter } from 'vue'

import type { OwnerPresence, OwnerPresenceSource } from '../libs/initiative/presence'

import { createIdleLifeState, IDLE_LIFE_LIMITS, startedIdleAction, stepIdleLife } from '@proj-airi/core-agent'
import { onScopeDispose, toValue, watch } from 'vue'

import { markAway, observePresence } from '../libs/initiative/presence'
import { Ticker } from '../workers/ticker'

/** The policy steps once each second. A return of the owner then gets an answer while the owner sits down. */
const STEP_INTERVAL_MS = 1_000

/**
 * Lets the character live on the stage while nobody talks. The policy of `stepIdleLife` chooses, and the caller plays.
 *
 * Owned state: the state of the policy, the presence of the owner, and the ticker. While `active` is false, all reset and
 * the action that plays stops.
 *
 * Call it in the window that shows the character.
 */
export function useIdleLife(params: {
  active: MaybeRefOrGetter<boolean>
  /** She speaks, thinks, or listens, or a commentary runs. */
  isBusy: () => boolean
  pace: MaybeRefOrGetter<IdleLifePace>
  inner: () => Pick<IdleLifeSituation, 'energy' | 'mood' | 'watching'>
  presenceSource: MaybeRefOrGetter<OwnerPresenceSource | undefined>
  /** Calls `listener` when the app in front or the scene on the screen changes. Returns a function that stops it. */
  onScreenChange: (listener: () => void) => () => void
  /** Plays an action. Resolves to its length in seconds, or to undefined when the model cannot play it. */
  play: (action: IdleLifeAction, seconds: number) => Promise<number | undefined>
  stop: () => void
}) {
  let state: IdleLifeState | undefined
  let presence: OwnerPresence = {}
  let workingSince: number | undefined
  let screenChanged = false
  /** When they last watched a video together. The owner gives no input then, and is there. */
  let watchedAt = 0
  /** Counts the runs, so an action that starts late does not reach a later run. */
  let run = 0
  let starting = false
  const ticker = new Ticker(STEP_INTERVAL_MS, () => void step())

  async function readPresence() {
    const source = toValue(params.presenceSource)
    if (!source) {
      workingSince ??= Date.now()
      return
    }
    const idleMs = await source.idleMs()
    const now = Date.now()
    const { watching } = params.inner()
    if (watching)
      watchedAt = now
    presence = observePresence(presence, Math.min(idleMs, now - watchedAt), now).presence
    workingSince = watching || idleMs >= IDLE_LIFE_LIMITS.breakMs ? undefined : workingSince ?? now
  }

  async function step() {
    if (!state || starting)
      return
    const at = new Date()
    const now = at.getTime()
    const { state: next, command } = stepIdleLife(state, {
      now,
      localMinutes: at.getHours() * 60 + at.getMinutes(),
      busy: params.isBusy(),
      ownerAway: presence.awaySince !== undefined,
      workingSince,
      screenChanged,
      ...params.inner(),
    }, Math.random)
    state = next
    screenChanged = false
    // The answer comes before the next step. A reading that fails leaves the owner as present or away as before.
    void readPresence().catch(error => console.warn('[idle-life] The presence of the owner is unknown:', error))

    if (command?.kind === 'stop') {
      params.stop()
    }
    else if (command?.kind === 'play') {
      const ownRun = run
      starting = true
      try {
        const seconds = await params.play(command.action, command.seconds)
        if (ownRun === run && state)
          state = startedIdleAction(state, command.action, seconds === undefined ? undefined : seconds * 1000, Date.now(), toValue(params.pace), Math.random)
      }
      finally {
        starting = false
      }
    }
  }

  function end() {
    if (!state)
      return
    run++
    if (state.current)
      params.stop()
    state = undefined
    presence = {}
    workingSince = undefined
    ticker.stop()
  }

  watch(() => toValue(params.active), (active) => {
    if (!active) {
      end()
      return
    }
    state = createIdleLifeState(Date.now())
    ticker.start()
  }, { immediate: true })

  // Speech and thought take the body at once, not at the next step.
  watch(() => params.isBusy(), (busy) => {
    if (busy)
      void step()
  })

  watch(() => toValue(params.presenceSource), (source, _, onCleanup) => {
    const stop = source?.onAway?.(() => presence = markAway(presence, Date.now()))
    if (stop)
      onCleanup(stop)
  }, { immediate: true })

  const stopScreen = params.onScreenChange(() => screenChanged = true)

  onScopeDispose(() => {
    stopScreen()
    end()
  })
}

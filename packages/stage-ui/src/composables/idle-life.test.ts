import type { IdleLifeAction } from '@proj-airi/core-agent'

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useIdleLife } from './idle-life'

const MINUTE = 60_000

describe('useIdleLife', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 14) })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(playSeconds: number | undefined = 5) {
    const active = ref(true)
    const busy = ref(false)
    const watching = ref(false)
    let lastInputAt = Date.now()
    let lock = () => {}
    let screenChanges = () => {}
    const played: IdleLifeAction[] = []
    let stops = 0
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    scope.run(() => useIdleLife({
      active,
      isBusy: () => busy.value,
      pace: 'normal',
      inner: () => ({ energy: 1, mood: 0, watching: watching.value }),
      presenceSource: {
        idleMs: async () => Date.now() - lastInputAt,
        onAway: (listener) => {
          lock = listener
          return () => {}
        },
      },
      onScreenChange: (listener) => {
        screenChanges = listener
        return () => {}
      },
      play: async (action, seconds) => {
        played.push(action)
        return playSeconds === undefined ? undefined : Math.max(playSeconds, seconds)
      },
      stop: () => stops++,
    }))
    return {
      active,
      busy,
      watching,
      played,
      stops: () => stops,
      lock: () => lock(),
      changeScreen: () => screenChanges(),
      input: () => lastInputAt = Date.now(),
      /** Lets time pass while the owner uses the device. */
      work: async (ms: number) => {
        for (let passed = 0; passed < ms; passed += 1000) {
          lastInputAt = Date.now()
          await vi.advanceTimersByTimeAsync(1000)
        }
      },
    }
  }

  it('does something by itself while the owner works', async () => {
    const life = setup()

    await life.work(5 * MINUTE)

    expect(life.played.length).toBeGreaterThanOrEqual(3)
  })

  it('sleeps at a screen lock, and wakes and waves when the owner comes back', async () => {
    const life = setup()
    await life.work(5_000)

    life.lock()
    await vi.advanceTimersByTimeAsync(3 * MINUTE)
    expect(life.played.slice(-2)).toEqual(['yawn', 'doze'])

    life.input()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(life.played.slice(-2)).toEqual(['wake', 'wave'])
  })

  it('stops at once when she starts to think', async () => {
    const life = setup(30)
    // The first action starts after 20 seconds.
    await life.work(25_000)
    expect(life.played.length).toBeGreaterThan(0)

    life.busy.value = true
    await nextTick()

    expect(life.stops()).toBe(1)
  })

  it('stays awake during a video together, and does not worry about the owner', async () => {
    const life = setup()
    life.watching.value = true
    await life.work(5_000)

    await vi.advanceTimersByTimeAsync(90 * MINUTE)
    life.watching.value = false
    life.input()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(life.played.length).toBeGreaterThan(20)
    expect(life.played.filter(action => ['doze', 'wake', 'wave', 'peek'].includes(action))).toEqual([])
  })

  it('looks at a change of the screen', async () => {
    const life = setup()
    await life.work(2_000)

    life.changeScreen()
    await life.work(2_000)

    expect(life.played).toEqual(['glance'])
  })

  it('stops its action and plays nothing while it is off', async () => {
    const life = setup(30)
    // The first action starts after 20 seconds.
    await life.work(25_000)
    const before = life.played.length

    life.active.value = false
    await life.work(5 * MINUTE)

    expect(life.stops()).toBe(1)
    expect(life.played).toHaveLength(before)
  })
})

import { mean, sum } from 'es-toolkit'

export interface Smoothness {
  framesPerSecond: number
  /** The frame rate of the slowest hundredth of the frames. A low value shows as a stutter. */
  slowest: number
}

/** Turns the time between frames, in milliseconds, into numbers for people. */
export function summarizeFrames(durations: readonly number[]): Smoothness {
  const slow = durations.toSorted((a, b) => b - a).slice(0, Math.max(1, Math.round(durations.length / 100)))
  return {
    framesPerSecond: Math.round(1000 * durations.length / sum(durations)),
    slowest: Math.round(1000 / mean(slow)),
  }
}

/**
 * Measures the time between the frames of this page for `milliseconds`.
 *
 * The browser draws nothing while the page is hidden. The measurement then has no meaning, so it rejects.
 */
export async function measureFrames(milliseconds: number, signal: AbortSignal): Promise<number[]> {
  const { promise, reject, resolve } = Promise.withResolvers<number[]>()
  const durations: number[] = []
  const start = performance.now()
  let previous = start
  let frame = requestAnimationFrame(function next(now) {
    durations.push(now - previous)
    previous = now
    if (now - start >= milliseconds)
      resolve(durations)
    else
      frame = requestAnimationFrame(next)
  })
  const stop = () => reject(signal.reason ?? new DOMException('The page is hidden.', 'AbortError'))
  document.addEventListener('visibilitychange', stop)
  signal.addEventListener('abort', stop)
  try {
    return await promise
  }
  finally {
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', stop)
    signal.removeEventListener('abort', stop)
  }
}

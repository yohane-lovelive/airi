import type { BrowserWindow } from 'electron'

import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { Companion } from './companion'
import { followCompanion } from './companion-stage'

function createCompanion() {
  const window = Object.assign(new EventEmitter(), {
    show: () => window.emit('show'),
    showInactive: () => window.emit('show'),
    hide: () => window.emit('hide'),
  })
  return new Companion(window as unknown as BrowserWindow, { shown: true })
}

/** A player that takes a moment to start and to exit. */
class FakeStage {
  readonly states: string[] = []
  private readonly listeners = new Set<(status: { state: string }) => void>()
  failure: Error | undefined

  constructor(private state: string) {}

  getStatus = () => ({ state: this.state })
  startAgain = () => this.pass('starting', 'running')
  stop = () => this.pass('stopping', 'stopped')
  subscribe = (listener: (status: { state: string }) => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async pass(...states: string[]) {
    if (this.failure)
      throw this.failure
    for (const state of states) {
      this.state = state
      this.states.push(state)
      this.listeners.forEach(listener => listener({ state }))
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
}

function setup(state: string) {
  const companion = createCompanion()
  const stage = new FakeStage(state)
  const onError = vi.fn()
  followCompanion(companion, stage, onError)
  return { companion, onError, stage }
}

/** Longer than a stop and a start of the fake player. */
const settle = () => new Promise(resolve => setTimeout(resolve, 60))

describe('followCompanion', () => {
  it('closes the stage with the character, and opens it again with her', async () => {
    const { companion, stage } = setup('running')

    companion.putAway()
    await settle()
    expect(stage.states).toEqual(['stopping', 'stopped'])
    expect(companion.shown).toBe(false)

    companion.show()
    await settle()
    expect(stage.states).toEqual(['stopping', 'stopped', 'starting', 'running'])
  })

  it('ends with the newest wish of an owner who changes faster than the player', async () => {
    const { companion, stage } = setup('running')

    companion.putAway()
    companion.show()
    companion.putAway()
    await settle()

    expect(stage.getStatus().state).toBe('stopped')
    expect(companion.shown).toBe(false)
  })

  it('leaves a stage that the owner did not use closed', async () => {
    const { companion, stage } = setup('stopped')

    companion.putAway()
    companion.show()
    await settle()

    expect(stage.states).toEqual([])
  })

  it('calls her back when the owner starts a stage while she is away', async () => {
    const { companion, stage } = setup('stopped')
    companion.putAway()
    await settle()

    await stage.startAgain()

    expect(companion.shown).toBe(true)
    expect(stage.getStatus().state).toBe('running')
  })

  it('reports a stage that does not start', async () => {
    const { companion, onError, stage } = setup('running')
    companion.putAway()
    await settle()

    stage.failure = new Error('The display does not answer')
    companion.show()

    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(stage.failure))
  })
})

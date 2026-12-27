import type { IdleLifeAction } from '@proj-airi/core-agent'

import { describe, expect, it } from 'vitest'

import { idleLifeMotion } from './idle-life'

const ACTIONS: IdleLifeAction[] = ['stretch', 'yawn', 'look-around', 'tilt-head', 'cross-arms', 'read', 'phone', 'hands-behind', 'hum', 'doze', 'glance', 'peek', 'wake', 'wave']

describe('idleLifeMotion', () => {
  it('has a motion for each action of the policy', () => {
    for (const action of ACTIONS)
      expect(idleLifeMotion(action, 30, () => 0.9)?.gesture.duration, action).toBeGreaterThan(1)
  })

  it('waves with either hand and a happy face', () => {
    expect(idleLifeMotion('wave', 0, () => 0.9)?.gesture.tracks).toHaveProperty('rightUpperArm')
    expect(idleLifeMotion('wave', 0, () => 0.1)?.gesture.tracks).toHaveProperty('leftUpperArm')
    expect(idleLifeMotion('wave', 0, () => 0.1)?.emotion?.name).toBe('happy')
  })
})

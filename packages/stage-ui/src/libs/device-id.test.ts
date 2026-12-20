import { deleteDeviceSetting, getDeviceSettingValue } from '@proj-airi/stage-shared/storage'
import { describe, expect, it } from 'vitest'

import { DEVICE_ID_SETTING, deviceId } from './device-id'

describe('deviceId', () => {
  it('makes a random id once and reads the same one later', () => {
    const first = deviceId()

    expect(first).toMatch(/^[\da-f-]{36}$/)
    expect(deviceId()).toBe(first)
    expect(getDeviceSettingValue(DEVICE_ID_SETTING)).toBe(first)

    deleteDeviceSetting(DEVICE_ID_SETTING)
    expect(deviceId()).not.toBe(first)
  })
})

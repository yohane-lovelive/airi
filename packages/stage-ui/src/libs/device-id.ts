import { defineDeviceSetting, getDeviceSettingValue, setDeviceSettingValue } from '@proj-airi/stage-shared/storage'

/** The setting of the device id. It is a device setting, so no sync sends it. */
export const DEVICE_ID_SETTING = defineDeviceSetting('device-floor', 'device-id')

/**
 * A random id of this app on this device. Every window of the app reads the same one. It says nothing about the device,
 * so the server can tell the devices of an account apart without knowing them.
 *
 * Use when:
 * - The device floor asks the server which device runs autonomous speech.
 */
export function deviceId() {
  const stored = getDeviceSettingValue<string>(DEVICE_ID_SETTING)
  if (stored)
    return stored
  const id = crypto.randomUUID()
  setDeviceSettingValue(DEVICE_ID_SETTING, id)
  return id
}

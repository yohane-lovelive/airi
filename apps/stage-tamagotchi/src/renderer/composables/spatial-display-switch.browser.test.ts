import type { createContext } from '@moeru/eventa'
import type { StageOutput } from '@proj-airi/stage-shared/stage-sidecar'

import type { ElectronStageSidecarStatus } from '../../shared/eventa'

import en from '@proj-airi/i18n/locales/en'

import { defineInvokeHandler } from '@moeru/eventa'
import { deleteDeviceSetting, getDeviceSettingValue, setDeviceSettingValue } from '@proj-airi/stage-shared/storage'
import { useSettings } from '@proj-airi/stage-ui/stores/settings'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { electronGodotStageStop } from '../../shared/eventa'
import { unityStageGetStatus, unityStageStart, unityStageStatusChanged, unityStageStop } from '../../shared/eventa/unity-stage'
import { useSpatialDisplaySwitch } from './spatial-display-switch'
import { UNITY_STAGE_OUTPUT_SETTING } from './unity-stage'

/** The type arguments make the context invocable, so `defineInvokeHandler` accepts it. */
type MemoryContext = ReturnType<typeof createContext<unknown, { raw?: unknown }>>

const mocks = vi.hoisted(() => ({
  context: undefined as MemoryContext | undefined,
}))

// NOTICE:
// The Unity service runs in the Electron main process. An in-memory Eventa context carries the same events and invokes,
// and the handlers below answer for the service. `services/airi/unity-stage/index.test.ts` covers the other side.
// Removal condition: browser tests running inside an Electron renderer.
vi.mock('@proj-airi/electron-vueuse', async () => {
  const { createContext, defineInvoke } = await import('@moeru/eventa')
  const { shallowRef } = await import('vue')
  mocks.context = createContext()
  return {
    useElectronEventaContext: () => shallowRef(mocks.context),
    useElectronEventaInvoke: (event: Parameters<typeof defineInvoke>[1]) => defineInvoke(mocks.context!, event),
  }
})

describe('useSpatialDisplaySwitch', () => {
  /** The starts and the stops that the sidecar service got, in their order. */
  let calls: string[] = []
  let status: ElectronStageSidecarStatus
  const start = vi.fn<(output: StageOutput) => ElectronStageSidecarStatus | Promise<ElectronStageSidecarStatus>>()
  const showError = vi.spyOn(toast, 'error')
  let cleanups: (() => void)[] = []

  function setStatus(next: Partial<ElectronStageSidecarStatus>) {
    status = { pid: null, state: 'stopped', updatedAt: Date.now(), ...next }
    mocks.context!.emit(unityStageStatusChanged, status)
    return status
  }

  function run(requestedOutput: StageOutput, output = requestedOutput) {
    return setStatus({ state: 'running', output: { output, requestedOutput } })
  }

  /** Mounts the switch, and waits until it knows the status of the sidecar. */
  async function mountSwitch() {
    const pinia = createPinia()
    let exposed!: ReturnType<typeof useSpatialDisplaySwitch>
    const screen = await render(defineComponent({
      setup() {
        exposed = useSpatialDisplaySwitch()
        return () => null
      },
    }), { global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en } })] } })
    onTestFinished(() => {
      screen.unmount()
      disposePinia(pinia)
    })

    const settings = useSettings(pinia)
    if (status.state === 'running')
      await vi.waitFor(() => expect(settings.stageModelRenderer).toBe('unity'))
    return { ...exposed, settings }
  }

  beforeEach(() => {
    calls = []
    deleteDeviceSetting(UNITY_STAGE_OUTPUT_SETTING)
    showError.mockClear()
    start.mockReset().mockImplementation(output => run(output))
    const context = mocks.context!
    cleanups = [
      defineInvokeHandler(context, unityStageGetStatus, () => status),
      defineInvokeHandler(context, unityStageStart, ({ output }) => {
        calls.push(`start ${output}`)
        return start(output)
      }),
      defineInvokeHandler(context, unityStageStop, () => {
        calls.push('stop')
        return setStatus({ state: 'stopped' })
      }),
      defineInvokeHandler(context, electronGodotStageStop, () => {
        calls.push('stop godot')
        return { pid: null, state: 'stopped' as const, updatedAt: 0 }
      }),
    ]
    setStatus({ state: 'stopped' })
  })

  afterEach(() => {
    for (const stop of cleanups)
      stop()
  })

  it('shows the character on the display, and the second press brings her back to the stage of AIRI', async () => {
    const { onDisplay, press, settings } = await mountSwitch()
    expect(onDisplay.value).toBe(false)

    await press()

    expect(onDisplay.value).toBe(true)
    expect(calls).toEqual(['start spatial-reality-display'])
    expect(settings.stageModelRenderer).toBe('unity')

    await press()

    expect(onDisplay.value).toBe(false)
    expect(calls).toEqual(['start spatial-reality-display', 'stop'])
    expect(settings.stageModelRenderer).not.toBe('unity')
    // The choice in Settings is the choice of the owner, so it comes back too.
    expect(getDeviceSettingValue(UNITY_STAGE_OUTPUT_SETTING)).toBe('window')
  })

  it('brings the character back to the window of the Unity stage when she was there', async () => {
    run('window')
    const { onDisplay, press } = await mountSwitch()

    await press()
    expect(onDisplay.value).toBe(true)
    await press()

    expect(onDisplay.value).toBe(false)
    expect(calls).toEqual(['stop', 'start spatial-reality-display', 'stop', 'start window'])
  })

  it('is on when Settings started the display, and one press ends it', async () => {
    setDeviceSettingValue(UNITY_STAGE_OUTPUT_SETTING, 'spatial-reality-display')
    run('spatial-reality-display')
    const { onDisplay, press } = await mountSwitch()
    expect(onDisplay.value).toBe(true)

    await press()

    expect(onDisplay.value).toBe(false)
    expect(calls).toEqual(['stop'])
    expect(getDeviceSettingValue(UNITY_STAGE_OUTPUT_SETTING)).toBe('spatial-reality-display')
  })

  it('brings the character back and tells why when the display does not answer', async () => {
    start.mockImplementation(output => run(output, 'window'))
    const { onDisplay, press } = await mountSwitch()

    await press()

    expect(onDisplay.value).toBe(false)
    expect(calls).toEqual(['start spatial-reality-display', 'stop'])
    expect(showError).toHaveBeenCalledTimes(1)
    expect(showError.mock.calls[0]?.[1]?.description).toContain('Check its cables and its power')
    expect(getDeviceSettingValue(UNITY_STAGE_OUTPUT_SETTING)).toBe('window')
  })

  it('tells why the Unity stage did not start, and starts nothing else', async () => {
    start.mockImplementation(() => {
      throw new Error('AIRI_UNITY_STAGE_EXECUTABLE points to a missing file')
    })
    const { onDisplay, press } = await mountSwitch()

    await press()

    expect(onDisplay.value).toBe(false)
    expect(calls).toEqual(['start spatial-reality-display'])
    expect(showError).toHaveBeenCalledTimes(1)
    expect(showError.mock.calls[0]?.[1]?.description).toContain('missing file')
    expect(getDeviceSettingValue(UNITY_STAGE_OUTPUT_SETTING)).toBe('window')
  })

  it('tells about a later failure on the display, because Settings can be closed', async () => {
    const { press } = await mountSwitch()
    await press()

    setStatus({ ...status, lastError: 'The Unity Stage can show only VRM and PMX models.' })

    await vi.waitFor(() => expect(showError).toHaveBeenCalledTimes(1))
    expect(showError.mock.calls[0]?.[1]?.description).toContain('only VRM and PMX')
  })

  it('stops the Godot stage first', async () => {
    const { press, settings } = await mountSwitch()
    settings.setStageModelRenderer('godot')

    await press()

    expect(calls).toEqual(['stop godot', 'start spatial-reality-display'])
  })

  it('takes no second press while the display starts', async () => {
    const ready = Promise.withResolvers<void>()
    start.mockImplementation(async (output) => {
      await ready.promise
      return run(output)
    })
    const { onDisplay, press, switching } = await mountSwitch()

    const first = press()
    expect(switching.value).toBe(true)
    await press()
    ready.resolve()
    await first

    expect(switching.value).toBe(false)
    expect(onDisplay.value).toBe(true)
    expect(calls).toEqual(['start spatial-reality-display'])
  })
})

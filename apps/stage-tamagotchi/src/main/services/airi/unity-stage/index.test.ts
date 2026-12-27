import type { ChildProcess, SpawnOptions } from 'node:child_process'

import type { UnityStageManager } from '.'

import process from 'node:process'

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import fixtures from '../../../../../../../packages/stage-shared/src/stage-sidecar/protocol-fixtures.json'

import { createUnityStageManager } from '.'

const FAKE_SIDECAR = resolve(import.meta.dirname, '../../../../../scripts/fake-stage-sidecar.mjs')

const WINDOW = { output: 'window' } as const
const SPATIAL_REALITY_DISPLAY = { output: 'spatial-reality-display' } as const

const state = vi.hoisted(() => ({
  isPackaged: false,
  spawned: [] as { executable: string, args: string[] }[],
  userData: '',
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => state.userData,
    get isPackaged() {
      return state.isPackaged
    },
    on: vi.fn(),
    once: vi.fn(),
  },
}))

vi.mock('../../../libs/bootkit/lifecycle', () => ({ onAppBeforeQuit: vi.fn() }))

// The process and the socket stay real. Only the executable changes, because no Unity player exists on a test machine.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: (executable: string, args: string[], options: SpawnOptions): ChildProcess => {
      state.spawned.push({ executable, args })
      return actual.spawn(process.execPath, [FAKE_SIDECAR, ...args], options)
    },
  }
})

describe('createUnityStageManager', () => {
  let managers: UnityStageManager[] = []
  let logPath = ''

  function createManager() {
    const manager = createUnityStageManager()
    managers.push(manager)
    return manager
  }

  function received() {
    if (!existsSync(logPath))
      return []

    return readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as { type: string, payload?: Record<string, unknown> })
  }

  beforeEach(() => {
    state.isPackaged = false
    state.spawned.length = 0
    state.userData = mkdtempSync(join(tmpdir(), 'airi-unity-stage-'))
    logPath = join(state.userData, 'received.jsonl')
    vi.stubEnv('AIRI_UNITY_STAGE_ATTACH', '')
    vi.stubEnv('AIRI_UNITY_STAGE_EXECUTABLE', process.execPath)
    vi.stubEnv('FAKE_SIDECAR_LOG', logPath)
    vi.stubEnv('FAKE_SIDECAR_MODE', 'normal')
  })

  afterEach(async () => {
    await Promise.all(managers.map(manager => manager.stop().catch(() => {})))
    managers = []
    vi.unstubAllEnvs()
    rmSync(state.userData, { recursive: true, force: true })
  })

  describe('launch', () => {
    it('starts the player with the socket URL', async () => {
      const manager = createManager()

      const status = await manager.start(WINDOW)

      expect(status.state).toBe('running')
      expect(state.spawned[0].executable).toBe(process.execPath)
      expect(state.spawned[0].args).toHaveLength(5)
      expect(state.spawned[0].args[0]).toMatch(/^--airi-ws-url=ws:\/\/127\.0\.0\.1:\d+\/ws\?token=/)
      expect(state.spawned[0].args[1]).toBe('--airi-output=window')
    })

    it('writes the log of the player next to the files of the stage', async () => {
      const manager = createManager()

      await manager.start(WINDOW)

      const args = state.spawned[0].args
      expect(args[args.indexOf('-logFile') + 1]).toBe(join(state.userData, 'unity-stage', 'player.log'))
    })

    it('asks the player for the spatial reality display, and keeps the outputs of its answer', async () => {
      const manager = createManager()

      const status = await manager.start(SPATIAL_REALITY_DISPLAY)

      expect(state.spawned[0].args).toContain('--airi-output=spatial-reality-display')
      // The fake sidecar answers as a build without the Sony plugin.
      expect(status.output).toEqual({ output: 'window', requestedOutput: 'spatial-reality-display' })
    })

    it('drops the outputs when the sidecar stops', async () => {
      const manager = createManager()
      await manager.start(SPATIAL_REALITY_DISPLAY)

      const status = await manager.stop()

      expect(status.output).toBeUndefined()
    })

    it('keeps the output of a running sidecar when it starts again', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      const status = await manager.start(SPATIAL_REALITY_DISPLAY)

      expect(state.spawned).toHaveLength(1)
      expect(status.output).toEqual({ output: 'window', requestedOutput: 'window' })
    })

    it('refuses an unknown output and starts nothing', async () => {
      const manager = createManager()

      // @ts-expect-error The renderer can send any value, so main checks it.
      await expect(manager.start({ output: 'hologram' })).rejects.toThrow('Invalid Unity stage start input.')

      expect(state.spawned).toHaveLength(0)
    })

    // ROOT CAUSE:
    //
    // If the player loads a PSO library file, ID3D12PipelineLibrary::Serialize can read freed shaders at exit.
    // Then the exit code is 0xC0000005.
    //
    // We fixed this with a flag that selects the other PSO cache file of Unity.
    // player.integration.test.ts measures the exit code.
    it('starts the player without the pipeline library of Unity', async () => {
      const manager = createManager()

      await manager.start(WINDOW)

      expect(state.spawned[0].args).toContain('-force-d3d12-single-pso-disk-cache')
    })

    it('explains both ways to connect when no variable is set', async () => {
      vi.stubEnv('AIRI_UNITY_STAGE_EXECUTABLE', '')
      const manager = createManager()

      await expect(manager.start(WINDOW)).rejects.toThrow('Unity Stage needs one of two environment variables.')

      expect(manager.getStatus().state).toBe('error')
      expect(state.spawned).toHaveLength(0)
    })

    it('refuses an executable that does not exist', async () => {
      vi.stubEnv('AIRI_UNITY_STAGE_EXECUTABLE', join(state.userData, 'missing.exe'))
      const manager = createManager()

      await expect(manager.start(WINDOW)).rejects.toThrow('AIRI_UNITY_STAGE_EXECUTABLE points to a missing file')
    })

    it('refuses a directory as the executable', async () => {
      vi.stubEnv('AIRI_UNITY_STAGE_EXECUTABLE', state.userData)
      const manager = createManager()

      await expect(manager.start(WINDOW)).rejects.toThrow('AIRI_UNITY_STAGE_EXECUTABLE must point to a file')
    })

    it('refuses to start in a packaged app', async () => {
      state.isPackaged = true
      const manager = createManager()

      await expect(manager.start(WINDOW)).rejects.toThrow('Unity Stage is available only in development at this time.')
    })

    it('attaches in preference to the player, through a file for the Editor', async () => {
      vi.stubEnv('AIRI_UNITY_STAGE_ATTACH', '1')
      const manager = createManager()

      const status = await manager.start(SPATIAL_REALITY_DISPLAY)

      expect(status.state).toBe('starting')
      expect(state.spawned).toHaveLength(0)
      const attach = JSON.parse(readFileSync(join(state.userData, 'unity-stage', 'attach.json'), 'utf8'))
      expect(attach.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/ws\?token=/)
      expect(attach.output).toBe('spatial-reality-display')
    })

    it('deletes the attach file when it stops, because its socket is gone', async () => {
      vi.stubEnv('AIRI_UNITY_STAGE_ATTACH', '1')
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.stop()

      expect(existsSync(join(state.userData, 'unity-stage', 'attach.json'))).toBe(false)
    })
  })

  describe('files', () => {
    it('writes the model to disk and sends its path', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.applySceneInput({
        data: new Uint8Array([1, 2, 3]),
        fileName: 'dir/model.vrm',
        format: 'vrm',
        modelId: 'model-1',
        name: 'Model',
      })

      const path = join(state.userData, 'unity-stage', 'models', 'model-1', 'model.vrm')
      expect([...readFileSync(path)]).toEqual([1, 2, 3])
      await vi.waitFor(() => expect(received()).toHaveLength(1))
      expect(received()[0]).toEqual({
        type: 'host.scene.apply',
        payload: { format: 'vrm', modelId: 'model-1', name: 'Model', path },
      })
    })

    it('removes the model copies when it stops, and keeps the clips', async () => {
      const manager = createManager()
      await manager.start(WINDOW)
      await manager.applySceneInput({
        data: new Uint8Array([1, 2, 3]),
        fileName: 'model.vrm',
        format: 'vrm',
        modelId: 'model-1',
        name: 'Model',
      })
      await manager.applyIdle({ id: 'idle-loop', data: new Uint8Array([4]) })
      const models = join(state.userData, 'unity-stage', 'models')
      expect(existsSync(join(models, 'model-1', 'model.vrm'))).toBe(true)

      await manager.stop()

      expect(existsSync(models)).toBe(false)
      expect(existsSync(join(state.userData, 'unity-stage', 'clips', 'idle-loop.vrma'))).toBe(true)
    })

    it('removes the model copies of an old session when it starts', async () => {
      // A quit or a crash of the app skips `stop`, so its copies are still here.
      const old = join(state.userData, 'unity-stage', 'models', 'old-model')
      mkdirSync(old, { recursive: true })
      writeFileSync(join(old, 'model.vrm'), new Uint8Array([1]))

      const manager = createManager()
      await manager.start(WINDOW)

      expect(existsSync(old)).toBe(false)
    })

    it('keeps the copies of a running session when it starts again', async () => {
      const manager = createManager()
      await manager.start(WINDOW)
      await manager.applySceneInput({
        data: new Uint8Array([1]),
        fileName: 'model.vrm',
        format: 'vrm',
        modelId: 'model-1',
        name: 'Model',
      })
      const path = join(state.userData, 'unity-stage', 'models', 'model-1', 'model.vrm')

      const status = await manager.start(WINDOW)

      expect(status.state).toBe('running')
      expect(existsSync(path)).toBe(true)
    })

    it('keeps a model ID from a renderer inside the storage directory', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.applySceneInput({
        data: new Uint8Array([1]),
        fileName: 'model.vrm',
        format: 'vrm',
        modelId: '../../outside',
        name: 'Model',
      })

      await vi.waitFor(() => expect(received()).toHaveLength(1))
      expect(received()[0].payload?.path).toBe(join(state.userData, 'unity-stage', 'models', '______outside', 'model.vrm'))
    })

    it('writes a PMX package with its folders and sends the path of its model', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.applyPmxPackage({
        files: [
          { path: 'モデル/結月.pmx', data: new Uint8Array([1]) },
          { path: 'モデル/tex/顔.png', data: new Uint8Array([2]) },
        ],
        modelId: 'model-2',
        modelPath: 'モデル/結月.pmx',
        name: 'Yukari',
      })

      const folder = join(state.userData, 'unity-stage', 'models', 'model-2', 'モデル')
      expect([...readFileSync(join(folder, 'tex', '顔.png'))]).toEqual([2])
      await vi.waitFor(() => expect(received()).toHaveLength(1))
      expect(received()[0]).toEqual({
        type: 'host.scene.apply',
        payload: { format: 'pmx', modelId: 'model-2', name: 'Yukari', path: join(folder, '結月.pmx') },
      })
    })

    it('refuses a package with a path that leaves its folder, and sends nothing', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await expect(manager.applyPmxPackage({
        files: [
          { path: 'a.pmx', data: new Uint8Array([1]) },
          { path: '../../../outside.png', data: new Uint8Array([2]) },
        ],
        modelId: 'model-2',
        modelPath: 'a.pmx',
        name: 'Model',
      })).rejects.toThrow('unsafe path')

      expect(existsSync(join(state.userData, 'unity-stage', 'models'))).toBe(false)
      expect(received()).toEqual([])
    })

    it('refuses a package whose model is a PMD file, because the sidecar has no loader for it', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await expect(manager.applyPmxPackage({
        files: [{ path: 'a.pmd', data: new Uint8Array([1]) }],
        modelId: 'model-2',
        modelPath: 'a.pmd',
        name: 'Model',
      })).rejects.toThrow('Invalid Unity stage PMX package payload.')
    })

    it('writes the idle clip and sends its path', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.applyIdle({ id: 'idle', data: new Uint8Array([4]) })

      const path = join(state.userData, 'unity-stage', 'clips', 'idle.vrma')
      expect([...readFileSync(path)]).toEqual([4])
      await vi.waitFor(() => expect(received()).toEqual([{ type: 'host.character.idle', payload: { path } }]))
    })

    it('writes a gesture clip and sends its path and part', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      await manager.playVrmaGesture({ id: 'dance', part: 'full', data: new Uint8Array([5]) })

      const path = join(state.userData, 'unity-stage', 'clips', 'dance.vrma')
      await vi.waitFor(() => expect(received()).toEqual([{
        type: 'host.character.gesture',
        payload: { kind: 'vrma', id: 'dance', part: 'full', path },
      }]))
    })

    it('refuses files while the stage is not running', async () => {
      const manager = createManager()

      await expect(manager.applyIdle({ id: 'idle', data: new Uint8Array([1]) })).rejects.toThrow('Unity stage is not running.')
      await expect(manager.applyPmxPackage({
        files: [{ path: 'a.pmx', data: new Uint8Array([1]) }],
        modelId: 'a',
        modelPath: 'a.pmx',
        name: 'a',
      })).rejects.toThrow('Unity stage is not running.')
      await expect(manager.playVrmaGesture({ id: 'a', part: 'upper', data: new Uint8Array([1]) })).rejects.toThrow('Unity stage is not running.')
      await expect(manager.applySceneInput({
        data: new Uint8Array([1]),
        fileName: 'model.vrm',
        format: 'vrm',
        modelId: 'a',
        name: 'a',
      })).rejects.toThrow('Unity stage is not running.')
    })
  })

  describe('signals', () => {
    const signals = fixtures.hostMessages.filter(message =>
      message.type === 'host.character.expression'
      || message.type === 'host.character.frame'
      || message.type === 'host.character.attention'
      || message.type === 'host.character.activity'
      || message.type === 'host.character.cloth'
      || message.type === 'host.room.screen'
      || (message.type === 'host.character.gesture' && message.payload?.kind === 'keys'))

    it('forwards each signal of the protocol fixtures as it is', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      for (const signal of signals)
        manager.sendSignal(signal)

      await vi.waitFor(() => expect(received()).toHaveLength(signals.length))

      // The fake sidecar keeps only the length of a frame of the room screen, so no frame reaches the disk.
      expect(received()).toEqual(signals.map(signal => signal.type === 'host.room.screen'
        ? { type: signal.type, payload: { imageLength: signal.payload?.image?.length ?? 0 } }
        : signal))
    })

    it('drops an invalid signal and keeps the connection', async () => {
      const manager = createManager()
      await manager.start(WINDOW)

      manager.sendSignal({ type: 'host.character.expression', payload: { name: 'happy', intensity: 5 } })
      manager.sendSignal({ type: 'host.character.expression', payload: { name: 'happy', intensity: 1 } })

      await vi.waitFor(() => expect(received()).toHaveLength(1))
      expect(received()[0].payload?.intensity).toBe(1)
      expect(manager.getStatus().state).toBe('running')
    })

    it('drops a signal while the stage is not running, without an error', () => {
      const manager = createManager()

      expect(() => manager.sendSignal(signals[0])).not.toThrow()
    })
  })

  it('shows a refusal of the renderer in the status', async () => {
    const manager = createManager()
    await manager.start(WINDOW)

    manager.reportError('Unity Stage supports only VRM models.')

    expect(manager.getStatus().lastError).toBe('Unity Stage supports only VRM models.')
    expect(manager.getStatus().state).toBe('running')
  })
})

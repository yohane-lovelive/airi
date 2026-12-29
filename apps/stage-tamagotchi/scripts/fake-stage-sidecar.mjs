/**
 * A display sidecar without an engine. It obeys the WebSocket protocol, so tests and live checks can verify the Electron
 * side without Godot or Unity.
 *
 * Use when:
 * - A test of `services/airi/stage-sidecar` needs a real child process and a real socket.
 * - A developer checks the signals of the real app, with `AIRI_UNITY_STAGE_ATTACH=1`:
 *   `node scripts/fake-stage-sidecar.mjs --attach=<userData>/unity-stage/attach.json`
 *
 * Environment:
 * - `FAKE_SIDECAR_MODE`: `normal` (default), `fatal`, `crash`, `no-ready`, `ignore-shutdown`, `slow-exit`, `silent`.
 *   `silent` reports ready and then sends nothing and ignores `host.shutdown`, as a stage with a stopped main thread.
 * - `FAKE_SIDECAR_ALIVE_MS`: after `stage.ready`, send `stage.alive` at this interval. Without it, the script sends none.
 * - `FAKE_SIDECAR_LOG`: a file. Each received message gets one JSON line. Without it, this script prints to stdout.
 * - `FAKE_SIDECAR_EXIT_DELAY_MS`: in `slow-exit` mode, the time from `host.shutdown` to the exit. Just before the exit,
 *   the log gets the line `{"type":"fake.exit"}`, so a test can tell an exit from a kill.
 *
 * Output:
 * - A launch with an output, from `--airi-output` or the attach file, gets the answer of a Unity build without the Sony
 *   plugin: `stage.ready` tells the requested output and the window. A launch without one, as for Godot, gets no
 *   payload.
 * - `FAKE_SIDECAR_OUTPUT`: the output that `stage.ready` tells in place of the window, for a build that has the plugin.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { argv, env, exit } from 'node:process'

const mode = env.FAKE_SIDECAR_MODE ?? 'normal'
const logPath = env.FAKE_SIDECAR_LOG

function argumentValue(name) {
  return argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3)
}

function resolveTarget() {
  const attachPath = argumentValue('attach')
  if (attachPath) {
    const file = JSON.parse(readFileSync(attachPath, 'utf8'))
    return { url: file.url, output: file.output }
  }

  return { url: argumentValue('airi-ws-url'), output: argumentValue('airi-output') }
}

const { url, output } = resolveTarget()
if (!url) {
  console.error('fake-stage-sidecar: pass --airi-ws-url=<url> or --attach=<file>')
  exit(2)
}

const socket = new WebSocket(url)
const counts = new Map()

function send(type, payload) {
  socket.send(JSON.stringify({ type, payload }))
}

function record(received) {
  // A frame of the room screen shows the window of a game, and it must not reach the disk. Only its length stays.
  const message = received.type === 'host.room.screen'
    ? { type: received.type, payload: { imageLength: received.payload?.image?.length ?? 0 } }
    : received
  if (logPath) {
    appendFileSync(logPath, `${JSON.stringify(message)}\n`)
    return
  }

  // A live check gets 30 frames each second, so only the first frame of each second prints.
  const count = (counts.get(message.type) ?? 0) + 1
  counts.set(message.type, count)
  if (message.type !== 'host.character.frame' || count % 30 === 1)
    console.info(`[${count}] ${JSON.stringify(message)}`)
}

function answer(message) {
  switch (message.type) {
    case 'host.scene.apply': {
      if (message.payload.path.includes('broken')) {
        send('scene.error', { message: 'The file is broken.' })
        return
      }
      send('scene.applied', {
        modelId: message.payload.modelId,
        avatarBounds: {
          center: { x: 0, y: 0.75, z: 0 },
          size: { x: 0.5, y: 1.5, z: 0.25 },
          maxDimension: 1.5,
        },
      })
      return
    }
    // The Godot view state. The Unity protocol has no such messages.
    case 'host.view.patch':
    case 'host.view.request_snapshot': {
      send('stage.view.snapshot', {
        state: {
          schemaVersion: 1,
          revision: 1,
          updatedAt: 1,
          camera: { position: { x: 0, y: 1, z: 2 }, yawDeg: 0, pitchDeg: 0, fovDeg: 40 },
        },
        reason: message.type === 'host.view.patch' ? 'remote-patch' : 'request',
        requestId: message.payload.requestId,
      })
      return
    }
    case 'host.shutdown': {
      if (mode === 'slow-exit') {
        setTimeout(() => {
          record({ type: 'fake.exit' })
          exit(0)
        }, Number(env.FAKE_SIDECAR_EXIT_DELAY_MS ?? 0))
      }
      else if (mode !== 'ignore-shutdown' && mode !== 'silent') {
        socket.close()
        exit(0)
      }
    }
  }
}

socket.addEventListener('open', () => {
  if (mode === 'crash')
    exit(3)

  if (mode === 'fatal')
    send('stage.fatal', { message: 'The fake sidecar failed by request.' })
  else if (mode !== 'no-ready')
    send('stage.ready', output ? { output: env.FAKE_SIDECAR_OUTPUT ?? 'window', requestedOutput: output } : undefined)

  const aliveMs = Number(env.FAKE_SIDECAR_ALIVE_MS ?? 0)
  if (aliveMs > 0 && mode !== 'silent')
    setInterval(send, aliveMs, 'stage.alive')
})

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  record(message)
  if (mode !== 'silent')
    answer(message)
})

socket.addEventListener('close', () => {
  // A real sidecar exits when it loses the host, so a test cannot leave this process behind.
  exit(0)
})

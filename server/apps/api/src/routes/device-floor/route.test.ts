import type { Database } from '../../libs/db'
import type { HonoEnv } from '../../types/hono'

import { ApiError } from '@proj-airi/backend-shared/http'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { createDeviceFloorRoutes } from '.'
import { mockDB } from '../../libs/mock-db'
import { createDeviceFloorService, FLOOR_HANDOVER_MS, FLOOR_TAKEOVER_MS } from '../../services/domain/device-floor'

import * as schema from '../../schemas'

/** The time between two heartbeats of a client. */
const HEARTBEAT_MS = 10_000

interface FloorAnswer { holder: string, held: boolean, heartbeatAt: string }

describe('deviceFloorRoutes', () => {
  let db: Database
  let app: Hono<HonoEnv>
  let now: number

  function requestAs(userId: string, path: string, method: string, body?: unknown) {
    return app.fetch(new Request(`http://localhost${path}`, {
      method,
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }), { user: { id: userId } })
  }

  async function claim(userId: string, deviceId: string, presence = 'shown') {
    const response = await requestAs(userId, '/', 'PUT', { deviceId, presence })
    expect(response.status).toBe(200)
    return await response.json() as FloorAnswer
  }

  beforeEach(async () => {
    db = await mockDB(schema)
    now = Date.UTC(2026, 10, 2, 12, 0, 0)
    app = new Hono<HonoEnv>()
    app.onError((error, c) => error instanceof ApiError
      ? c.json({ error: error.errorCode, message: error.message, details: error.details }, error.statusCode)
      : c.json({ error: 'Internal Server Error', message: error.message }, 500))
    app.use('*', async (c, next) => {
      const user = (c.env as { user?: HonoEnv['Variables']['user'] } | undefined)?.user
      if (user)
        c.set('user', user)
      await next()
    })
    app.route('/', createDeviceFloorRoutes(createDeviceFloorService(db, { now: () => new Date(now) })))
  })

  it('rejects a request without a user, an invalid device id, and an unknown presence', async () => {
    expect((await app.request('/', { method: 'PUT' })).status).toBe(401)
    expect((await requestAs('owner', '/', 'PUT', { deviceId: 'no spaces', presence: 'shown' })).status).toBe(400)
    expect((await requestAs('owner', '/', 'PUT', { deviceId: 'a'.repeat(65), presence: 'shown' })).status).toBe(400)
    expect((await requestAs('owner', '/', 'PUT', { deviceId: 'desktop' })).status).toBe(400)
    expect((await requestAs('owner', '/', 'PUT', { deviceId: 'desktop', presence: 'sleeping' })).status).toBe(400)
  })

  it('gives the floor to the first device, keeps it with heartbeats, and lets another device wait', async () => {
    expect(await claim('owner', 'desktop')).toMatchObject({ holder: 'desktop', held: true })

    now += FLOOR_TAKEOVER_MS - 1_000
    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'desktop', held: false })
    expect(await claim('owner', 'desktop')).toMatchObject({ holder: 'desktop', held: true, heartbeatAt: new Date(now).toISOString() })

    now += FLOOR_TAKEOVER_MS - 1_000
    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'desktop', held: false })
  })

  it('moves the floor to the next device after the holder stops for 30 seconds', async () => {
    await claim('owner', 'desktop')

    now += FLOOR_TAKEOVER_MS
    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'phone', held: true })
    expect(await claim('owner', 'desktop')).toMatchObject({ holder: 'phone', held: false })
  })

  it('gives the floor to the device where the character is closer to the owner, although the holder still answers', async () => {
    expect(await claim('owner', 'mini-pc', 'away')).toMatchObject({ holder: 'mini-pc', held: true })
    expect(await claim('owner', 'desktop', 'away')).toMatchObject({ holder: 'mini-pc', held: false })
    expect(await claim('owner', 'desktop', 'near')).toMatchObject({ holder: 'desktop' })
    expect(await claim('owner', 'mini-pc', 'phone')).toMatchObject({ holder: 'mini-pc' })
    expect(await claim('owner', 'desktop', 'shown')).toMatchObject({ holder: 'desktop' })
    expect(await claim('owner', 'mini-pc', 'phone')).toMatchObject({ holder: 'desktop', held: false })

    // The owner puts her away on the desktop. The holder keeps the floor until a device with a higher rank asks.
    expect(await claim('owner', 'desktop', 'away')).toMatchObject({ holder: 'desktop' })
    expect(await claim('owner', 'mini-pc', 'phone')).toMatchObject({ holder: 'mini-pc' })
  })

  it('lets a new holder speak only after the last one learned that it lost the floor', async () => {
    await claim('owner', 'mini-pc', 'away')

    expect(await claim('owner', 'desktop', 'shown')).toMatchObject({ holder: 'desktop', held: false })
    now += HEARTBEAT_MS
    expect(await claim('owner', 'mini-pc', 'away')).toMatchObject({ holder: 'desktop', held: false })
    expect(await claim('owner', 'desktop', 'shown')).toMatchObject({ holder: 'desktop', held: false })
    now += FLOOR_HANDOVER_MS - HEARTBEAT_MS
    expect(await claim('owner', 'desktop', 'shown')).toMatchObject({ holder: 'desktop', held: true })
  })

  it('frees the floor on a release by the holder only', async () => {
    await claim('owner', 'desktop')

    expect((await requestAs('owner', '/phone', 'DELETE')).status).toBe(204)
    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'desktop', held: false })

    expect((await requestAs('owner', '/desktop', 'DELETE')).status).toBe(204)
    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'phone', held: true })
  })

  it('keeps the floor of each account apart, and removes it with the account', async () => {
    await claim('owner', 'desktop')
    expect(await claim('other', 'laptop')).toMatchObject({ holder: 'laptop', held: true })

    await createDeviceFloorService(db).deleteAllForUser('owner')

    expect(await claim('owner', 'phone')).toMatchObject({ holder: 'phone', held: true })
    expect(await claim('other', 'phone')).toMatchObject({ holder: 'laptop', held: false })
  })
})

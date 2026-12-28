import type { Database } from '../../libs/db'

import { and, eq, lt, lte, or, sql } from 'drizzle-orm'
import { picklist } from 'valibot'

import { deviceFloor } from '../../schemas/device-floor'

/**
 * Where the character is on a device, from the lowest rank to the highest. A device with a higher rank takes the floor
 * from a holder that still answers, so the character speaks where the owner is.
 *
 * - `away`: she is put away, and nobody is there.
 * - `near`: she is put away, and the owner uses the device. A notification reaches the owner there.
 * - `phone`: the owner has her open on a phone that this device serves.
 * - `shown`: she is on the screen of the device.
 */
const PRESENCES = ['away', 'near', 'phone', 'shown'] as const

export const DevicePresenceSchema = picklist(PRESENCES)
export type DevicePresence = typeof PRESENCES[number]

/** A holder without a heartbeat for this time loses the floor to the next device that asks. */
export const FLOOR_TAKEOVER_MS = 30_000

/**
 * A holder that still answers learns with its next heartbeat that it lost the floor. The new holder waits longer than
 * the 10 seconds between two heartbeats, so the two never speak at the same time.
 */
export const FLOOR_HANDOVER_MS = 12_000

export interface DeviceFloorOptions {
  /** @default () => new Date() */
  now?: () => Date
}

/**
 * Decides which device of an account holds the floor.
 *
 * Use when:
 * - The renderer leader of a device sends its heartbeat, or gives the floor up when it closes.
 *
 * Expects:
 * - One heartbeat about every 10 seconds from each device that wants the floor.
 *
 * Returns:
 * - `claim`, which one atomic upsert decides, so two instances of the API never give the floor to two devices.
 */
export function createDeviceFloorService(db: Database, options: DeviceFloorOptions = {}) {
  const now = options.now ?? (() => new Date())

  return {
    /**
     * Takes or keeps the floor, and tells which device holds it. `held` stays false for the new holder while the last
     * one still learns that it lost the floor.
     */
    async claim(ownerId: string, deviceId: string, presence: DevicePresence) {
      const at = now()
      const handover = new Date(at.getTime() + FLOOR_HANDOVER_MS)
      const stale = new Date(at.getTime() - FLOOR_TAKEOVER_MS)
      const [claimed] = await db.insert(deviceFloor)
        .values({ ownerId, deviceId, rank: PRESENCES.indexOf(presence), claimedAt: at, heartbeatAt: at })
        .onConflictDoUpdate({
          target: deviceFloor.ownerId,
          set: {
            deviceId: sql`excluded.device_id`,
            rank: sql`excluded.rank`,
            // The holder keeps its time. A new holder speaks at once only after the last one stopped to answer.
            claimedAt: sql`case
              when ${deviceFloor.deviceId} = excluded.device_id then ${deviceFloor.claimedAt}
              when ${lte(deviceFloor.heartbeatAt, stale)} then excluded.claimed_at
              else ${sql.param(handover, deviceFloor.claimedAt)}
            end`,
            heartbeatAt: sql`excluded.heartbeat_at`,
          },
          setWhere: or(eq(deviceFloor.deviceId, deviceId), lte(deviceFloor.heartbeatAt, stale), lt(deviceFloor.rank, sql`excluded.rank`)),
        })
        .returning()
      const row = claimed ?? (await db.select().from(deviceFloor).where(eq(deviceFloor.ownerId, ownerId)))[0]
      return { holder: row.deviceId, held: row.deviceId === deviceId && row.claimedAt <= at, heartbeatAt: row.heartbeatAt.toISOString() }
    },

    /** Gives the floor up. It changes nothing when another device holds it. */
    async release(ownerId: string, deviceId: string) {
      await db.delete(deviceFloor).where(and(eq(deviceFloor.ownerId, ownerId), eq(deviceFloor.deviceId, deviceId)))
    },

    async deleteAllForUser(ownerId: string) {
      await db.delete(deviceFloor).where(eq(deviceFloor.ownerId, ownerId))
    },
  }
}

export type DeviceFloorService = ReturnType<typeof createDeviceFloorService>

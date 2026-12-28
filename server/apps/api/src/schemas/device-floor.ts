import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The device that holds the floor of an account: only this device runs autonomous speech and missions.
 * One row for each account. A device takes the row over when the holder stops its heartbeat, or when the character is
 * closer to the owner there.
 */
export const deviceFloor = pgTable('device_floor', {
  ownerId: text('owner_id').primaryKey(),
  /** A random id of the client. It says nothing about the device. */
  deviceId: text('device_id').notNull(),
  /** Where the character is on this device, as a rank. A higher rank takes the floor. See `services/domain/device-floor.ts`. */
  rank: integer('rank').notNull().default(0),
  /** From when this device speaks. It is after the claim while the last holder still learns that it lost the floor. */
  claimedAt: timestamp('claimed_at').notNull(),
  /** The last heartbeat of the holder. */
  heartbeatAt: timestamp('heartbeat_at').notNull(),
})

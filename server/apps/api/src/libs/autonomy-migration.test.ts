import { fileURLToPath } from 'node:url'

import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { describe, expect, it } from 'vitest'

const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) })
// Later migrations must not move this test, so it finds the migration of the fork by content.
const autonomy = migrations.findIndex(migration => migration.sql.some(statement => statement.includes('"character_memory_vectors"')))

async function apply(client: PGlite, range: typeof migrations) {
  for (const migration of range) {
    for (const statement of migration.sql)
      await client.exec(statement)
  }
}

async function columnsOf(client: PGlite, table: string) {
  const { rows } = await client.query<{ column_name: string }>('SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position', [table])
  return rows.map(row => row.column_name)
}

// Each test runs every migration of the server, so it needs more time while other tests run.
describe('the migration of the autonomy features', { timeout: 60_000 }, () => {
  it('builds the tables on a database of upstream', async () => {
    const client = new PGlite({ extensions: { vector } })
    try {
      await apply(client, migrations)

      expect(await columnsOf(client, 'device_floor')).toEqual(['owner_id', 'device_id', 'claimed_at', 'heartbeat_at', 'rank'])
      expect(await columnsOf(client, 'autonomy_record_fields')).toContain('secret')
      expect(await columnsOf(client, 'character_memory_vectors')).toContain('embedding')
    }
    finally {
      await client.close()
    }
  })

  it('keeps the records of a database from an earlier build of the fork', async () => {
    const client = new PGlite({ extensions: { vector } })
    try {
      await apply(client, migrations.slice(0, autonomy))
      // The tables as the earlier migrations 0037 and 0038 of the fork made them.
      await client.exec(`
        CREATE TABLE "device_floor" ("owner_id" text PRIMARY KEY NOT NULL, "device_id" text NOT NULL, "claimed_at" timestamp NOT NULL, "heartbeat_at" timestamp NOT NULL);
        CREATE TABLE "autonomy_records" ("owner_id" text NOT NULL, "document_id" text NOT NULL, "revision" integer DEFAULT 0 NOT NULL, "created_at" timestamp DEFAULT now() NOT NULL, "updated_at" timestamp DEFAULT now() NOT NULL, "deleted_at" timestamp, CONSTRAINT "autonomy_records_pk" PRIMARY KEY("owner_id","document_id"));
        CREATE TABLE "autonomy_record_fields" ("owner_id" text NOT NULL, "document_id" text NOT NULL, "key" text NOT NULL, "value" jsonb, "revision" integer NOT NULL, "updated_at" timestamp DEFAULT now() NOT NULL, CONSTRAINT "autonomy_record_fields_pk" PRIMARY KEY("owner_id","document_id","key","revision"));
        ALTER TABLE "autonomy_record_fields" ADD CONSTRAINT "autonomy_record_fields_document_fk" FOREIGN KEY ("owner_id","document_id") REFERENCES "public"."autonomy_records"("owner_id","document_id") ON DELETE cascade;
        INSERT INTO autonomy_records (owner_id, document_id, revision) VALUES ('owner', 'reminder-1', 1);
        INSERT INTO autonomy_record_fields (owner_id, document_id, key, value, revision) VALUES ('owner', 'reminder-1', 'kind', '"reminder"', 1);
      `)

      await apply(client, migrations.slice(autonomy))

      expect((await client.query('SELECT document_id, value, secret FROM autonomy_record_fields')).rows).toEqual([{ document_id: 'reminder-1', value: 'reminder', secret: false }])
      await client.exec('DELETE FROM autonomy_records')
      expect((await client.query('SELECT count(*)::int AS total FROM autonomy_record_fields')).rows).toEqual([{ total: 0 }])
    }
    finally {
      await client.close()
    }
  })
})

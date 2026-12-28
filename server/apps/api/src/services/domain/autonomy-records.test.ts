import type { Database } from '../../libs/db'
import type { HonoEnv } from '../../types/hono'

import { ApiError } from '@proj-airi/backend-shared/http'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { mockDB } from '../../libs/mock-db'
import { createFieldSyncRoutes } from '../../routes/field-sync'
import { createAutonomyRecordService } from './autonomy-records'
import { createChatService } from './chats'
import { createSyncFeedService, documentFeedSources } from './sync-feed'

import * as schema from '../../schemas'

describe('autonomy records', () => {
  let db: Database
  let app: Hono<HonoEnv>

  function requestAs(userId: string, path: string, init?: RequestInit) {
    return app.fetch(new Request(`http://localhost${path}`, init), { user: { id: userId } })
  }

  function pushAs(userId: string, id: string, fields: unknown) {
    return requestAs(userId, `/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) })
  }

  beforeEach(async () => {
    db = await mockDB(schema)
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
    app.route('/', createFieldSyncRoutes(createAutonomyRecordService(db), 'Autonomy Record'))
  })

  it('rejects a request without a user', async () => {
    expect((await app.request('/')).status).toBe(401)
  })

  it('stores, lists, and deletes the records of their owner only', async () => {
    const reminder = { id: 'r1', template: 'reminder', values: { text: '薬を飲む' } }
    const pushed = await pushAs('owner', 'r1', [{ key: 'kind', baseRevision: 0, value: 'reminder' }, { key: 'record', baseRevision: 0, value: reminder }])

    expect(pushed.status).toBe(200)
    const listed = await (await requestAs('owner', '/')).json() as { documents: { id: string, fields: { key: string, value: unknown }[] }[] }
    expect(listed.documents.map(document => document.id)).toEqual(['r1'])
    expect(listed.documents[0].fields.find(field => field.key === 'record')?.value).toEqual(reminder)
    expect(await (await requestAs('other', '/')).json()).toEqual({ documents: [] })

    expect((await requestAs('owner', '/r1?revision=1', { method: 'DELETE' })).status).toBe(204)
  })

  it('refuses an unknown kind, an unknown key, a record that is not an object, and a record over the limit', async () => {
    expect((await pushAs('owner', 'a', [{ key: 'kind', baseRevision: 0, value: 'watch' }])).status).toBe(400)
    expect((await pushAs('owner', 'b', [{ key: 'other', baseRevision: 0, value: 'x' }])).status).toBe(400)
    expect((await pushAs('owner', 'c', [{ key: 'record', baseRevision: 0, value: ['x'] }])).status).toBe(400)
    expect((await pushAs('owner', 'd', [{ key: 'record', baseRevision: 0, value: { text: 'a'.repeat(17_000) } }])).status).toBe(413)
  })

  it.each([
    ['profile', 'owner-profile', { text: 'ラーメンが好き', updatedAt: 1 }],
    ['mood', 'mood:card-1', { characterId: 'card-1', feeling: 0.4, temper: 0.1, at: 1 }],
    ['diary-entry', 'diary:2026-12-28:card-1', { characterId: 'card-1', day: '2026-12-28', text: '一緒に散歩した', writtenAt: 1 }],
    ['diary-coverage', 'diary-coverage:card-1', { characterId: 'card-1', day: '2026-12-28', throughAt: 1 }],
  ])('stores a record of the kind %s', async (kind, id, record) => {
    const pushed = await pushAs('owner', encodeURIComponent(id), [{ key: 'kind', baseRevision: 0, value: kind }, { key: 'record', baseRevision: 0, value: record }])

    expect(pushed.status).toBe(200)
    expect(await pushed.json()).toMatchObject({ document: { id }, conflicts: [] })
  })

  // A reminder that the owner makes on one device must reach the device that speaks, while both apps run.
  it('tells the devices of the account about each change, and gives them the records in the feed', async () => {
    const service = createAutonomyRecordService(db)
    const feed = createSyncFeedService(db, createChatService(db), documentFeedSources([{ category: 'autonomy-record', store: service }]))
    const pushes: unknown[] = []
    service.onSyncPush(push => pushes.push(push))

    await service.push('owner', 'r1', [{ key: 'kind', baseRevision: 0, value: 'reminder' }, { key: 'record', baseRevision: 0, value: { id: 'r1' } }])

    expect(pushes).toMatchObject([{ userId: 'owner', event: { fromCursor: 0, cursor: 1, changes: { autonomyRecords: [{ id: 'r1' }] } } }])
    const { changes } = await feed.readChanges('owner', { since: 0, categories: ['autonomy-record'] })
    expect(changes.autonomyRecords?.map(document => document.id)).toEqual(['r1'])
  })

  it('removes the records of a deleted account', async () => {
    const service = createAutonomyRecordService(db)
    await service.push('owner', 'i1', [{ key: 'kind', baseRevision: 0, value: 'intention' }, { key: 'record', baseRevision: 0, value: { id: 'i1', text: 'ask about the trip' } }])

    await service.deleteAllForUser('owner')

    expect((await service.list('owner')).documents.every(document => document.fields.length === 0)).toBe(true)
  })
})

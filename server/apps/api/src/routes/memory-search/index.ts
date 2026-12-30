import type { BaseIssue, BaseSchema } from 'valibot'

import type { MemorySearchService } from '../../services/domain/memory-search'
import type { HonoEnv } from '../../types/hono'

import { createBadRequestError, ok } from '@proj-airi/backend-shared/http'
import { Hono } from 'hono'
import { array, integer, maxLength, maxValue, minLength, minValue, number, object, optional, pipe, safeParse, string } from 'valibot'

import { authGuard } from '../../middlewares/auth'
import { EMBEDDER_BATCH_LIMIT } from '../../services/adapters/embedder'
import { readJsonBody } from '../../services/domain/field-sync'

const SearchRequestSchema = object({
  query: pipe(string(), minLength(1), maxLength(500)),
  personaId: pipe(string(), minLength(1), maxLength(128)),
  limit: optional(pipe(number(), integer(), minValue(1), maxValue(20)), 5),
})

const EmbedRequestSchema = object({
  texts: pipe(array(pipe(string(), minLength(1), maxLength(200))), minLength(1), maxLength(EMBEDDER_BATCH_LIMIT)),
})

function parseBody<TOutput>(schema: BaseSchema<unknown, TOutput, BaseIssue<unknown>>, body: unknown) {
  const result = safeParse(schema, body)
  if (!result.success)
    throw createBadRequestError('Invalid Request', 'INVALID_REQUEST', result.issues)
  return result.output
}

/**
 * The search of a user's long-term memories by meaning. The `character-memories` routes synchronize the memories.
 *
 * Both routes answer `503 EMBEDDER_UNAVAILABLE` when the deployment runs no embedder, or when it fails. The client
 * then recalls by character pairs.
 */
export function createMemorySearchRoutes(memorySearchService: MemorySearchService) {
  return new Hono<HonoEnv>()
    .use('*', authGuard)

    .post('/search', async (c) => {
      const user = c.get('user')!
      return ok(c, await memorySearchService.search(user.id, parseBody(SearchRequestSchema, await readJsonBody(c.req)), c.req.raw.signal))
    })

    .post('/embed', async (c) => {
      const { texts } = parseBody(EmbedRequestSchema, await readJsonBody(c.req))
      return ok(c, await memorySearchService.embed(texts, c.req.raw.signal))
    })
}

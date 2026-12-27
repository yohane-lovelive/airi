import type { IncomingHttpHeaders, Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createServer } from 'node:http'

import { afterEach, describe, expect, it } from 'vitest'

import { HermesClient, HermesRefusal, normalizeBaseUrl } from './client'

interface Received { method?: string, path?: string, headers: IncomingHttpHeaders, body: unknown }

let server: Server | undefined

/** Starts a server on this PC that records each request and gives one answer. */
async function serve(status: number, answer: string, headers: Record<string, string> = {}) {
  const received: Received[] = []
  const started = createServer((request, response) => {
    let text = ''
    request.on('data', chunk => text += chunk)
    request.on('end', () => {
      received.push({ method: request.method, path: request.url, headers: request.headers, body: text ? JSON.parse(text) : undefined })
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      response.end(answer)
    })
  })
  server = started
  await new Promise<void>(resolve => started.listen(0, '127.0.0.1', resolve))
  const { port } = started.address() as AddressInfo
  return { client: new HermesClient(`http://127.0.0.1:${port}`, 'the-key'), received }
}

afterEach(async () => {
  await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
  server = undefined
})

describe('normalizeBaseUrl', () => {
  it('keeps an address of this PC, without spaces and a trailing slash', () => {
    expect(normalizeBaseUrl(' http://127.0.0.1:8642/ ')).toBe('http://127.0.0.1:8642')
    expect(normalizeBaseUrl('http://localhost:9000')).toBe('http://localhost:9000')
    expect(normalizeBaseUrl('http://[::1]:8642')).toBe('http://[::1]:8642')
  })

  it.each([
    'http://192.168.0.10:8642',
    'https://hermes.example.com',
    'http://127.0.0.1.example.com:8642',
    'http://localhost@example.com',
  ])('refuses the address %s, because the key can run commands', (address) => {
    expect(() => normalizeBaseUrl(address)).toThrow('hermes must run on this PC')
  })

  it.each(['hermes', 'ftp://127.0.0.1', 'http://127.0.0.1:8642/v1', 'http://user:secret@127.0.0.1:8642'])('refuses %s', (address) => {
    expect(() => normalizeBaseUrl(address)).toThrow()
  })
})

describe('hermesClient', () => {
  it('starts a run with the key, the task, and the earlier conversation', async () => {
    const { client, received } = await serve(202, '{"run_id":"run_1","status":"started"}')

    await expect(client.start('Sort the downloads.', 'airi-1', 'session_9')).resolves.toBe('run_1')

    expect(received).toHaveLength(1)
    expect(received[0].method).toBe('POST')
    expect(received[0].path).toBe('/v1/runs')
    expect(received[0].headers.authorization).toBe('Bearer the-key')
    expect(received[0].headers['idempotency-key']).toBe('airi-1')
    expect(received[0].body).toMatchObject({ input: 'Sort the downloads.', session_id: 'session_9' })
  })

  it('leaves the conversation out for a new task', async () => {
    const { client, received } = await serve(202, '{"run_id":"run_1"}')
    await client.start('Sort the downloads.', 'airi-1')
    expect(received[0].body).not.toHaveProperty('session_id')
  })

  it('sends a decision with the two ids of the prompt, and never a lasting permission', async () => {
    const { client, received } = await serve(200, '{}')
    const prompt = { kind: 'approval' as const, prompt_id: 'prompt_1', execution_generation: 3, command: 'del a.txt', description: '' }

    await client.decide('run_1', prompt, true)
    await client.decide('run_1', prompt, false)

    expect(received[0].path).toBe('/v1/runs/run_1/approval')
    expect(received[0].body).toEqual({ request_id: 'prompt_1', execution_generation: 3, choice: 'once' })
    expect(received[1].body).toEqual({ request_id: 'prompt_1', execution_generation: 3, choice: 'deny' })
  })

  it('reads a run, and skips a prompt of a kind that it does not know', async () => {
    const { client } = await serve(200, JSON.stringify({
      status: 'waiting_for_approval',
      session_id: 'session_9',
      tool: 'terminal',
      pending_controls: [
        { kind: 'secret', prompt_id: 'prompt_0' },
        { kind: 'approval', prompt_id: 'prompt_1', execution_generation: 1, command: 'del a.txt', description: 'Deletes a file', choices: ['once', 'deny'] },
      ],
    }))

    const run = await client.read('run_1')

    expect(run.status).toBe('waiting_for_approval')
    expect(run.pending_controls.filter(Boolean)).toEqual([
      { kind: 'approval', prompt_id: 'prompt_1', execution_generation: 1, command: 'del a.txt', description: 'Deletes a file' },
    ])
  })

  it('names the key when hermes refuses it', async () => {
    const { client } = await serve(401, '{"error":{"message":"Invalid API key","code":"invalid_api_key"}}')
    await expect(client.check()).rejects.toThrow('hermes refused the key')
  })

  it('gives the reason of hermes', async () => {
    const { client } = await serve(404, '{"error":{"message":"Run not found: run_1","code":"run_not_found"}}')
    const error = await client.read('run_1').catch(error => error)
    expect(error).toBeInstanceOf(HermesRefusal)
    expect(error).toMatchObject({ status: 404, code: 'run_not_found', message: 'hermes answered 404: Run not found: run_1' })
  })

  it('refuses another program that answers on the port', async () => {
    const { client } = await serve(200, '<html></html>')
    await expect(client.check()).rejects.toThrow('did not answer like hermes')
  })

  it('refuses a hermes that takes no tasks', async () => {
    const { client } = await serve(200, '{"features":{}}')
    await expect(client.check()).rejects.toThrow('Update hermes')
  })

  it('follows no redirect, so the key stays with the address of the owner', async () => {
    const { client, received } = await serve(307, '', { Location: 'http://127.0.0.1:1/' })
    await expect(client.check()).rejects.toThrow('Could not reach hermes')
    expect(received).toHaveLength(1)
  })

  it('tells that hermes does not run', async () => {
    const { client } = await serve(200, '{}')
    await new Promise<void>(resolve => server!.close(() => resolve()))
    server = undefined
    await expect(client.check()).rejects.toThrow(/Could not reach hermes at .*ECONNREFUSED/)
  })
})

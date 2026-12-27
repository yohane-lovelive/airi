import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getRandomPort } from 'get-port-please'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'

import { PageServer } from './page-server'

let folder: string
let url: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'airi-page-server-'))
  await mkdir(join(folder, 'renderer', 'assets'), { recursive: true })
  await writeFile(join(folder, 'renderer', 'index.html'), '<title>main</title>')
  await writeFile(join(folder, 'renderer', 'beat-sync.html'), '<title>beat</title>')
  await writeFile(join(folder, 'renderer', 'assets', 'worker.mjs'), 'export {}')
  await writeFile(join(folder, 'renderer', 'assets', 'speech.wasm'), 'wasm')
  await writeFile(join(folder, 'secret.txt'), 'secret')
  url = `http://localhost:${await getRandomPort('127.0.0.1')}`
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

async function startServer() {
  const server = new PageServer(url, () => join(folder, 'renderer'))
  onTestFinished(() => server.stop())
  await server.start()
  return server
}

describe('page server', () => {
  it('serves the pages and the assets with the types that a module and a worker need', async () => {
    await startServer()

    const main = await fetch(`${url}/`)
    expect(await main.text()).toBe('<title>main</title>')
    expect(main.headers.get('content-type')).toContain('text/html')
    expect(await (await fetch(`${url}/beat-sync.html`)).text()).toBe('<title>beat</title>')
    expect((await fetch(`${url}/assets/worker.mjs`)).headers.get('content-type')).toContain('javascript')
    expect((await fetch(`${url}/assets/speech.wasm`)).headers.get('content-type')).toBe('application/wasm')
  })

  it('answers on both loopback addresses', async () => {
    await startServer()
    const { port } = new URL(url)

    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)
    expect((await fetch(`http://[::1]:${port}/`)).status).toBe(200)
  })

  it('serves no file outside the pages, and no folder', async () => {
    await startServer()

    expect((await fetch(`${url}/..%2Fsecret.txt`)).status).toBe(404)
    expect((await fetch(`${url}/assets`)).status).toBe(404)
    expect((await fetch(`${url}/missing.js`)).status).toBe(404)
  })

  it('sends a page again after a new build, and only then', async () => {
    await startServer()
    const tag = (await fetch(`${url}/`)).headers.get('etag')!

    expect((await fetch(`${url}/`, { headers: { 'if-none-match': tag } })).status).toBe(304)
    await writeFile(join(folder, 'renderer', 'index.html'), '<title>next build</title>')
    const next = await fetch(`${url}/`, { headers: { 'if-none-match': tag } })
    expect(next.status).toBe(200)
    expect(await next.text()).toBe('<title>next build</title>')
  })

  it.each(['127.0.0.1', '::1'])('does not start while another program holds the port on %s', async (host) => {
    const { port } = new URL(url)
    const other = createServer().listen(Number(port), host)
    onTestFinished(() => void other.close())
    await new Promise(resolve => other.once('listening', resolve))

    await expect(startServer()).rejects.toThrow('EADDRINUSE')
    // The free address is free again, so a later start can use it.
    const freeHost = host === '::1' ? '127.0.0.1' : '::1'
    const next = createServer().listen(Number(port), freeHost)
    onTestFinished(() => void next.close())
    await new Promise((resolve, reject) => next.once('listening', resolve).once('error', reject))
  })
})

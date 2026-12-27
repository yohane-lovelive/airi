import type { ServeStaticOptions } from 'h3'

import { readFile, stat } from 'node:fs/promises'

import { H3, serveStatic } from 'h3'

import { createH3Server } from '../services/airi/http-server/server'
import { defaultStaticAssetMimeTypeResolver } from '../services/airi/http-server/static-assets'
import { resolveStaticAssetFilePath } from '../services/airi/http-server/static-assets/paths'

/** The page address names `localhost`, and the browser tries both addresses of it. */
const loopbackHosts = ['127.0.0.1', '::1'] as const

function isAddressMissing(error: unknown) {
  return error instanceof Error && 'code' in error && (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT')
}

/** Reads the built pages below a folder for `serveStatic`. It gives no file outside the folder. */
export function pageFiles(getRoot: () => string): ServeStaticOptions {
  const resolveFile = (id: string) => resolveStaticAssetFilePath(getRoot(), id)
  return {
    // The entry pages keep their names between two builds, so the browser asks for a newer file each time.
    headers: { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
    getType: defaultStaticAssetMimeTypeResolver,
    getMeta: async (id) => {
      const path = await resolveFile(id)
      const file = path ? await stat(path) : undefined
      // The tag has no order, so the browser also takes an older build after a newer one.
      return file?.isFile() ? { size: file.size, etag: `"${file.size.toString(36)}-${file.mtimeMs.toString(36)}"` } : undefined
    },
    getContents: async (id) => {
      const path = await resolveFile(id)
      return path ? await readFile(path) : undefined
    },
  }
}

/**
 * Serves the built pages at the address of the dev server.
 *
 * The browser keeps the chats, the memory, and the settings for each page address. A built app that loads its pages
 * from files has another address, so it shows none of the data of the dev app. With one address, both show the same data.
 *
 * It holds the port on both loopback addresses. Then no other program can answer for this address and read the data.
 */
export class PageServer {
  private readonly servers: ReturnType<typeof createH3Server>[]

  constructor(pageUrl: string, getRoot: () => string) {
    const files = pageFiles(getRoot)
    const app = new H3().all('/**', event => serveStatic(event, files))
    const port = Number(new URL(pageUrl).port)
    this.servers = loopbackHosts.map(host => createH3Server({ app, host, port }))
  }

  /** Rejects when another program holds the port. */
  async start(): Promise<void> {
    const results = await Promise.allSettled(this.servers.map(server => server.start()))
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
    // A computer without IPv6 has only one loopback address.
    const failure = failures.find(error => !isAddressMissing(error)) ?? (failures.length === this.servers.length ? failures[0] : undefined)
    if (failure === undefined)
      return
    await this.stop()
    throw failure
  }

  async stop(): Promise<void> {
    await Promise.all(this.servers.map(server => server.stop()))
  }
}

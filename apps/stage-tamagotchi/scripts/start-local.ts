import process, { argv, env, exit } from 'node:process'

import { execFile, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

import electron from 'electron'

const packageRoot = resolve(import.meta.dirname, '..')
const repositoryRoot = resolve(packageRoot, '..', '..')

/**
 * The address of the dev server. The browser keeps the chats, the memory, and the settings for each page address, so
 * the built app uses the same one. See `src/main/app/page-server.ts`.
 */
const pageUrl = 'http://localhost:5173'

/** How the script ends. `start-airi.bat` of the owner reads these codes. */
const exitCodes = {
  /** The build failed, so the app runs the build before it. */
  previousBuild: 10,
  /** Another program holds the port of the pages. */
  portInUse: 11,
  /** The build failed, and there is no build before it. */
  noBuild: 12,
  /** The app ended, or did not serve its pages in time. */
  notStarted: 13,
} as const

/** Folders that no part of the desktop build reads. All other tracked files count as sources. */
const unrelatedFolders = ['.agents', '.github', 'apps/stage-tamagotchi/scripts', 'docs', 'engines', 'evals', 'integrations', 'nix']
const unrelatedFile = /\.(?:test\.ts|story\.vue|md)$|(?:^|\/)__screenshots__\//

/** Git ignores these files, and the build reads them. */
const environmentFiles = ['.env', '.env.local', '.env.production', '.env.production.local']

async function hashFile(path: string): Promise<string> {
  const content = await readFile(path).catch(() => undefined)
  return content ? createHash('sha256').update(content).digest('hex') : 'missing'
}

/**
 * Names the state of the sources of the desktop app in a checkout: the tracked files, the edits, and the new files.
 *
 * Two states with the same sources get the same name, also after a commit of the edits.
 */
export async function nameSources(root: string): Promise<string> {
  const scope = ['--', '.', ...unrelatedFolders.map(folder => `:(exclude)${folder}`)]
  const list = async (args: string[]) => {
    const { stdout } = await promisify(execFile)('git', ['ls-files', '-z', ...args, ...scope], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    return stdout.split('\0').filter(Boolean)
  }
  const [tracked, edited] = await Promise.all([list([]), list(['--modified', '--others', '--exclude-standard'])])
  const paths = [...new Set([...tracked, ...edited])].filter(path => !unrelatedFile.test(path))
  paths.push(...environmentFiles.map(name => `apps/stage-tamagotchi/${name}`))

  const hashes = await Promise.all(paths.sort().map(async path => `${path}\0${await hashFile(join(root, path))}`))
  return createHash('sha256').update(hashes.join('\n')).digest('hex').slice(0, 16)
}

/**
 * The builds of the normal mode. Each one is an app folder with its own `out`, so the dev server and a failed build,
 * which write to `out` of the package, never touch a build that works.
 *
 * The folder is inside the package, because the main process loads its native modules from `node_modules` there.
 */
export class LocalBuilds {
  constructor(private readonly folder: string) {}

  /** The builds, with the last used one first. */
  private async list(): Promise<string[]> {
    const entries = await readdir(this.folder, { withFileTypes: true }).catch(() => [])
    const builds = await Promise.all(entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(async entry => ({ name: entry.name, usedAt: (await stat(join(this.folder, entry.name))).mtimeMs })))
    return builds.sort((a, b) => b.usedAt - a.usedAt).map(build => build.name)
  }

  /** Finds the build of `name`, or the last used build without a name. */
  async find(name?: string): Promise<string | undefined> {
    const builds = await this.list()
    const found = name === undefined ? builds[0] : builds.find(build => build === name)
    return found && join(this.folder, found)
  }

  /** Moves the output of a finished build here. A reader never sees half of a build, because the last step is one rename. */
  async add(name: string, output: string, packageFile: string): Promise<string> {
    const draft = join(this.folder, '.draft')
    await rm(draft, { recursive: true, force: true })
    await mkdir(draft, { recursive: true })
    await cp(packageFile, join(draft, 'package.json'))
    await rename(output, join(draft, 'out'))
    const app = join(this.folder, name)
    await rm(app, { recursive: true, force: true })
    await rename(draft, app)
    return app
  }

  /** Marks a build as the last used one. Keeps the one before it for a failed build, and removes the older ones. */
  async use(app: string): Promise<void> {
    const now = new Date()
    await utimes(app, now, now)
    const [, , ...old] = await this.list()
    await Promise.all(old.map(name => rm(join(this.folder, name), { recursive: true, force: true })))
  }
}

/** Runs a tool of the workspace and returns whether it succeeded. */
function run(tool: string, args: string[], cwd: string, extraEnv: Record<string, string> = {}): boolean {
  // On Windows, `pnpm` is a `.cmd` shim, and only a shell can start it.
  const result = spawnSync('pnpm', ['exec', tool, ...args], { cwd, stdio: 'inherit', shell: process.platform === 'win32', env: { ...env, ...extraEnv } })
  return result.status === 0
}

async function build(builds: LocalBuilds, name: string): Promise<string | undefined> {
  // The app imports some workspace packages from their `dist`, so an edit there needs a build of the package first.
  const built = run('turbo', ['run', 'build', '--filter=@proj-airi/stage-tamagotchi^...', '--output-logs=errors-only'], repositoryRoot)
    && run('electron-vite', ['build', '--logLevel', 'warn'], packageRoot, { VITE_LOCAL_BUILD: 'true' })
  return built ? await builds.add(name, join(packageRoot, 'out'), join(packageRoot, 'package.json')) : undefined
}

async function isPortFree(port: number, host: string): Promise<boolean> {
  const server = createServer()
  const free = await new Promise<boolean>((resolve) => {
    server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code !== 'EADDRINUSE'))
    server.listen(port, host, () => resolve(true))
  })
  if (server.listening)
    await new Promise(resolve => server.close(resolve))
  return free
}

/** Starts the app without this console. */
function spawnApp(app: string, args: string[]) {
  // Outside Electron, the package exports the path of its executable.
  const executable = electron as unknown as string
  return spawn(executable, [app, ...args], {
    detached: true,
    stdio: 'ignore',
    // An app of a checkout opens the developer tools at its start, unless this variable turns them off.
    env: { APP_DEBUG: '0', ...env, ELECTRON_RENDERER_URL: pageUrl },
  })
}

/**
 * Asks an open AIRI to show its character, and returns whether one answered.
 *
 * A second process with the same profile passes its arguments to the first one and ends at once. With no open AIRI, it
 * goes on as the first process, finds the port taken, and tells the owner in a dialog.
 */
async function callOpenApp(app: string, args: string[]): Promise<boolean> {
  const child = spawnApp(app, args)
  const ended = once(child, 'exit').then(([code]) => code === 0, () => false)
  const answered = await Promise.race([ended, sleep(15_000, false)])
  // The caller reports the port, so the dialog of this process is not needed.
  if (!answered)
    child.kill()
  child.unref()
  return answered
}

/** Starts the app and returns whether it serves its pages. */
async function launch(app: string, args: string[]): Promise<boolean> {
  const child = spawnApp(app, args)
  const ended = once(child, 'exit').then(() => 'ended' as const, () => 'ended' as const)
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (await Promise.race([ended, sleep(500)]) === 'ended')
      return false
    const response = await fetch(pageUrl, { method: 'HEAD' }).catch(() => undefined)
    if (response?.ok) {
      child.unref()
      return true
    }
  }
  child.kill()
  return false
}

/**
 * Starts the desktop app from this checkout in the normal mode: built pages, no dev server, no updates.
 *
 * Call stack:
 *
 * main
 *   -> {@link isPortFree}
 *   -> {@link callOpenApp} (only when an open app holds the port)
 *   -> {@link nameSources}
 *   -> {@link build} (only when the sources changed)
 *     -> {@link LocalBuilds.add}
 *   -> {@link launch}
 *
 * `--build-only` builds when the sources changed, and starts nothing. All other arguments go to the app, for example
 * `--start-hidden`, which starts AIRI in the background without its character.
 */
async function main(): Promise<number> {
  const buildOnly = argv.includes('--build-only')

  const port = Number(new URL(pageUrl).port)
  const free = await Promise.all(['127.0.0.1', '::1'].map(host => isPortFree(port, host)))
  const builds = new LocalBuilds(join(packageRoot, '.cache', 'local-app'))
  // A build on its own disturbs no open app, because it removes no other build.
  if (!buildOnly && free.includes(false)) {
    const open = await builds.find()
    if (open && await callOpenApp(open, argv.slice(2))) {
      console.info('AIRI is already open.')
      return 0
    }
    console.error(`Port ${port} is in use by another program.`)
    return exitCodes.portInUse
  }

  const name = await nameSources(repositoryRoot)
  const current = await builds.find(name) ?? await build(builds, name)
  const app = current ?? await builds.find()
  if (!app)
    return exitCodes.noBuild
  if (!current)
    console.error('The build failed. The app starts with the build before it.')
  if (!buildOnly) {
    await builds.use(app)
    if (!await launch(app, argv.slice(2)))
      return exitCodes.notStarted
  }
  return current ? 0 : exitCodes.previousBuild
}

if (import.meta.main) {
  main().then(exit, (error) => {
    console.error(error)
    exit(1)
  })
}

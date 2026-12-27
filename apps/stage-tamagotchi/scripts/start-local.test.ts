import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LocalBuilds, nameSources } from './start-local'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'airi-start-local-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function write(path: string, content: string) {
  await mkdir(join(root, path, '..'), { recursive: true })
  await writeFile(join(root, path), content)
}

describe('nameSources', () => {
  function git(...args: string[]) {
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...args], { cwd: root, stdio: 'ignore' })
  }

  beforeEach(async () => {
    git('init')
    await write('.gitignore', '.env.local\nnode_modules/\n')
    await write('packages/ui/src/index.ts', 'export const a = 1\n')
    await write('docs/plan.md', 'plan\n')
    git('add', '.')
    git('commit', '-m', 'first')
  })

  it('gives an edit and a new file another name, and keeps it after the commit', async () => {
    const first = await nameSources(root)
    await write('packages/ui/src/index.ts', 'export const a = 2\n')
    const edited = await nameSources(root)
    await write('packages/ui/src/new.ts', 'export {}\n')
    const extended = await nameSources(root)
    git('add', '.')
    git('commit', '-m', 'second')

    expect(new Set([first, edited, extended]).size).toBe(3)
    expect(await nameSources(root)).toBe(extended)
  })

  it('sees a removed file and the ignored settings of the build', async () => {
    const first = await nameSources(root)
    await write('apps/stage-tamagotchi/.env.local', 'VITE_SERVER_URL=http://localhost:1\n')
    const configured = await nameSources(root)
    await rm(join(root, 'packages/ui/src/index.ts'))

    expect(configured).not.toBe(first)
    expect(await nameSources(root)).not.toBe(configured)
  })

  it('ignores the files that the desktop build does not read', async () => {
    const first = await nameSources(root)
    await write('docs/plan.md', 'another plan\n')
    await write('engines/room/scene.cs', 'class Scene {}\n')
    await write('packages/ui/src/index.test.ts', 'test\n')
    await write('packages/ui/src/__screenshots__/a.png', 'png')
    await write('packages/ui/node_modules/a/index.js', 'a')

    expect(await nameSources(root)).toBe(first)
  })
})

describe('local builds', () => {
  let builds: LocalBuilds

  beforeEach(() => {
    builds = new LocalBuilds(join(root, 'builds'))
  })

  async function addBuild(name: string, minutesAgo = 0) {
    await write('package.json', '{ "main": "./out/launcher/index.mjs" }')
    await write('out/launcher/index.mjs', name)
    const app = await builds.add(name, join(root, 'out'), join(root, 'package.json'))
    const usedAt = new Date(Date.now() - minutesAgo * 60_000)
    await utimes(app, usedAt, usedAt)
    return app
  }

  it('turns an output into an app folder and takes it out of the package', async () => {
    expect(await builds.find()).toBeUndefined()
    const app = await addBuild('one')

    expect(await builds.find('one')).toBe(app)
    expect(await readFile(join(app, 'out/launcher/index.mjs'), 'utf8')).toBe('one')
    expect(JSON.parse(await readFile(join(app, 'package.json'), 'utf8'))).toEqual({ main: './out/launcher/index.mjs' })
    await expect(access(join(root, 'out'))).rejects.toThrow('ENOENT')
  })

  it('finds the last used build for a failed build, not the newest one', async () => {
    const first = await addBuild('first', 10)
    await addBuild('second', 5)
    await builds.use(first)

    expect(await builds.find()).toBe(first)
    expect(await builds.find('third')).toBeUndefined()
  })

  it('keeps the used build and the one before it', async () => {
    await addBuild('first', 30)
    await addBuild('second', 20)
    await addBuild('third', 10)
    await builds.use(await addBuild('fourth'))

    expect((await readdir(join(root, 'builds'))).sort()).toEqual(['fourth', 'third'])
  })
})

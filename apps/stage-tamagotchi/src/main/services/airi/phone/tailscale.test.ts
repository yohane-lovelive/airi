import { afterEach, describe, expect, it, vi } from 'vitest'

import { readTailscale, serveOnTailnet, stopServingOnTailnet } from './tailscale'

type Answer = { stdout: string } | Error
const execFile = vi.hoisted(() => vi.fn<(file: string, args: string[]) => { stdout: string } | Error>())

vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], _options: unknown, done: (error: Error | null, result?: Answer) => void) => {
    const answer = execFile(file, args)
    if (answer instanceof Error)
      done(answer)
    else
      done(null, answer)
  },
}))

afterEach(() => execFile.mockReset())

function answerStatus(status: unknown) {
  execFile.mockReturnValue({ stdout: JSON.stringify(status) })
}

describe('readTailscale', () => {
  it('gives the name of this PC when the tailnet has certificates', async () => {
    answerStatus({ BackendState: 'Running', Self: { DNSName: 'pc.example.ts.net.' }, CertDomains: ['pc.example.ts.net'] })
    expect(await readTailscale()).toEqual({ state: 'ready', host: 'pc.example.ts.net' })
  })

  it('names the step that the owner has left', async () => {
    answerStatus({ BackendState: 'Running', Self: { DNSName: 'pc.example.ts.net.' }, CertDomains: null })
    expect(await readTailscale()).toEqual({ state: 'no-https' })

    answerStatus({ BackendState: 'Stopped', Self: { DNSName: 'pc.example.ts.net.' }, CertDomains: ['pc.example.ts.net'] })
    expect(await readTailscale()).toEqual({ state: 'stopped' })

    execFile.mockReturnValue(Object.assign(new Error('spawn'), { code: 'ENOENT' }))
    expect(await readTailscale()).toEqual({ state: 'missing' })

    execFile.mockReturnValue(Object.assign(new Error('failed'), { code: 1, stderr: 'The service is not running.' }))
    expect(await readTailscale()).toEqual({ state: 'stopped' })
  })
})

describe('serve', () => {
  it('opens and closes only its own port', async () => {
    execFile.mockReturnValue({ stdout: '' })
    await serveOnTailnet({ httpsPort: 8443, localPort: 6130 })
    await stopServingOnTailnet({ httpsPort: 8443 })

    expect(execFile.mock.calls.map(([, args]) => args)).toEqual([
      ['serve', '--bg', '--https=8443', 'http://127.0.0.1:6130'],
      ['serve', '--https=8443', 'off'],
    ])
  })

  it('reports the words of Tailscale when it refuses', async () => {
    execFile.mockReturnValue(Object.assign(new Error('Command failed'), { code: 1, stderr: '', stdout: 'Serve is not enabled on your tailnet.' }))
    await expect(serveOnTailnet({ httpsPort: 8443, localPort: 6130 })).rejects.toThrow('Serve is not enabled on your tailnet.')
  })
})

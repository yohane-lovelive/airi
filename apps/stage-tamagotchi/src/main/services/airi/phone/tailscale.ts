import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { env } from 'node:process'
import { promisify } from 'node:util'

import { errorMessageFrom } from '@moeru/std'
import { secondsToMilliseconds } from 'date-fns'
import { safeDestr } from 'destr'
import { isWindows } from 'std-env'
import { array, nullish, object, optional, parse, string } from 'valibot'

const run = promisify(execFile)

/** The command waits for a click on a web page when the owner has a step left. AIRI shows that step instead. */
const commandTimeoutMs = secondsToMilliseconds(15)

const statusSchema = object({
  BackendState: string(),
  Self: optional(object({ DNSName: optional(string()) })),
  /** The names for which this tailnet gives certificates. It is empty while the owner has HTTPS off. */
  CertDomains: nullish(array(string())),
})

export type TailscaleState
  = | { state: 'missing' | 'stopped' | 'no-https' }
    /** `host` is the name of this PC in the tailnet. */
    | { state: 'ready', host: string }

function command() {
  // The installer for Windows does not always change the PATH of a running program.
  return isWindows ? join(env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale'
}

async function tailscale(...args: string[]): Promise<string> {
  try {
    const { stdout } = await run(command(), args, { timeout: commandTimeoutMs, windowsHide: true })
    return stdout
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw error
    // The words for the owner are in the output, not in the message of the error.
    const { stderr, stdout } = error as { stderr?: string, stdout?: string }
    throw new Error(stderr?.trim() || stdout?.trim() || (errorMessageFrom(error) ?? 'Tailscale did not answer.'), { cause: error })
  }
}

/** Reads what Tailscale on this PC can do now. It changes nothing. */
export async function readTailscale(): Promise<TailscaleState> {
  let output: string
  try {
    output = await tailscale('status', '--json')
  }
  catch (error) {
    // The command fails while its service does not run.
    return { state: error instanceof Error && 'code' in error ? 'missing' : 'stopped' }
  }
  const { BackendState, CertDomains, Self } = parse(statusSchema, safeDestr(output))
  const host = Self?.DNSName?.replace(/\.$/, '')
  if (BackendState !== 'Running' || !host)
    return { state: 'stopped' }
  return CertDomains?.includes(host) ? { state: 'ready', host } : { state: 'no-https' }
}

/**
 * Opens a port of this PC to the devices of the tailnet, with a certificate.
 *
 * Tailscale keeps this after a restart of the PC. While AIRI is closed, a phone gets an error page from Tailscale.
 */
export async function serveOnTailnet(options: { httpsPort: number, localPort: number }): Promise<void> {
  await tailscale('serve', '--bg', `--https=${options.httpsPort}`, `http://127.0.0.1:${options.localPort}`)
}

/** Closes the port again. Other ports that the owner serves stay open. */
export async function stopServingOnTailnet(options: { httpsPort: number }): Promise<void> {
  await tailscale('serve', `--https=${options.httpsPort}`, 'off')
}

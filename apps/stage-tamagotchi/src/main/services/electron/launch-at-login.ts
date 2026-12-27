import type { ShortcutDetails } from 'electron'

import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { env, execPath } from 'node:process'

import { app, shell } from 'electron'
import { isWindows } from 'std-env'

import { START_HIDDEN_ARGUMENT } from '../../windows/main/companion'

/**
 * What starts AIRI without its character.
 *
 * An installed app starts itself. An app from a checkout needs the environment that its start script sets, so the
 * script gives its own path in `AIRI_START_COMMAND`. The word `stay` starts it without the character.
 */
function startShortcut(): ShortcutDetails | undefined {
  // The other systems have no folder of shortcuts that start at a sign-in.
  if (!isWindows)
    return undefined
  if (env.AIRI_START_COMMAND)
    return { target: env.AIRI_START_COMMAND, args: 'stay', cwd: dirname(env.AIRI_START_COMMAND), icon: execPath, iconIndex: 0 }
  return app.isPackaged ? { target: execPath, args: START_HIDDEN_ARGUMENT, cwd: dirname(execPath) } : undefined
}

// NOTICE:
// The Startup folder replaces `app.setLoginItemSettings`.
// Root cause: Electron 43 escapes the quotes of a command for `cmd.exe`, so a start script does not run. It also names the
// entry of a checkout after the path of the Electron version, so an update of Electron leaves an old entry behind.
// Source: the registry entry in the live check of 2026-12-27. See docs/ai/adr/2026-12-27-resident-app-and-companion.md.
// Removal condition: the desktop app no longer starts through a script.
function shortcutPath(): string {
  return join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'AIRI.lnk')
}

/** Whether AIRI starts in the background at a sign-in, or `undefined` where this app cannot set it. */
export function launchesAtLogin(): boolean | undefined {
  const shortcut = startShortcut()
  if (!shortcut)
    return undefined
  // The shortcut of another checkout does not start this app.
  return existsSync(shortcutPath()) && shell.readShortcutLink(shortcutPath()).target.toLowerCase() === shortcut.target.toLowerCase()
}

/** Returns the state after the change. */
export async function setLaunchAtLogin(enabled: boolean): Promise<boolean | undefined> {
  const shortcut = startShortcut()
  if (shortcut && enabled)
    shell.writeShortcutLink(shortcutPath(), 'create', shortcut)
  else if (launchesAtLogin())
    await rm(shortcutPath())
  return launchesAtLogin()
}

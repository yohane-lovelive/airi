# Normal mode for the desktop app of a checkout

Status: accepted

Japanese version: [2026-12-26-local-normal-mode.ja-JP.md](2026-12-26-local-normal-mode.ja-JP.md)

## Context

The owner uses AIRI from a checkout, with the Unity stage and local changes. Until now, the only way was the dev mode. It keeps a dev server open, and the dev server alone used about 1.5 GB of memory.

Three points make a plain build unfit for daily use:

- The browser keeps the chats, the memory, and the settings for each page address. The dev pages are at `http://localhost:5173`. Built pages load from files, so they show none of this data.
- A release build sends product events and error reports to the AIRI team. It also replaces itself with a new upstream version, and then the local changes are gone.
- The Unity stage starts only from a checkout. An installed app refuses it.

## Decision

`pnpm -F @proj-airi/stage-tamagotchi start:local` starts the app from the checkout in the normal mode.

### One address for the data

- The app gets `ELECTRON_RENDERER_URL=http://localhost:5173`, the address of the dev server. The main process serves the built pages there. The code is in `src/main/app/page-server.ts`.
- The dev mode and the normal mode thus show the same data. No data moves.
- The server listens on `127.0.0.1` and `::1` only. It holds both, so no other program can answer for this address.
- When AIRI itself holds the port, a second start shows the character of the open app and ends.
- When another program holds the port, the app shows a message and ends. It never takes another port, because the app then looks empty.

### Builds

- The script names the state of the sources: the tracked files, the edits, and the new files. It builds only when no build has this name.
- A build moves to `.cache/local-app/<name>` after it is complete. The dev mode and a failed build write to `out`, so they never touch a build that works.
- When a build fails, the app starts with the last used build. The script keeps the used build and the one before it.

### What a local build changes

- `VITE_LOCAL_BUILD=true` marks the build. `isLocalBuild()` of `@proj-airi/stage-shared` is true for it and for the dev mode.
- A local build sends no product events and no error reports.
- It shows the button for the Unity display.
- The launcher turns the updater off when `ELECTRON_RENDERER_URL` is set, as in the dev mode.

## Alternatives

- **Copy the data to the address of the built pages.** The two modes then drift apart, and a failed copy can lose chats.
- **Answer the address inside Electron, without a port.** Electron then sends every HTTP request of the app through this code, also streams of local model servers.
- **An installer.** It needs a new way to start the Unity stage, and it must not hold the paid room assets and the display plugin.

## Consequences

- A start after a change of the code takes about one minute longer.
- The normal mode has no hot reload and no Vue DevTools. Use the dev mode to edit the code.
- One program can use port 5173 at a time. Another dev server on this port stops the start of AIRI.

## Test plan

- `src/main/app/page-server.test.ts`: the pages, the file types, both loopback addresses, a new build, and a port in use.
- `scripts/start-local.test.ts`: the name of the sources, and which builds stay.
- `product-signals/client.test.ts` and `error-reporting.browser.test.ts`: a local build sends nothing.
- Live check: start the normal mode with a profile of the dev mode. Compare the chats, send a message, open the Unity stage, and read the network requests.

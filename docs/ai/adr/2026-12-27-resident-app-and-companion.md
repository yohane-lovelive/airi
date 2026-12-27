# The desktop app goes on without the character

Status: accepted

Japanese version: [2026-12-27-resident-app-and-companion.ja-JP.md](2026-12-27-resident-app-and-companion.ja-JP.md)

## Context

The owner wants to use AIRI from a phone while nobody is at the PC. The chat, the memory, and the hermes tasks live in the desktop app, so the app must run all the time. But the character does not have to stand on the desktop all the time.

Before this change, a close of the main window only hid it. The character still talked on her own, spoke on the PC, listened, and looked at the screen. The hidden window also kept the 3D model in memory.

## Decision

The app stays one program with two states. The character is on the desktop, or she is put away.

### Who holds the state

- The main window holds the character. She is put away while this window is hidden, whoever hides it. The code is `Companion` in `apps/stage-tamagotchi/src/main/windows/main/companion.ts`.
- A minimized window is not hidden. The owner can minimize it and still watch her on the Unity stage.
- The page of the main window gets each change through Eventa and keeps it in `useCompanionStore` of `stage-ui`. The web app never changes this store.

### What stops while she is put away

| Part | What happens |
| --- | --- |
| Built-in stage | The scene unmounts, so its memory is free. |
| Unity and Godot stage | The player closes. It opens again with the same output when she comes back. |
| Voice | A line that plays now stops. Later replies are text only. |
| Her own talks | No autonomous turn starts. The daily count stays. |
| Commentary, screen talk, small talk | The mission ends, as by a stop of the owner. |
| Microphone | Listening stops, and a voice call ends. Push to Talk does nothing. |
| Screen perception and ambient light | The capture stops. |
| Music | Beat Sync stops. |

The chat, the memory, the diary, the hermes tasks, and the reminders go on. A reminder also shows a notification of the operating system, because nobody speaks it.

The model cannot start a commentary, a screen talk, small talk, or a watch while she is put away. The tool tells it the reason.

When the owner starts the Unity or Godot stage in the settings while she is put away, she comes back.

### How the owner uses it

- The app menu and the tray have the item "Put away". A close of the main window does the same.
- A click on the tray icon shows her again. A second start of the app does the same.
- `--start-hidden` starts the app with the character put away. A second start with this argument changes nothing.
- On Windows, a setting starts the app this way at a sign-in. It is off at first. It writes a shortcut to the Startup folder. An app from a checkout needs its start script in `AIRI_START_COMMAND`.

## Alternatives

- **Two programs, one for the chat and one for the character.** Chat, memory, and voice share state in one page now. A split needs a new protocol for all of it, and the app then uses more memory. The measurements below show that the hidden app is light without a split.
- **The login item of Electron.** It changes the quotes of a command, so the start script of a checkout did not run in the live check.
- **Pause the scene and keep it in memory.** She then comes back at once. But the scene of a middle-sized model keeps about 450 MB of memory and 300 MB of video memory.

## Measurements

One MMD model in the normal mode, on the PC of the owner:

| State | CPU, one core is 100% | Memory | 3D load of the GPU |
| --- | --- | --- | --- |
| Shown | 78% | 2,620 MB | 10.4% |
| Hidden, before this change | 14% | 2,401 MB | 1.0% |
| Hidden without the scene | 12% | 1,951 MB | 0.8% |

A chat reply in the hidden window came after 1.4 seconds. Its timers kept their pace for more than 6 minutes.

## Consequences

- The model loads again each time she comes back.
- A mission that ended does not start again by itself.
- While she is put away, a phone can show her. See [the phone chat](2026-12-27-phone-chat.md).

## Test plan

- `companion.test.ts`, `companion-stage.test.ts`, `single-instance.test.ts`, and `launch-at-login.test.ts` in the main process.
- The browser tests of the voice input mode, the initiative runner, and the perception runner.
- Live check: put her away and bring her back, on the built-in stage and on the Unity stage. Send a message while she is away. Start the app a second time.

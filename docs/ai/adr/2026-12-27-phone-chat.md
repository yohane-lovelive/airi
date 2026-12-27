# The phone takes part in the chat of the desktop app

Status: accepted

Japanese version: [2026-12-27-phone-chat.ja-JP.md](2026-12-27-phone-chat.ja-JP.md)

## Context

A registered phone [can open a page of the desktop app](2026-12-27-phone-access.md) and draw the character. The owner wants to talk with her there, hear her voice, and give work to hermes. The conversation must be the same as on the PC.

She must not stand in two places, and she must not speak in two places.

## Decision

The main window of the desktop app keeps the chat, the voice, the memory, and the tasks. The phone is a second screen for it. It shows what the window sends, and it asks the window for a few named things.

### The line

- The page opens one WebSocket, `/api/line`, on the entry for phones. The server checks the credential, the host, and the origin before it opens.
- The main process passes the text between the socket and the main window. It does not read the text.
- Both pages speak Eventa over the line. The contract is `apps/stage-tamagotchi/src/shared/phone/live.ts`.
- The window checks each request of the phone with a Valibot schema. A frame of the phone has at most 256 KB.
- One page has the line at a time. A newer page takes it, and the older one shows a button to take it back.
- The line closes at once when the owner removes the phone or turns the feature off.
- The page reports each 10 seconds that it is open. After 45 seconds without a report, the phone counts as gone.

### The place of the character

| She stands on | The phone shows | Own talk of AIRI | A reply to the phone |
| --- | --- | --- | --- |
| The PC | Text and voice | Sounds on the PC | Sounds on the phone |
| The phone, while its page is open | 3D, text, and voice | Sounds on the phone | Sounds on the phone |
| Nowhere: she is put away, and no page is open | – | Does not start | Stays text |

- `useCompanionStore` holds the place. `shown` tells about the PC, and `remote` holds the phone.
- "Call here" on the phone puts her away on the PC. When the owner shows her on the PC, she leaves the phone.
- Commentary, screen talk, and watches need the screen of the PC, so they need her on the PC. Small talk works in both places.
- A phone locks, or it changes its network. Small talk goes on when the phone is back within one minute.
- The owner who touches the page counts as present.

### Her voice and her body

- The window makes each voice clip once and picks the player for it. The player for the phone sends the clip over the line.
- A clip with a stream goes as blocks of 16-bit samples. The phone plays it while the rest is on its way.
- The phone tells when a clip starts and ends. So the emotions and gestures keep their place in the words.
- A clip ends when the phone goes out of reach. A reply never waits for a phone that is gone.
- A browser allows sound only after a tap. The page asks for one tap.

### The voice of the owner

- The owner taps the microphone button, speaks, and taps again to send. A second button drops the recording.
- The phone sends mono samples with 16 bits and 16 kHz while the owner speaks. Some speech recognitions take only live samples, and none needs a file of the phone.
- The window writes the text with the speech recognition of Settings > Modules > Hearing. The phone gets no key of a provider.
- The text goes through the same cleaning as the voice input of the PC. The page then sends it as a message, and the window stores no recording.
- She stops when the owner starts to speak, and she starts no small talk meanwhile.
- The recording ends without a text when the page hides or the line closes.

### The page on the home screen

The page has a web app manifest. The browser of the phone can keep it on the home screen, and it opens without the address bar.

### The look of the page

- The owner chooses a theme color and a brightness on the phone. The phone keeps the choice, and the PC keeps its own theme.
- The color sets the hue of the `primary` palette, so the background, the messages, and the buttons follow it.
- The background has a light spot behind her. Black clothes and dark hair stay visible on a dark page.

### Work and approvals

- A message of the phone is a message of the owner, so it can give work to hermes.
- The phone shows the tasks, stops a task after a second press, and answers a question of hermes.
- The phone can allow an action that hermes asks for.
- A command or a desktop action of AIRI itself can only be refused on the phone. The owner does not see the desktop there.

## Alternatives

- **The whole AIRI web app on the phone.** It has its own chat, memory, and keys. Two apps then have to agree about one conversation.
- **The synchronized Pinia stores of the desktop windows.** They hold the settings and the keys, and a phone must not get them.
- **The server channel of `packages/server-runtime`.** Plugins and services use it with wide rights. A phone needs a few named requests.
- **The voice input of the PC for the voice of the phone.** It belongs to the microphone of the PC, with its switch, its wake words, and its listening. The phone needs only the text.
- **The speech recognition of the browser on the phone.** It sends the voice to the maker of the browser, and the owner then has two recognitions to set up.
- **Notifications through Web Push.** The owner decided on 2026-12-27 that the phone needs none.
- **WebRTC for the voice.** It handles a bad connection better. It needs more parts, and a clip already starts within the delay of the line.

## Consequences

- The PC must be on, and AIRI must run.
- The phone shows the last 60 messages. Older messages and other conversations stay on the PC.
- A model of another kind than MMD gets text and voice, without 3D.
- The Unity room and its cloth stay on the PC.
- The phone gets no notification. The owner opens the page to see a finished task or an open question.

## Test plan

- `line` and `server` of `apps/stage-tamagotchi/src/main/services/airi/phone`, with real sockets.
- `apps/stage-tamagotchi/src/renderer/phone-host`: the speaker, the chat lines, and the session with a stand-in for the phone.
- The browser tests of the phone page, with a stand-in for AIRI, and of the voice with a real audio context.
- `companion`, `chat.contract`, and `initiative-runner` of `packages/stage-ui`.
- `readTranscript` of `packages/stage-ui/src/libs/audio`.
- Live check: a phone-sized browser with a fake microphone speaks on the built page, with the security headers of the server.
- Live check: a phone-sized browser on the PC talks, calls her, and gives work to a test copy of hermes.
- Live check on a real phone through Tailscale.

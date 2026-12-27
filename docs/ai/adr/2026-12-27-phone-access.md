# Phones reach the desktop app through Tailscale

Status: accepted

Japanese version: [2026-12-27-phone-access.ja-JP.md](2026-12-27-phone-access.ja-JP.md)

## Context

The owner wants to talk with AIRI from a phone, and to see the character there. The chat, the memory, and the hermes tasks live in the desktop app. The app can [go on without the character](2026-12-27-resident-app-and-companion.md), so it can serve a phone all day.

A phone that reaches the app can later give work to the PC. So an unknown device must reach nothing.

## Decision

The desktop app serves one page for phones. It is off at first. The owner turns it on in Settings > Modules > Phone.

### The way to the PC

- The server listens on `127.0.0.1:6130` only. No device in the home network reaches it.
- `tailscale serve` brings the devices of the tailnet to this port, with HTTPS on port 8443. A browser gives the microphone and notifications only to an HTTPS page.
- The server refuses requests of Tailscale Funnel, which opens a port to the internet.
- AIRI reads the state of Tailscale first. It changes nothing there while HTTPS is off, and it names the step that is left.
- Tailscale keeps the port after AIRI closes. AIRI notes this in its settings file, and it closes the port when the owner turns the feature off.

### The registration of a phone

1. The owner shows a QR code. It holds a random code of 32 bytes that works for five minutes and for one phone.
2. The code is in the fragment of the address, so no server log holds it. The page removes it from the address.
3. The phone trades the code for a credential. The credential is an `HttpOnly`, `Secure`, `SameSite=Strict` cookie.
4. The settings file of the PC holds only the hash of the credential.

The owner can remove each phone in the settings. The next request of that phone fails, and its page deletes the model from the phone.

### What a phone reaches

- The page for phones and the build assets. The assets hold code and no data of the owner.
- The model of the character and its look settings, after the registration.
- No other page of the app. A phone reaches no settings, no API keys, and no IPC of Electron.

The server also checks the host name and the origin of each request. A foreign web page cannot use the phone or the PC of the owner to reach it.

### The character on the phone

- The phone draws the character itself, with the same MMD scene as the desktop. The model goes to the phone once, and the page keeps the file.
- The textures of a model get 192 MiB of video memory. `MMDScene` makes the largest textures smaller until all fit.
- The page has a measurement of the smoothness, for the choice of the look on the real phone.
- Only MMD models work now.

## Alternatives

- **Video of the PC.** It can show the Unity room and the cloth. But the PC then draws all the time, and each movement waits for the network. It stays the choice for a phone that is too slow.
- **A port in the home network.** It does not work outside the home, and it has no certificate that a phone trusts.
- **A password.** The owner must type it on the phone, and it is the same for each phone.
- **The identity headers of Tailscale alone.** Every device of the owner then gets in, also a lost one.

## Consequences

- The owner must turn on HTTPS certificates in Tailscale. The name of the PC then shows in the public log of certificates.
- A dev start has no built page for phones, so the feature works only in the normal mode.
- A lost phone keeps its access until the owner removes it, in AIRI or in Tailscale.
- The page also has the chat, the voice, and the hermes tasks. See [the phone chat](2026-12-27-phone-chat.md).

## Test plan

- `devices`, `server`, `tailscale`, and `index` of `apps/stage-tamagotchi/src/main/services/airi/phone`.
- The browser tests of the settings page, the phone page, and `mmd-textures`.
- Live check: register a phone-sized browser on the PC, show a light and a heavy model, then remove the phone.
- Live check on a real phone through Tailscale: register it, measure the smoothness, and look at the heat.
